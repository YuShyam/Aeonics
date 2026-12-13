/**
 * @fileoverview 核心防呆寫入與狀態機引擎（EventEngine）。
 *
 * 落實規則：
 * 1. 時間窗口強制校驗：start_iso 必須落於 [now, now + window_days]，否則回傳 RANGE_REJECTED。
 * 2. 情境 A（完全重複請求）：同起訖時間＋同標題之 active 事件直接攔截，回傳既有 event_id（DEDUP_BLOCKED）。
 * 3. 情境 B（同時段不同標題）：允許並存（Overbooking）。
 * 4. 情境 C（調整既有行程）：同一 Lock 內原子化作廢舊筆（[CANCELLED] + #9E9E9E + 關通知）＋建立新筆（parent_event_id）。
 * 5. Owner 實體刪除（標記 deleted 並保留稽核軌跡）。
 */

/** @const {RegExp} 合法十六進位色碼格式 */
const HEX_COLOR_PATTERN_ = /^#[0-9A-Fa-f]{6}$/;

/**
 * 產生唯一虛擬事件 ID（格式：vevt_YYYYMMDD_<8hex>）。
 *
 * @returns {string} 唯一事件識別碼
 */
function generateVirtualEventId_() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  return 'vevt_' + y + m + d + '_' + suffix;
}

/**
 * 將工作表列資料轉為標準 Virtual Event 物件。
 *
 * @param {Array<*>} row 工作表單列（11 欄）
 * @param {number} rowIndex 在工作表中的實際列號（1-based）
 * @returns {Object} 標準事件物件
 */
function rowToVirtualEvent_(row, rowIndex) {
  return {
    _rowIndex: rowIndex,
    event_id: String(row[0] || '').trim(),
    parent_event_id: String(row[1] || '').trim(),
    status: String(row[2] || '').trim(),
    title: String(row[3] || ''),
    start_iso: String(row[4] || '').trim(),
    end_iso: String(row[5] || '').trim(),
    color: String(row[6] || EVENT_DEFAULTS.DEFAULT_COLOR).trim(),
    notify_enabled: row[7] === true || String(row[7]).toUpperCase() === 'TRUE',
    created_by_key: String(row[8] || '').trim(),
    created_at: String(row[9] || '').trim(),
    updated_at: String(row[10] || '').trim(),
    mirror_event_id: String(row[11] || '').trim(),
    location: String(row[12] || ''),
    description: String(row[13] || ''),
    is_all_day: row[14] === true || String(row[14] || '').toUpperCase() === 'TRUE',
    source_type: 'virtual',
    readonly: false,
  };
}

/**
 * 將 Virtual Event 物件轉為可寫入 Sheet 的 12 欄陣列（含公式注入消毒）。
 *
 * @param {Object} ev 事件物件
 * @returns {Array<*>} 12 欄列陣列
 */
function virtualEventToRow_(ev) {
  return [
    ev.event_id,
    ev.parent_event_id || '',
    ev.status,
    sanitizeSheetText_(ev.title),
    ev.start_iso,
    ev.end_iso,
    ev.color || EVENT_DEFAULTS.DEFAULT_COLOR,
    Boolean(ev.notify_enabled),
    sanitizeSheetText_(ev.created_by_key || ''),
    ev.created_at,
    ev.updated_at,
    ev.mirror_event_id || '',
    sanitizeSheetText_(ev.location || ''),
    sanitizeSheetText_(ev.description || ''),
    Boolean(ev.is_all_day),
  ];
}

/**
 * 去除內部 _rowIndex 欄位供對外輸出與快取使用。
 *
 * @param {Object} ev 事件物件
 * @returns {Object} 乾淨的事件公開物件
 */
function toPublicVirtualEvent_(ev) {
  return {
    event_id: ev.event_id,
    parent_event_id: ev.parent_event_id || '',
    status: ev.status,
    title: ev.title,
    start_iso: ev.start_iso,
    end_iso: ev.end_iso,
    color: ev.color,
    notify_enabled: Boolean(ev.notify_enabled),
    created_by_key: ev.created_by_key,
    created_at: ev.created_at,
    updated_at: ev.updated_at,
    mirror_event_id: ev.mirror_event_id || '',
    location: ev.location || '',
    description: ev.description || '',
    is_all_day: Boolean(ev.is_all_day),
    source_type: 'virtual',
    readonly: ev.status !== EVENT_STATUS.ACTIVE,
  };
}

/**
 * 從 Virtual_Events 工作表讀取全部列（內部使用，含 _rowIndex）。
 *
 * @returns {{sheet: GoogleAppsScript.Spreadsheet.Sheet, events: Array<Object>}}
 */
function readAllVirtualEventsFromSheet_() {
  const ss = getGatewaySpreadsheet_();
  const sheet = ss.getSheetByName(SHEET_NAMES.VIRTUAL_EVENTS);
  if (!sheet) {
    throw new Error('找不到 Virtual_Events 工作表，請先執行 initializeGateway()。');
  }

  const lastRow = sheet.getLastRow();
  const events = [];
  if (lastRow > 1) {
    const rows = sheet
      .getRange(2, 1, lastRow - 1, SHEET_HEADERS[SHEET_NAMES.VIRTUAL_EVENTS].length)
      .getValues();
    for (let i = 0; i < rows.length; i++) {
      if (!rows[i][0]) {
        continue;
      }
      events.push(rowToVirtualEvent_(rows[i], i + 2));
    }
  }
  return { sheet: sheet, events: events };
}

/**
 * 讀取窗口內生效中（active）與近期作廢（superseded）的虛擬行程（Cache 優先）。
 *
 * @param {boolean} [forceRefresh=false] 是否強制忽略快取重讀 Sheet
 * @returns {Array<Object>} 公開虛擬事件陣列
 */
function listActiveVirtualEvents_(forceRefresh) {
  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.EVENTS_ACTIVE);
    if (Array.isArray(cached)) {
      return cached;
    }
  }

  const config = getSystemConfig_(false);
  const nowMs = Date.now();
  const pastMs = resolveEffectiveDays_(config.read_past_days) * 24 * 60 * 60 * 1000;
  const futureMs = resolveEffectiveDays_(config.read_future_days) * 24 * 60 * 60 * 1000;
  const windowEndMs = nowMs + futureMs;
  // 近期作廢事件至少保留過去 24 小時（或依 read_past_days 延伸），方便 Web UI 與 .ics 顯示 [CANCELLED] 標記
  const minVisibleMs = nowMs - Math.max(24 * 60 * 60 * 1000, pastMs);

  const { events } = readAllVirtualEventsFromSheet_();
  const visible = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.status === EVENT_STATUS.DELETED) {
      continue;
    }
    const startMs = new Date(ev.start_iso).getTime();
    const endMs = new Date(ev.end_iso).getTime();
    if (isNaN(startMs) || isNaN(endMs)) {
      continue;
    }
    if (endMs >= minVisibleMs && startMs <= windowEndMs) {
      visible.push(toPublicVirtualEvent_(ev));
    }
  }

  cachePutJson_(CACHE_KEYS.EVENTS_ACTIVE, visible, CACHE_LIMITS.EVENTS_TTL_SEC);
  return visible;
}

/**
 * 校驗事件基本欄位與時間窗口邊界。
 *
 * @param {Object} input 事件輸入資料
 * @param {Object} config 系統設定
 * @returns {{valid: boolean, error?: string, message?: string, sanitized?: Object}}
 */
function validateEventPayload_(input, config) {
  if (!input || typeof input !== 'object') {
    return { valid: false, error: 'INVALID_PAYLOAD', message: '請提供合法的事件 JSON 內容。' };
  }

  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 200) {
    return {
      valid: false,
      error: 'INVALID_TITLE',
      message: 'title 必須為 1~200 字元的非空字串。',
    };
  }

  const startDate = new Date(input.start_iso);
  const endDate = new Date(input.end_iso);
  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    return {
      valid: false,
      error: 'INVALID_DATETIME',
      message: 'start_iso 與 end_iso 必須為合法的 ISO-8601 時間格式。',
    };
  }

  if (endDate.getTime() <= startDate.getTime()) {
    return {
      valid: false,
      error: 'INVALID_TIME_RANGE',
      message: 'end_iso 必須晚於 start_iso。',
    };
  }

  const nowMs = Date.now();
  const pastWriteDays = resolveEffectiveDays_(config.write_past_days);
  const futureWriteDays = resolveEffectiveDays_(config.write_future_days);
  // 容許 60 秒時鐘微差避免邊界誤判
  const minAllowedMs = nowMs - pastWriteDays * 24 * 60 * 60 * 1000 - 60 * 1000;
  const maxAllowedMs = nowMs + futureWriteDays * 24 * 60 * 60 * 1000;

  if (startDate.getTime() < minAllowedMs || startDate.getTime() > maxAllowedMs) {
    const pastLabel =
      config.write_past_days === CONFIG_BOUNDS.ALL_WINDOW_VALUE
        ? '全部過去'
        : '過去 ' + config.write_past_days + ' 天';
    const futureLabel =
      config.write_future_days === CONFIG_BOUNDS.ALL_WINDOW_VALUE
        ? '全部未來'
        : '未來 ' + config.write_future_days + ' 天';
    return {
      valid: false,
      error: 'RANGE_REJECTED',
      message:
        '行程起始時間超出允許寫入窗口（目前允許：' + pastLabel + ' 至 ' + futureLabel + '）。',
    };
  }

  const color =
    typeof input.color === 'string' && HEX_COLOR_PATTERN_.test(input.color.trim())
      ? input.color.trim()
      : EVENT_DEFAULTS.DEFAULT_COLOR;

  const location =
    typeof input.location === 'string' ? input.location.trim().slice(0, 500) : '';
  const description =
    typeof input.description === 'string' ? input.description.trim().slice(0, 2000) : '';
  const isAllDay =
    input.is_all_day === true || String(input.is_all_day || '').trim().toLowerCase() === 'true';

  return {
    valid: true,
    sanitized: {
      title: title,
      start_iso: startDate.toISOString(),
      end_iso: endDate.toISOString(),
      color: color,
      location: location,
      description: description,
      is_all_day: isAllDay,
      notify_enabled: false, // 外部建立預設強制關閉通知
    },
  };
}

/**
 * 建立新虛擬行程（含時間窗口校驗、重複請求防呆攔截與同步稽核）。
 *
 * @param {Object} input 行程資料（title, start_iso, end_iso, color）
 * @param {string} actorKeyName 操作來源 Key 名稱
 * @returns {Object} 統一 JSON 回應信封
 */
function createVirtualEvent_(input, actorKeyName) {
  const actor = actorKeyName || 'API';
  const config = getSystemConfig_(false);
  const validation = validateEventPayload_(input, config);

  if (!validation.valid) {
    if (validation.error === 'RANGE_REJECTED') {
      writeAuditLog_({
        actor_key_name: actor,
        action_type: AUDIT_ACTIONS.RANGE_REJECTED,
        after_snapshot: {
          title: input && input.title,
          start_iso: input && input.start_iso,
          end_iso: input && input.end_iso,
        },
        result_status: AUDIT_STATUS.BLOCKED,
        remark: validation.message,
      });
    }
    return buildApiEnvelope_(false, 400, {
      error: validation.error,
      message: validation.message,
    });
  }

  const clean = validation.sanitized;

  const lockOutcome = withScriptLock_(function () {
    const { sheet, events } = readAllVirtualEventsFromSheet_();

    // 情境 A：完全重複請求攔截（相同起訖時間 + 相同標題 + active）
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      if (
        ev.status === EVENT_STATUS.ACTIVE &&
        ev.title === clean.title &&
        ev.start_iso === clean.start_iso &&
        ev.end_iso === clean.end_iso
      ) {
        writeAuditLog_({
          actor_key_name: actor,
          action_type: AUDIT_ACTIONS.DEDUP_BLOCKED,
          target_event_id: ev.event_id,
          after_snapshot: toPublicVirtualEvent_(ev),
          result_status: AUDIT_STATUS.BLOCKED,
          remark: '偵測到完全重複之建立請求，已攔截並回傳既有 event_id',
        });
        return {
          deduped: true,
          event: toPublicVirtualEvent_(ev),
        };
      }
    }

    // 情境 B（同時段不同標題允許並存）與一般新增
    const nowIso = new Date().toISOString();
    const newEvent = {
      event_id: generateVirtualEventId_(),
      parent_event_id: '',
      status: EVENT_STATUS.ACTIVE,
      title: clean.title,
      start_iso: clean.start_iso,
      end_iso: clean.end_iso,
      color: clean.color,
      notify_enabled: clean.notify_enabled,
      created_by_key: actor,
      created_at: nowIso,
      updated_at: nowIso,
      mirror_event_id: '',
      location: clean.location,
      description: clean.description,
      is_all_day: clean.is_all_day,
    };

    const mirrorRes =
      typeof mirrorCreateToCalendar_ === 'function'
        ? mirrorCreateToCalendar_(newEvent, config)
        : { skipped: true, mirror_event_id: '' };
    if (mirrorRes && mirrorRes.mirror_event_id) {
      newEvent.mirror_event_id = mirrorRes.mirror_event_id;
    }

    const row = virtualEventToRow_(newEvent);
    sheet
      .getRange(sheet.getLastRow() + 1, 1, 1, row.length)
      .setValues([row]);
    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }

    cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);

    const publicEvent = toPublicVirtualEvent_(newEvent);
    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.CREATE,
      target_event_id: newEvent.event_id,
      after_snapshot: publicEvent,
      result_status: AUDIT_STATUS.SUCCESS,
      remark: '建立虛擬行程成功',
    });

    return {
      deduped: false,
      event: publicEvent,
    };
  });

  if (!lockOutcome.acquired) {
    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.LOCK_TIMEOUT,
      result_status: AUDIT_STATUS.ERROR,
      remark: 'createVirtualEvent 取得鎖定逾時',
    });
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  return buildApiEnvelope_(true, 200, {
    deduped: lockOutcome.result.deduped,
    event: lockOutcome.result.event,
  });
}

/**
 * 調整既有虛擬行程（情境 C：原子化作廢舊筆 [CANCELLED]＋建立帶 parent_event_id 新筆）。
 *
 * @param {Object} input 調整內容（event_id, title?, start_iso, end_iso, color?）
 * @param {string} actorKeyName 操作來源 Key 名稱
 * @returns {Object} 統一 JSON 回應信封
 */
function rescheduleVirtualEvent_(input, actorKeyName) {
  const actor = actorKeyName || 'API';
  const targetId = input && typeof input.event_id === 'string' ? input.event_id.trim() : '';

  if (!targetId) {
    return buildApiEnvelope_(false, 400, {
      error: 'MISSING_EVENT_ID',
      message: '調整行程必須提供既有之 event_id。',
    });
  }

  // 禁止嘗試修改原始唯讀日曆事件
  if (targetId.indexOf('src_') === 0 || targetId.indexOf('ext_') === 0) {
    return buildApiEnvelope_(false, 403, {
      error: 'READONLY_SOURCE_EVENT',
      message: '原始日曆行程為唯讀資料源，禁止修改或刪除。',
    });
  }

  const config = getSystemConfig_(false);

  const lockOutcome = withScriptLock_(function () {
    const { sheet, events } = readAllVirtualEventsFromSheet_();
    let oldEvent = null;

    for (let i = 0; i < events.length; i++) {
      if (events[i].event_id === targetId) {
        oldEvent = events[i];
        break;
      }
    }

    if (!oldEvent) {
      return {
        errorEnvelope: buildApiEnvelope_(false, 404, {
          error: 'EVENT_NOT_FOUND',
          message: '找不到指定的虛擬行程：' + targetId,
        }),
      };
    }

    if (oldEvent.status !== EVENT_STATUS.ACTIVE) {
      return {
        errorEnvelope: buildApiEnvelope_(false, 409, {
          error: 'EVENT_NOT_ACTIVE',
          message: '此行程已作廢或刪除，無法再次調整（請改調整最新版本）。',
        }),
      };
    }

    // 若未傳入新欄位，沿用原事件數值（避免拖曳改期時清空地點與備註）
    const mergedInput = {
      title:
        typeof input.title === 'string' && input.title.trim().length > 0
          ? input.title
          : oldEvent.title,
      start_iso: input.start_iso || oldEvent.start_iso,
      end_iso: input.end_iso || oldEvent.end_iso,
      color: input.color || oldEvent.color,
      location: input.location !== undefined ? input.location : oldEvent.location || '',
      description: input.description !== undefined ? input.description : oldEvent.description || '',
      is_all_day: input.is_all_day !== undefined ? input.is_all_day : Boolean(oldEvent.is_all_day),
    };

    const validation = validateEventPayload_(mergedInput, config);
    if (!validation.valid) {
      if (validation.error === 'RANGE_REJECTED') {
        writeAuditLog_({
          actor_key_name: actor,
          action_type: AUDIT_ACTIONS.RANGE_REJECTED,
          target_event_id: targetId,
          before_snapshot: toPublicVirtualEvent_(oldEvent),
          after_snapshot: mergedInput,
          result_status: AUDIT_STATUS.BLOCKED,
          remark: validation.message,
        });
      }
      return {
        errorEnvelope: buildApiEnvelope_(false, 400, {
          error: validation.error,
          message: validation.message,
        }),
      };
    }

    const clean = validation.sanitized;
    const nowIso = new Date().toISOString();
    const beforeSnapshot = toPublicVirtualEvent_(oldEvent);

    // 依系統設定切換修改模式：direct_write 原地覆蓋更新，append_tombstone 保留 [CANCELLED] 版本鏈
    if (config.mutation_mode === MUTATION_MODES.DIRECT_WRITE) {
      const directUpdated = Object.assign({}, oldEvent, {
        title: clean.title,
        start_iso: clean.start_iso,
        end_iso: clean.end_iso,
        color: clean.color,
        location: clean.location,
        description: clean.description,
        is_all_day: clean.is_all_day,
        updated_at: nowIso,
      });

      const directMirror =
        typeof mirrorRescheduleOnCalendar_ === 'function'
          ? mirrorRescheduleOnCalendar_(oldEvent, directUpdated, MUTATION_MODES.DIRECT_WRITE, config)
          : { skipped: true };
      if (directMirror && directMirror.mirror_event_id) {
        directUpdated.mirror_event_id = directMirror.mirror_event_id;
      }

      const directRow = virtualEventToRow_(directUpdated);
      sheet.getRange(oldEvent._rowIndex, 1, 1, directRow.length).setValues([directRow]);
      if (typeof SpreadsheetApp.flush === 'function') {
        SpreadsheetApp.flush();
      }
      cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);

      const publicUpdated = toPublicVirtualEvent_(directUpdated);
      writeAuditLog_({
        actor_key_name: actor,
        action_type: AUDIT_ACTIONS.DIRECT_UPDATE,
        target_event_id: oldEvent.event_id,
        before_snapshot: beforeSnapshot,
        after_snapshot: publicUpdated,
        result_status: AUDIT_STATUS.SUCCESS,
        remark: 'direct_write 模式：已直接更新原行程',
      });

      return {
        mode: MUTATION_MODES.DIRECT_WRITE,
        event: publicUpdated,
      };
    }

    // append_tombstone 模式：1. 原事件標記為 superseded（[CANCELLED] + 灰色 + 關通知）
    const cancelledTitle =
      oldEvent.title.indexOf(EVENT_DEFAULTS.CANCELLED_PREFIX) === 0
        ? oldEvent.title
        : EVENT_DEFAULTS.CANCELLED_PREFIX + oldEvent.title;

    const supersededEvent = Object.assign({}, oldEvent, {
      status: EVENT_STATUS.SUPERSEDED,
      title: cancelledTitle,
      color: EVENT_DEFAULTS.CANCELLED_COLOR,
      notify_enabled: false,
      updated_at: nowIso,
    });

    // 2. 建立新版本 active 事件並指向 parent_event_id
    const newEvent = {
      event_id: generateVirtualEventId_(),
      parent_event_id: oldEvent.event_id,
      status: EVENT_STATUS.ACTIVE,
      title: clean.title,
      start_iso: clean.start_iso,
      end_iso: clean.end_iso,
      color: clean.color,
      notify_enabled: false,
      created_by_key: actor,
      created_at: nowIso,
      updated_at: nowIso,
      mirror_event_id: '',
      location: clean.location,
      description: clean.description,
      is_all_day: clean.is_all_day,
    };

    const mirrorMove =
      typeof mirrorRescheduleOnCalendar_ === 'function'
        ? mirrorRescheduleOnCalendar_(oldEvent, newEvent, MUTATION_MODES.APPEND_TOMBSTONE, config)
        : { skipped: true, mirror_event_id: '' };
    if (mirrorMove && mirrorMove.mirror_event_id) {
      newEvent.mirror_event_id = mirrorMove.mirror_event_id;
    }

    const oldRow = virtualEventToRow_(supersededEvent);
    const newRow = virtualEventToRow_(newEvent);

    sheet.getRange(oldEvent._rowIndex, 1, 1, oldRow.length).setValues([oldRow]);
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, newRow.length).setValues([newRow]);
    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }

    cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);

    const publicOld = toPublicVirtualEvent_(supersededEvent);
    const publicNew = toPublicVirtualEvent_(newEvent);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.AUTO_RESCHEDULE,
      target_event_id: oldEvent.event_id + ' -> ' + newEvent.event_id,
      before_snapshot: beforeSnapshot,
      after_snapshot: { superseded: publicOld, created: publicNew },
      result_status: AUDIT_STATUS.SUCCESS,
      remark: '已原子化作廢舊行程並建立新版本行程',
    });

    return {
      mode: MUTATION_MODES.APPEND_TOMBSTONE,
      superseded_event: publicOld,
      event: publicNew,
    };
  });

  if (!lockOutcome.acquired) {
    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.LOCK_TIMEOUT,
      target_event_id: targetId,
      result_status: AUDIT_STATUS.ERROR,
      remark: 'rescheduleVirtualEvent 取得鎖定逾時',
    });
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  if (lockOutcome.result.errorEnvelope) {
    return lockOutcome.result.errorEnvelope;
  }

  if (lockOutcome.result.mode === MUTATION_MODES.DIRECT_WRITE) {
    return buildApiEnvelope_(true, 200, {
      mode: MUTATION_MODES.DIRECT_WRITE,
      event: lockOutcome.result.event,
    });
  }

  return buildApiEnvelope_(true, 200, {
    mode: MUTATION_MODES.APPEND_TOMBSTONE,
    superseded_event: lockOutcome.result.superseded_event,
    event: lockOutcome.result.event,
  });
}

/**
 * 刪除虛擬行程（依系統 mutation_mode 與角色記錄 OWNER_DELETE 或 DIRECT_DELETE 稽核）。
 *
 * @param {string} eventId 欲刪除之虛擬事件 ID
 * @param {string} actorKeyName 操作來源名稱
 * @param {string} [actorRole=ROLES.OWNER] 操作者角色
 * @returns {Object} 統一 JSON 回應信封
 */
function deleteVirtualEvent_(eventId, actorKeyName, actorRole) {
  const actor = actorKeyName || 'OWNER';
  const role = actorRole || ROLES.OWNER;
  const targetId = typeof eventId === 'string' ? eventId.trim() : '';

  if (!targetId) {
    return buildApiEnvelope_(false, 400, {
      error: 'MISSING_EVENT_ID',
      message: '請提供欲刪除之 event_id。',
    });
  }

  if (targetId.indexOf('src_') === 0 || targetId.indexOf('ext_') === 0) {
    return buildApiEnvelope_(false, 403, {
      error: 'READONLY_SOURCE_EVENT',
      message: '原始日曆行程為唯讀資料源，禁止刪除。',
    });
  }

  const config = getSystemConfig_(false);

  const lockOutcome = withScriptLock_(function () {
    const { sheet, events } = readAllVirtualEventsFromSheet_();
    let target = null;

    for (let i = 0; i < events.length; i++) {
      if (events[i].event_id === targetId) {
        target = events[i];
        break;
      }
    }

    if (!target) {
      return { notFound: true };
    }

    const beforeSnapshot = toPublicVirtualEvent_(target);
    const nowIso = new Date().toISOString();
    const deletedEvent = Object.assign({}, target, {
      status: EVENT_STATUS.DELETED,
      notify_enabled: false,
      updated_at: nowIso,
    });

    if (typeof mirrorDeleteOnCalendar_ === 'function') {
      mirrorDeleteOnCalendar_(target, config);
    }

    const row = virtualEventToRow_(deletedEvent);
    sheet.getRange(target._rowIndex, 1, 1, row.length).setValues([row]);
    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);

    const isDirectByContrib =
      config.mutation_mode === MUTATION_MODES.DIRECT_WRITE && role !== ROLES.OWNER;

    writeAuditLog_({
      actor_key_name: actor,
      action_type: isDirectByContrib
        ? AUDIT_ACTIONS.DIRECT_DELETE
        : AUDIT_ACTIONS.OWNER_DELETE,
      target_event_id: targetId,
      before_snapshot: beforeSnapshot,
      after_snapshot: toPublicVirtualEvent_(deletedEvent),
      result_status: AUDIT_STATUS.SUCCESS,
      remark: isDirectByContrib ? 'direct_write 模式：協作者刪除虛擬行程' : 'Owner 已刪除虛擬行程',
    });

    return { deleted: true, event_id: targetId };
  });

  if (!lockOutcome.acquired) {
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  if (lockOutcome.result.notFound) {
    return buildApiEnvelope_(false, 404, {
      error: 'EVENT_NOT_FOUND',
      message: '找不到指定的虛擬行程：' + targetId,
    });
  }

  return buildApiEnvelope_(true, 200, {
    deleted: true,
    event_id: targetId,
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    generateVirtualEventId_,
    rowToVirtualEvent_,
    virtualEventToRow_,
    toPublicVirtualEvent_,
    listActiveVirtualEvents: listActiveVirtualEvents_,
    listActiveVirtualEvents_,
    validateEventPayload_,
    createVirtualEvent: createVirtualEvent_,
    createVirtualEvent_,
    rescheduleVirtualEvent: rescheduleVirtualEvent_,
    rescheduleVirtualEvent_,
    deleteVirtualEvent: deleteVirtualEvent_,
    deleteVirtualEvent_,
  };
}
