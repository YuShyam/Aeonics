/**
 * @fileoverview 單向鏡像服務（V -> Z 專屬 Google 副日曆）。
 *
 * 設計原則：
 * 1. 選配且預設關閉（mirror_calendar_id 為空時完全不執行任何寫入）。
 * 2. Fail-Soft 降級：若 GAS 未開啟 calendar 權限或鏡像目標日曆暫時不可用，
 *    僅於 Audit_Log 記錄 MIRROR_SYNC_ERROR，不影響 Virtual_Events 主寫入與 Web UI/.ics 運作。
 */

/**
 * 嘗試取得設定的鏡像目標日曆（Z）。
 *
 * @param {Object} config 系統設定物件
 * @returns {{cal: GoogleAppsScript.Calendar.Calendar|null, reason?: string}}
 */
function getMirrorTargetCalendar_(config) {
  const mirrorId =
    config && typeof config.mirror_calendar_id === 'string'
      ? config.mirror_calendar_id.trim()
      : '';
  if (!mirrorId) {
    return { cal: null, reason: 'DISABLED' };
  }

  const cal = CalendarApp.getCalendarById(mirrorId);
  if (!cal) {
    return { cal: null, reason: '找不到或無權存取鏡像日曆：' + mirrorId };
  }
  return { cal: cal };
}

/**
 * 嘗試依 mirror_event_id 尋找目標日曆中的對應事件。
 *
 * @param {GoogleAppsScript.Calendar.Calendar} cal 目標日曆
 * @param {string} mirrorEventId 鏡像事件 ID
 * @returns {GoogleAppsScript.Calendar.CalendarEvent|null}
 */
function findMirrorEventSafe_(cal, mirrorEventId) {
  if (!cal || !mirrorEventId) {
    return null;
  }
  try {
    return cal.getEventById(mirrorEventId) || null;
  } catch (err) {
    return null;
  }
}

/**
 * 將新建的 Virtual Event 單向鏡像建立至專屬副日曆 Z。
 *
 * @param {Object} virtualEvent 新建虛擬事件
 * @param {Object} config 系統設定
 * @returns {{skipped?: boolean, ok: boolean, mirror_event_id?: string, error?: string}}
 */
function mirrorCreateToCalendar_(virtualEvent, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, mirror_event_id: '' };
      }
      writeAuditLog_({
        actor_key_name: 'MIRROR_Z',
        action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
        target_event_id: virtualEvent.event_id,
        result_status: AUDIT_STATUS.ERROR,
        remark: target.reason,
      });
      return { ok: false, error: target.reason, mirror_event_id: '' };
    }

    const start = new Date(virtualEvent.start_iso);
    const end = new Date(virtualEvent.end_iso);
    const eventOpts = {
      location: virtualEvent.location || '',
      description: virtualEvent.description || '',
    };
    const created =
      virtualEvent.is_all_day && typeof target.cal.createAllDayEvent === 'function'
        ? target.cal.createAllDayEvent(virtualEvent.title, start, end, eventOpts)
        : target.cal.createEvent(virtualEvent.title, start, end, eventOpts);
    return {
      ok: true,
      mirror_event_id: created && created.getId ? created.getId() : '',
    };
  } catch (err) {
    writeAuditLog_({
      actor_key_name: 'MIRROR_Z',
      action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
      target_event_id: virtualEvent.event_id,
      result_status: AUDIT_STATUS.ERROR,
      remark: '建立鏡像行程失敗（請確認 appsscript.json 已開通 calendar 權限）：' + err.message,
    });
    return { ok: false, error: err.message, mirror_event_id: '' };
  }
}

/**
 * 依修改模式同步改期／調整至專屬副日曆 Z。
 * - direct_write：原地更新舊事件標題與時間（找不到時補建一筆）。
 * - append_tombstone：將舊事件標為 [CANCELLED] 並改為灰色，再於 Z 建立新版行程。
 *
 * @param {Object} oldEvent 原虛擬事件
 * @param {Object} newEvent 新版（或原地更新後）虛擬事件
 * @param {string} mode 修改模式
 * @param {Object} config 系統設定
 * @returns {{skipped?: boolean, ok: boolean, mirror_event_id?: string, error?: string}}
 */
function mirrorRescheduleOnCalendar_(oldEvent, newEvent, mode, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, mirror_event_id: '' };
      }
      writeAuditLog_({
        actor_key_name: 'MIRROR_Z',
        action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
        target_event_id: newEvent.event_id,
        result_status: AUDIT_STATUS.ERROR,
        remark: target.reason,
      });
      return { ok: false, error: target.reason, mirror_event_id: '' };
    }

    const cal = target.cal;
    const existing = findMirrorEventSafe_(cal, oldEvent.mirror_event_id);
    if (existing && typeof existing.isRecurringEvent === 'function' && existing.isRecurringEvent()) {
      writeAuditLog_({
        actor_key_name: 'MIRROR_Z',
        action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
        target_event_id: newEvent.event_id,
        result_status: AUDIT_STATUS.ERROR,
        remark: '已攔截：禁止修改或刪除週期性重複活動',
      });
      return { ok: false, blocked_recurring: true, error: 'RECURRING_EVENT_PROTECTED' };
    }

    const directOpts = {
      location: newEvent.location || '',
      description: newEvent.description || '',
    };

    if (mode === MUTATION_MODES.DIRECT_WRITE) {
      if (existing) {
        existing.setTitle(newEvent.title);
        if (
          newEvent.is_all_day &&
          typeof existing.setAllDayDates === 'function'
        ) {
          existing.setAllDayDates(new Date(newEvent.start_iso), new Date(newEvent.end_iso));
        } else {
          existing.setTime(new Date(newEvent.start_iso), new Date(newEvent.end_iso));
        }
        if (typeof existing.setLocation === 'function') {
          existing.setLocation(directOpts.location);
        }
        if (typeof existing.setDescription === 'function') {
          existing.setDescription(directOpts.description);
        }
        return { ok: true, mirror_event_id: existing.getId() };
      }
      const createdDirect =
        newEvent.is_all_day && typeof cal.createAllDayEvent === 'function'
          ? cal.createAllDayEvent(
              newEvent.title,
              new Date(newEvent.start_iso),
              new Date(newEvent.end_iso),
              directOpts
            )
          : cal.createEvent(
              newEvent.title,
              new Date(newEvent.start_iso),
              new Date(newEvent.end_iso),
              directOpts
            );
      return {
        ok: true,
        mirror_event_id: createdDirect && createdDirect.getId ? createdDirect.getId() : '',
      };
    }

    // append_tombstone：將 Z 上舊事件標成 [CANCELLED] + 灰色，並建立新版
    if (existing) {
      const cancelledTitle =
        oldEvent.title.indexOf(EVENT_DEFAULTS.CANCELLED_PREFIX) === 0
          ? oldEvent.title
          : EVENT_DEFAULTS.CANCELLED_PREFIX + oldEvent.title;
      existing.setTitle(cancelledTitle);
      if (
        typeof existing.setColor === 'function' &&
        CalendarApp.EventColor &&
        CalendarApp.EventColor.GRAY
      ) {
        existing.setColor(CalendarApp.EventColor.GRAY);
      }
    }

    const createdNew =
      newEvent.is_all_day && typeof cal.createAllDayEvent === 'function'
        ? cal.createAllDayEvent(
            newEvent.title,
            new Date(newEvent.start_iso),
            new Date(newEvent.end_iso),
            directOpts
          )
        : cal.createEvent(
            newEvent.title,
            new Date(newEvent.start_iso),
            new Date(newEvent.end_iso),
            directOpts
          );
    return {
      ok: true,
      mirror_event_id: createdNew && createdNew.getId ? createdNew.getId() : '',
    };
  } catch (err) {
    writeAuditLog_({
      actor_key_name: 'MIRROR_Z',
      action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
      target_event_id: newEvent.event_id,
      result_status: AUDIT_STATUS.ERROR,
      remark: '同步改期至鏡像日曆失敗：' + err.message,
    });
    return { ok: false, error: err.message, mirror_event_id: '' };
  }
}

/**
 * 刪除虛擬行程時，同步從專屬副日曆 Z 移除對應鏡像事件。
 *
 * @param {Object} targetEvent 欲刪除之虛擬事件
 * @param {Object} config 系統設定
 * @returns {{skipped?: boolean, ok: boolean, deleted?: boolean, error?: string}}
 */
function mirrorDeleteOnCalendar_(targetEvent, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, deleted: false };
      }
      writeAuditLog_({
        actor_key_name: 'MIRROR_Z',
        action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
        target_event_id: targetEvent.event_id,
        result_status: AUDIT_STATUS.ERROR,
        remark: target.reason,
      });
      return { ok: false, error: target.reason };
    }

    const existing = findMirrorEventSafe_(target.cal, targetEvent.mirror_event_id);
    if (existing) {
      if (typeof existing.isRecurringEvent === 'function' && existing.isRecurringEvent()) {
        writeAuditLog_({
          actor_key_name: 'MIRROR_Z',
          action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
          target_event_id: targetEvent.event_id,
          result_status: AUDIT_STATUS.ERROR,
          remark: '已攔截：禁止修改或刪除週期性重複活動',
        });
        return { ok: false, blocked_recurring: true, error: 'RECURRING_EVENT_PROTECTED' };
      }
      existing.deleteEvent();
      return { ok: true, deleted: true };
    }
    return { ok: true, deleted: false };
  } catch (err) {
    writeAuditLog_({
      actor_key_name: 'MIRROR_Z',
      action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
      target_event_id: targetEvent.event_id,
      result_status: AUDIT_STATUS.ERROR,
      remark: '刪除鏡像行程失敗：' + err.message,
    });
    return { ok: false, error: err.message };
  }
}

/**
 * 雙向拉取比對：讀取專屬副日曆 Z（含他人共用給本帳號、具編輯權限的副日曆）之異動並回寫至 Virtual_Events。
 * 採隨需拉取比對（On-Demand Pull-Diff），不依賴限本人日曆的 onEventUpdated 觸發器，故完全支援多人共用副日曆。
 *
 * @param {Object} [config] 系統設定物件（未傳時自動讀取）
 * @param {boolean} [forceSync=false] 是否略過 15 秒節流快取強制同步
 * @returns {{ok: boolean, skipped?: boolean, throttled?: boolean, created?: number, updated?: number, deleted?: number, error?: string}}
 */
function syncMirrorChangesFromCalendar_(config, forceSync) {
  try {
    const cfg = config || getSystemConfig_(false);
    const mirrorId =
      cfg && typeof cfg.mirror_calendar_id === 'string' ? cfg.mirror_calendar_id.trim() : '';
    if (!mirrorId) {
      return { ok: true, skipped: true, created: 0, updated: 0, deleted: 0 };
    }

    if (!forceSync && cacheGetJson_(CACHE_KEYS.MIRROR_SYNC)) {
      return { ok: true, throttled: true, created: 0, updated: 0, deleted: 0 };
    }

    const target = getMirrorTargetCalendar_(cfg);
    if (!target.cal) {
      writeAuditLog_({
        actor_key_name: 'Z_CALENDAR_SYNC',
        action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
        result_status: AUDIT_STATUS.ERROR,
        remark: target.reason,
      });
      return { ok: false, error: target.reason, created: 0, updated: 0, deleted: 0 };
    }

    const cal = target.cal;
    const nowMs = Date.now();
    const pastDays = Math.max(
      1,
      resolveEffectiveDays_(cfg.read_past_days),
      resolveEffectiveDays_(cfg.write_past_days)
    );
    const futureDays = Math.max(
      14,
      resolveEffectiveDays_(cfg.read_future_days),
      resolveEffectiveDays_(cfg.write_future_days)
    );
    const syncStart = new Date(nowMs - pastDays * 24 * 60 * 60 * 1000);
    const syncEnd = new Date(nowMs + futureDays * 24 * 60 * 60 * 1000);

    const zEvents = cal.getEvents(syncStart, syncEnd) || [];
    const zMap = new Map();
    for (let i = 0; i < zEvents.length; i++) {
      const ze = zEvents[i];
      if (ze && ze.getId) {
        zMap.set(ze.getId(), ze);
      }
    }

    const ss = getGatewaySpreadsheet_();
    const vSheet = ss.getSheetByName(SHEET_NAMES.VIRTUAL_EVENTS);
    if (!vSheet) {
      throw new Error('找不到 Virtual_Events 工作表');
    }

    const colCount = SHEET_HEADERS[SHEET_NAMES.VIRTUAL_EVENTS].length;
    const knownMirrorIds = new Set();
    const vLastRow = vSheet.getLastRow();
    const vRows =
      vLastRow > 1 ? vSheet.getRange(2, 1, vLastRow - 1, colCount).getValues() : [];

    const activeMirrorEvents = [];
    for (let i = 0; i < vRows.length; i++) {
      const row = vRows[i];
      if (!row[0]) continue;
      const ev = rowToVirtualEvent_(row, i + 2);
      if (ev.mirror_event_id) {
        knownMirrorIds.add(ev.mirror_event_id);
      }
      if (ev.status === EVENT_STATUS.ACTIVE && ev.mirror_event_id) {
        activeMirrorEvents.push(ev);
      }
    }

    const aSheet = ss.getSheetByName(SHEET_NAMES.ARCHIVED_EVENTS);
    const archivedMirrorIds = new Set();
    if (aSheet && aSheet.getLastRow() > 1) {
      const aRows = aSheet.getRange(2, 1, aSheet.getLastRow() - 1, colCount).getValues();
      for (let i = 0; i < aRows.length; i++) {
        const mId = String(aRows[i][11] || '').trim();
        if (mId) {
          knownMirrorIds.add(mId);
          archivedMirrorIds.add(mId);
        }
      }
    }

    const updates = [];
    const deletes = [];
    for (let i = 0; i < activeMirrorEvents.length; i++) {
      const v = activeMirrorEvents[i];
      const zEvent = zMap.get(v.mirror_event_id) || findMirrorEventSafe_(cal, v.mirror_event_id);
      if (!zEvent) {
        deletes.push({ event_id: v.event_id, mirror_event_id: v.mirror_event_id });
        continue;
      }

      const zTitle = String(zEvent.getTitle() || '');
      const zStart = zEvent.getStartTime();
      const zEnd = zEvent.getEndTime();
      const zStartMs = zStart.getTime();
      const zEndMs = zEnd.getTime();
      const zLocation = typeof zEvent.getLocation === 'function' ? String(zEvent.getLocation() || '') : '';
      const zDescription = typeof zEvent.getDescription === 'function' ? String(zEvent.getDescription() || '') : '';
      const zAllDay = typeof zEvent.isAllDayEvent === 'function' ? Boolean(zEvent.isAllDayEvent()) : false;
      const vStartMs = new Date(v.start_iso).getTime();
      const vEndMs = new Date(v.end_iso).getTime();

      if (
        zTitle !== v.title ||
        zStartMs !== vStartMs ||
        zEndMs !== vEndMs ||
        zLocation !== (v.location || '') ||
        zDescription !== (v.description || '') ||
        zAllDay !== Boolean(v.is_all_day)
      ) {
        updates.push({
          event_id: v.event_id,
          mirror_event_id: v.mirror_event_id,
          title: zTitle,
          start_iso: zStart.toISOString(),
          end_iso: zEnd.toISOString(),
          location: zLocation,
          description: zDescription,
          is_all_day: zAllDay,
        });
      }
    }

    const creates = [];
    for (const [zId, zEvent] of zMap.entries()) {
      if (knownMirrorIds.has(zId)) {
        continue;
      }
      if (typeof zEvent.isRecurringEvent === 'function' && zEvent.isRecurringEvent()) {
        continue;
      }
      const zTitle = String(zEvent.getTitle() || '');
      if (zTitle.indexOf(EVENT_DEFAULTS.CANCELLED_PREFIX) === 0) {
        continue;
      }
      creates.push({
        mirror_event_id: zId,
        title: zTitle || '(無標題)',
        start_iso: zEvent.getStartTime().toISOString(),
        end_iso: zEvent.getEndTime().toISOString(),
        location: typeof zEvent.getLocation === 'function' ? String(zEvent.getLocation() || '') : '',
        description: typeof zEvent.getDescription === 'function' ? String(zEvent.getDescription() || '') : '',
        is_all_day: typeof zEvent.isAllDayEvent === 'function' ? Boolean(zEvent.isAllDayEvent()) : false,
      });
    }

    if (updates.length === 0 && deletes.length === 0 && creates.length === 0) {
      cachePutJson_(CACHE_KEYS.MIRROR_SYNC, { ts: Date.now() }, CACHE_LIMITS.MIRROR_SYNC_TTL_SEC);
      return { ok: true, created: 0, updated: 0, deleted: 0 };
    }

    const lockOutcome = withScriptLock_(function () {
      const lockedLastRow = vSheet.getLastRow();
      const lockedRows =
        lockedLastRow > 1 ? vSheet.getRange(2, 1, lockedLastRow - 1, colCount).getValues() : [];
      const lockedEventMap = new Map();
      const lockedKnownMirrorIds = new Set(archivedMirrorIds);

      for (let i = 0; i < lockedRows.length; i++) {
        const row = lockedRows[i];
        if (!row[0]) continue;
        const ev = rowToVirtualEvent_(row, i + 2);
        lockedEventMap.set(ev.event_id, ev);
        if (ev.mirror_event_id) {
          lockedKnownMirrorIds.add(ev.mirror_event_id);
        }
      }

      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      let deletedCount = 0;
      let createdCount = 0;

      for (let i = 0; i < updates.length; i++) {
        const u = updates[i];
        const current = lockedEventMap.get(u.event_id);
        if (!current || current.status !== EVENT_STATUS.ACTIVE) continue;

        const nextEv = Object.assign({}, current, {
          title: sanitizeSheetText_(u.title),
          start_iso: u.start_iso,
          end_iso: u.end_iso,
          location: sanitizeSheetText_(u.location || ''),
          description: sanitizeSheetText_(u.description || ''),
          is_all_day: Boolean(u.is_all_day),
          updated_at: nowIso,
        });
        vSheet.getRange(current._rowIndex, 1, 1, colCount).setValues([virtualEventToRow_(nextEv)]);
        updatedCount += 1;

        writeAuditLog_({
          actor_key_name: 'Z_CALENDAR_SYNC',
          action_type: AUDIT_ACTIONS.MIRROR_PULL_UPDATE,
          target_event_id: current.event_id,
          before_snapshot: toPublicVirtualEvent_(current),
          after_snapshot: toPublicVirtualEvent_(nextEv),
          result_status: AUDIT_STATUS.SUCCESS,
          remark: '從共用副日曆 Z 拉取人工變更並同步回 V',
        });
      }

      for (let i = 0; i < deletes.length; i++) {
        const d = deletes[i];
        const current = lockedEventMap.get(d.event_id);
        if (!current || current.status !== EVENT_STATUS.ACTIVE) continue;

        const nextEv = Object.assign({}, current, { updated_at: nowIso });
        if (cfg.mutation_mode === MUTATION_MODES.DIRECT_WRITE) {
          nextEv.status = EVENT_STATUS.DELETED;
        } else {
          nextEv.status = EVENT_STATUS.SUPERSEDED;
          nextEv.title =
            current.title.indexOf(EVENT_DEFAULTS.CANCELLED_PREFIX) === 0
              ? current.title
              : EVENT_DEFAULTS.CANCELLED_PREFIX + current.title;
          nextEv.color = EVENT_DEFAULTS.CANCELLED_COLOR;
          nextEv.notify_enabled = false;
        }
        vSheet.getRange(current._rowIndex, 1, 1, colCount).setValues([virtualEventToRow_(nextEv)]);
        deletedCount += 1;

        writeAuditLog_({
          actor_key_name: 'Z_CALENDAR_SYNC',
          action_type: AUDIT_ACTIONS.MIRROR_PULL_DELETE,
          target_event_id: current.event_id,
          before_snapshot: toPublicVirtualEvent_(current),
          after_snapshot: toPublicVirtualEvent_(nextEv),
          result_status: AUDIT_STATUS.SUCCESS,
          remark: '副日曆 Z 已移除該事件，同步標記 V 狀態',
        });
      }

      const newRows = [];
      for (let i = 0; i < creates.length; i++) {
        const c = creates[i];
        if (lockedKnownMirrorIds.has(c.mirror_event_id)) continue;
        lockedKnownMirrorIds.add(c.mirror_event_id);

        const newEv = {
          event_id: generateVirtualEventId_(),
          parent_event_id: '',
          status: EVENT_STATUS.ACTIVE,
          title: sanitizeSheetText_(c.title),
          start_iso: c.start_iso,
          end_iso: c.end_iso,
          color: EVENT_DEFAULTS.DEFAULT_COLOR,
          notify_enabled: false,
          created_by_key: 'Z_CALENDAR_SYNC',
          created_at: nowIso,
          updated_at: nowIso,
          mirror_event_id: c.mirror_event_id,
          location: sanitizeSheetText_(c.location || ''),
          description: sanitizeSheetText_(c.description || ''),
          is_all_day: Boolean(c.is_all_day),
        };
        newRows.push(virtualEventToRow_(newEv));
        createdCount += 1;

        writeAuditLog_({
          actor_key_name: 'Z_CALENDAR_SYNC',
          action_type: AUDIT_ACTIONS.MIRROR_PULL_CREATE,
          target_event_id: newEv.event_id,
          after_snapshot: toPublicVirtualEvent_(newEv),
          result_status: AUDIT_STATUS.SUCCESS,
          remark: '從共用副日曆 Z 匯入人工新增行程至 V',
        });
      }

      if (newRows.length > 0) {
        const appendRowStart = vSheet.getLastRow() + 1;
        vSheet.getRange(appendRowStart, 1, newRows.length, colCount).setValues(newRows);
      }

      cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);
      cachePutJson_(CACHE_KEYS.MIRROR_SYNC, { ts: Date.now() }, CACHE_LIMITS.MIRROR_SYNC_TTL_SEC);

      return { created: createdCount, updated: updatedCount, deleted: deletedCount };
    });

    if (!lockOutcome.acquired) {
      return { ok: false, error: 'LOCK_TIMEOUT', created: 0, updated: 0, deleted: 0 };
    }
    return Object.assign({ ok: true }, lockOutcome.result);
  } catch (err) {
    writeAuditLog_({
      actor_key_name: 'Z_CALENDAR_SYNC',
      action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
      result_status: AUDIT_STATUS.ERROR,
      remark: '從副日曆 Z 拉取異動失敗：' + err.message,
    });
    return { ok: false, error: err.message, created: 0, updated: 0, deleted: 0 };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getMirrorTargetCalendar_,
    mirrorCreateToCalendar: mirrorCreateToCalendar_,
    mirrorCreateToCalendar_,
    mirrorRescheduleOnCalendar: mirrorRescheduleOnCalendar_,
    mirrorRescheduleOnCalendar_,
    mirrorDeleteOnCalendar: mirrorDeleteOnCalendar_,
    mirrorDeleteOnCalendar_,
    syncMirrorChangesFromCalendar: syncMirrorChangesFromCalendar_,
    syncMirrorChangesFromCalendar_,
  };
}
