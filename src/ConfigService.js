/**
 * @fileoverview System_Config 設定讀寫與白名單驗證服務。
 * Sheet 為唯一真理來源，CacheService 負責加速讀取。
 */

/** @const {RegExp} 合法 IANA 時區格式檢核 */
const TIMEZONE_PATTERN_ = /^[A-Za-z0-9_+\-/]{2,64}$/;

/** @const {Set<string>} 四象限天數設定鍵名 */
const WINDOW_CONFIG_KEYS_ = new Set([
  'read_past_days',
  'read_future_days',
  'write_past_days',
  'write_future_days',
]);

/**
 * 解析並驗證天數窗口輸入（支援 0/1~365 整數、-1 或 "all"）。
 *
 * @param {*} val 輸入值
 * @param {boolean} allowZero 是否允許 0（過去窗口允許 0，未來窗口至少 1）
 * @returns {{valid: boolean, value?: number, error?: string}} 解析結果
 */
function parseWindowDaysInput_(val, allowZero) {
  const trimmed = String(val === null || val === undefined ? '' : val).trim().toLowerCase();
  if (
    val === CONFIG_BOUNDS.ALL_WINDOW_VALUE ||
    trimmed === String(CONFIG_BOUNDS.ALL_WINDOW_VALUE) ||
    trimmed === 'all'
  ) {
    return { valid: true, value: CONFIG_BOUNDS.ALL_WINDOW_VALUE };
  }
  const num = Number(val);
  const minVal = allowZero ? CONFIG_BOUNDS.MIN_PAST_DAYS : CONFIG_BOUNDS.MIN_FUTURE_DAYS;
  if (!Number.isInteger(num) || num < minVal || num > CONFIG_BOUNDS.MAX_EXPLICIT_DAYS) {
    return {
      valid: false,
      error:
        '天數必須為 ' +
        minVal +
        ' 至 ' +
        CONFIG_BOUNDS.MAX_EXPLICIT_DAYS +
        ' 的整數，或填 "all"（-1）。',
    };
  }
  return { valid: true, value: num };
}

/**
 * 將設定中的天數值（含 -1 / "all"）換算為實際套用的技術安全天數。
 *
 * @param {number} daysValue 設定值
 * @returns {number} 實際天數上限
 */
function resolveEffectiveDays_(daysValue) {
  if (daysValue === CONFIG_BOUNDS.ALL_WINDOW_VALUE) {
    return CONFIG_BOUNDS.ALL_WINDOW_TECH_CAP_DAYS;
  }
  const num = Number(daysValue);
  if (!Number.isFinite(num) || num < 0) {
    return 0;
  }
  return Math.min(CONFIG_BOUNDS.ALL_WINDOW_TECH_CAP_DAYS, Math.floor(num));
}

/**
 * 驗證外部 .ics 訂閱網址是否安全（僅允許 HTTPS，阻擋 SSRF 內網與本機位址）。
 *
 * @param {string} url 待檢核的網址
 * @returns {boolean} 是否為安全的外部 HTTPS 網址
 */
function isSafeExternalIcsUrl_(url) {
  if (typeof url !== 'string') {
    return false;
  }
  const trimmed = url.trim();
  if (!/^https:\/\/[^\s/$.?#].[^\s]*$/i.test(trimmed)) {
    return false;
  }
  const hostMatch = trimmed.match(/^https:\/\/([^/:?#]+)/i);
  if (!hostMatch) {
    return false;
  }
  const host = hostMatch[1].toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }
  return true;
}

/**
 * 嚴格驗證設定更新內容（Allow-list 驗證），防止越界或非法型別寫入。
 *
 * @param {Object} patch 欲更新的設定鍵值物件
 * @param {Object} currentConfig 現行完整設定（用於跨欄位檢核，如 audit_keep_rows < audit_max_rows）
 * @returns {{valid: boolean, sanitized?: Object, error?: string}} 驗證結果
 */
function validateConfigPatch_(patch, currentConfig) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { valid: false, error: '設定更新內容必須為 JSON 物件。' };
  }

  const allowedKeys = Object.keys(DEFAULT_CONFIG);
  const inputKeys = Object.keys(patch);
  if (inputKeys.length === 0) {
    return { valid: false, error: '未提供任何待更新的設定欄位。' };
  }

  const sanitized = {};

  for (let i = 0; i < inputKeys.length; i++) {
    const key = inputKeys[i];
    if (allowedKeys.indexOf(key) === -1) {
      return { valid: false, error: '不允許的設定鍵：' + key };
    }

    const val = patch[key];

    if (key === 'selected_calendar_ids') {
      if (!Array.isArray(val)) {
        return { valid: false, error: 'selected_calendar_ids 必須為字串陣列。' };
      }
      const deduped = [];
      for (let j = 0; j < val.length; j++) {
        if (typeof val[j] !== 'string' || val[j].trim().length === 0) {
          return { valid: false, error: 'selected_calendar_ids 包含無效的日曆 ID。' };
        }
        const trimmed = val[j].trim();
        if (deduped.indexOf(trimmed) === -1) {
          deduped.push(trimmed);
        }
      }
      sanitized[key] = deduped;
    } else if (key === 'external_ics_urls') {
      if (!Array.isArray(val)) {
        return { valid: false, error: 'external_ics_urls 必須為 HTTPS 網址陣列。' };
      }
      const dedupedUrls = [];
      for (let j = 0; j < val.length; j++) {
        if (!isSafeExternalIcsUrl_(val[j])) {
          return {
            valid: false,
            error: 'external_ics_urls 僅允許安全的公開 HTTPS 網址（禁止內網/本機位址）。',
          };
        }
        const trimmedUrl = val[j].trim();
        if (dedupedUrls.indexOf(trimmedUrl) === -1) {
          dedupedUrls.push(trimmedUrl);
        }
      }
      sanitized[key] = dedupedUrls;
    } else if (WINDOW_CONFIG_KEYS_.has(key)) {
      const allowZero = key === 'read_past_days' || key === 'write_past_days';
      const parsed = parseWindowDaysInput_(val, allowZero);
      if (!parsed.valid) {
        return { valid: false, error: key + ' 格式錯誤：' + parsed.error };
      }
      sanitized[key] = parsed.value;
    } else if (key === 'mutation_mode') {
      const mode = typeof val === 'string' ? val.trim().toLowerCase() : '';
      if (mode !== MUTATION_MODES.APPEND_TOMBSTONE && mode !== MUTATION_MODES.DIRECT_WRITE) {
        return {
          valid: false,
          error: 'mutation_mode 必須為 append_tombstone 或 direct_write。',
        };
      }
      sanitized[key] = mode;
    } else if (key === 'mirror_calendar_id') {
      if (typeof val !== 'string') {
        return { valid: false, error: 'mirror_calendar_id 必須為字串。' };
      }
      sanitized[key] = val.trim();
    } else if (key === 'allow_post_query_key') {
      if (typeof val === 'boolean') {
        sanitized[key] = val;
      } else if (typeof val === 'string') {
        const lowerBool = val.trim().toLowerCase();
        if (lowerBool === 'true') {
          sanitized[key] = true;
        } else if (lowerBool === 'false') {
          sanitized[key] = false;
        } else {
          return { valid: false, error: 'allow_post_query_key 必須為布林值 true 或 false。' };
        }
      } else {
        return { valid: false, error: 'allow_post_query_key 必須為布林值 true 或 false。' };
      }
    } else if (key === 'timezone') {
      if (typeof val !== 'string' || !TIMEZONE_PATTERN_.test(val.trim())) {
        return { valid: false, error: 'timezone 格式不合法（例：Asia/Taipei）。' };
      }
      sanitized[key] = val.trim();
    } else if (key === 'audit_max_rows') {
      const num = Number(val);
      if (!Number.isInteger(num) || num < CONFIG_BOUNDS.MIN_AUDIT_MAX_ROWS) {
        return {
          valid: false,
          error: 'audit_max_rows 必須為 >= ' + CONFIG_BOUNDS.MIN_AUDIT_MAX_ROWS + ' 的整數。',
        };
      }
      sanitized[key] = num;
    } else if (key === 'audit_keep_rows') {
      const num = Number(val);
      if (!Number.isInteger(num) || num < CONFIG_BOUNDS.MIN_AUDIT_KEEP_ROWS) {
        return {
          valid: false,
          error: 'audit_keep_rows 必須為 >= ' + CONFIG_BOUNDS.MIN_AUDIT_KEEP_ROWS + ' 的整數。',
        };
      }
      sanitized[key] = num;
    }
  }

  const effectiveMax =
    sanitized.audit_max_rows !== undefined
      ? sanitized.audit_max_rows
      : currentConfig.audit_max_rows;
  const effectiveKeep =
    sanitized.audit_keep_rows !== undefined
      ? sanitized.audit_keep_rows
      : currentConfig.audit_keep_rows;

  if (effectiveKeep >= effectiveMax) {
    return {
      valid: false,
      error: 'audit_keep_rows 必須小於 audit_max_rows。',
    };
  }

  return { valid: true, sanitized: sanitized };
}

/**
 * 將 System_Config 工作表內的原始字串解析為對應型別。
 *
 * @param {string} key 設定鍵
 * @param {*} rawValue 儲存格原始值
 * @returns {*} 解析後的值
 */
function parseConfigValue_(key, rawValue) {
  if (key === 'selected_calendar_ids' || key === 'external_ics_urls') {
    if (Array.isArray(rawValue)) {
      return rawValue;
    }
    const rawStr = String(rawValue || '').trim();
    if (!rawStr) {
      return [];
    }
    try {
      const parsed = JSON.parse(rawStr);
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      // 容錯解析：支援試算表手動輸入未加雙引號的 [id1, id2] 或逗號／換行分隔清單
      const stripped = rawStr.replace(/^\[/, '').replace(/\]$/, '');
      const parts = stripped.split(/[,\n]+/);
      const items = [];
      for (let i = 0; i < parts.length; i++) {
        const cleaned = parts[i].trim().replace(/^["']|["']$/g, '').trim();
        if (cleaned) {
          items.push(cleaned);
        }
      }
      return items;
    }
  }

  if (WINDOW_CONFIG_KEYS_.has(key)) {
    const allowZero = key === 'read_past_days' || key === 'write_past_days';
    const parsed = parseWindowDaysInput_(rawValue, allowZero);
    return parsed.valid ? parsed.value : DEFAULT_CONFIG[key];
  }

  if (key === 'audit_max_rows' || key === 'audit_keep_rows') {
    const num = Number(rawValue);
    return Number.isFinite(num) ? Math.floor(num) : DEFAULT_CONFIG[key];
  }

  if (key === 'mutation_mode') {
    const mode = String(rawValue || '').trim().toLowerCase();
    return mode === MUTATION_MODES.APPEND_TOMBSTONE
      ? MUTATION_MODES.APPEND_TOMBSTONE
      : MUTATION_MODES.DIRECT_WRITE;
  }

  if (key === 'allow_post_query_key') {
    if (typeof rawValue === 'boolean') {
      return rawValue;
    }
    const lower = String(rawValue || '').trim().toLowerCase();
    return lower === 'true';
  }

  return String(rawValue || DEFAULT_CONFIG[key] || '').trim();
}

/**
 * 讀取系統設定（優先命中 CacheService，未命中時由 System_Config 工作表載入）。
 *
 * @param {boolean} [forceRefresh=false] 是否強制忽略快取重讀 Sheet
 * @returns {Object} 完整系統設定物件
 */
function getSystemConfig_(forceRefresh) {
  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.CONFIG);
    if (cached && typeof cached === 'object') {
      return cached;
    }
  }

  const ss = getGatewaySpreadsheet_();
  const sheet = ss.getSheetByName(SHEET_NAMES.SYSTEM_CONFIG);
  if (!sheet) {
    throw new Error('找不到 System_Config 工作表，請先執行 initializeGateway_()。');
  }

  const config = {
    selected_calendar_ids: DEFAULT_CONFIG.selected_calendar_ids.slice(),
    external_ics_urls: DEFAULT_CONFIG.external_ics_urls.slice(),
    mirror_calendar_id: DEFAULT_CONFIG.mirror_calendar_id,
    read_past_days: DEFAULT_CONFIG.read_past_days,
    read_future_days: DEFAULT_CONFIG.read_future_days,
    write_past_days: DEFAULT_CONFIG.write_past_days,
    write_future_days: DEFAULT_CONFIG.write_future_days,
    mutation_mode: DEFAULT_CONFIG.mutation_mode,
    allow_post_query_key: DEFAULT_CONFIG.allow_post_query_key,
    timezone: DEFAULT_CONFIG.timezone,
    audit_max_rows: DEFAULT_CONFIG.audit_max_rows,
    audit_keep_rows: DEFAULT_CONFIG.audit_keep_rows,
  };

  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 2).getValues();
    for (let i = 0; i < rows.length; i++) {
      const k = String(rows[i][0] || '').trim();
      if (Object.prototype.hasOwnProperty.call(DEFAULT_CONFIG, k)) {
        config[k] = parseConfigValue_(k, rows[i][1]);
      }
    }
  }

  // 防呆夾限：保留 -1（全部），其餘限制在安全邊界內
  const windowKeys = ['read_past_days', 'read_future_days', 'write_past_days', 'write_future_days'];
  for (let i = 0; i < windowKeys.length; i++) {
    const wk = windowKeys[i];
    const allowZero = wk === 'read_past_days' || wk === 'write_past_days';
    if (config[wk] !== CONFIG_BOUNDS.ALL_WINDOW_VALUE) {
      const minVal = allowZero ? CONFIG_BOUNDS.MIN_PAST_DAYS : CONFIG_BOUNDS.MIN_FUTURE_DAYS;
      config[wk] = Math.max(minVal, Math.min(CONFIG_BOUNDS.MAX_EXPLICIT_DAYS, config[wk]));
    }
  }

  cachePutJson_(CACHE_KEYS.CONFIG, config, CACHE_LIMITS.CONFIG_TTL_SEC);
  return config;
}

/**
 * 更新系統設定（同步寫入 Sheet、清除快取並寫入 Audit_Log）。
 * 僅限 owner 角色於授權驗證通過後呼叫。
 *
 * @param {Object} patch 欲更新的設定欄位
 * @param {string} [actorKeyName='OWNER'] 操作來源識別名稱
 * @returns {{ok: boolean, status: number, config?: Object, error?: string}} 執行結果信封
 */
function updateSystemConfig_(patch, actorKeyName) {
  const actor = actorKeyName || 'OWNER';
  const current = getSystemConfig_(true);
  const validation = validateConfigPatch_(patch, current);

  if (!validation.valid) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_CONFIG',
      message: validation.error,
    });
  }

  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.SYSTEM_CONFIG);
    const lastRow = sheet.getLastRow();
    const keyRowMap = {};

    if (lastRow > 1) {
      const existingRows = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < existingRows.length; i++) {
        const k = String(existingRows[i][0] || '').trim();
        if (k) {
          keyRowMap[k] = i + 2;
        }
      }
    }

    const nowIso = new Date().toISOString();
    const sanitized = validation.sanitized;
    const keysToUpdate = Object.keys(sanitized);
    const newRows = [];

    for (let i = 0; i < keysToUpdate.length; i++) {
      const k = keysToUpdate[i];
      const serializedVal =
        typeof sanitized[k] === 'string'
          ? sanitized[k]
          : JSON.stringify(sanitized[k]);

      if (keyRowMap[k]) {
        sheet.getRange(keyRowMap[k], 2, 1, 2).setValues([[serializedVal, nowIso]]);
      } else {
        newRows.push([k, serializedVal, nowIso, CONFIG_DESCRIPTIONS[k] || '']);
      }
    }

    if (newRows.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, 4).setValues(newRows);
    }

    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }

    const updated = Object.assign({}, current, sanitized);
    cachePutJson_(CACHE_KEYS.CONFIG, updated, CACHE_LIMITS.CONFIG_TTL_SEC);
    cacheRemove_(CACHE_KEYS.CAL_SOURCE);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.CONFIG_UPDATED,
      before_snapshot: current,
      after_snapshot: updated,
      result_status: AUDIT_STATUS.SUCCESS,
      remark: '更新設定欄位：' + keysToUpdate.join(', '),
    });

    return updated;
  });

  if (!lockOutcome.acquired) {
    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.LOCK_TIMEOUT,
      result_status: AUDIT_STATUS.ERROR,
      remark: 'updateSystemConfig_ 取得鎖定逾時',
    });
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  const updatedConfig = lockOutcome.result;
  const warnings = [];
  const windowKeys = ['read_past_days', 'read_future_days', 'write_past_days', 'write_future_days'];
  let hasLargeWindow = false;
  for (let i = 0; i < windowKeys.length; i++) {
    const val = updatedConfig[windowKeys[i]];
    if (val === 365 || val === CONFIG_BOUNDS.ALL_WINDOW_VALUE) {
      hasLargeWindow = true;
      break;
    }
  }
  if (hasLargeWindow) {
    warnings.push(
      '已設定長天數或全部區間（365 / all，技術上限 1095 天）：若行程數量龐大，可能觸發 CacheService 100KB 上限而自動降級為直讀 Sheet，或增加 GAS 執行時間。'
    );
  }

  const effectiveReadFuture =
    updatedConfig.read_future_days === CONFIG_BOUNDS.ALL_WINDOW_VALUE
      ? Infinity
      : updatedConfig.read_future_days;
  const effectiveWriteFuture =
    updatedConfig.write_future_days === CONFIG_BOUNDS.ALL_WINDOW_VALUE
      ? Infinity
      : updatedConfig.write_future_days;

  if (effectiveWriteFuture > effectiveReadFuture) {
    warnings.push(
      '寫入未來天數（' +
        updatedConfig.write_future_days +
        '）大於讀取未來天數（' +
        updatedConfig.read_future_days +
        '）：AI Agent 無法檢查讀取窗口以外的撞期狀況（盲約模式）。'
    );
  }

  if (updatedConfig.mirror_calendar_id) {
    if (
      Array.isArray(updatedConfig.selected_calendar_ids) &&
      updatedConfig.selected_calendar_ids.indexOf(updatedConfig.mirror_calendar_id) !== -1
    ) {
      warnings.push(
        '此日曆已設為雙向同步，系統會自動跳過唯讀讀取防重複（既有行程將允許 AI 調整）。'
      );
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'mirror_calendar_id')) {
      warnings.push(
        '已開啟 Google 日曆雙向同步，請確認已套用 dist-gas/appsscript.mirror.json，並建議選用專門給 AI 協作的日曆。'
      );
    }
  }

  if (
    updatedConfig.allow_post_query_key === true &&
    Object.prototype.hasOwnProperty.call(patch, 'allow_post_query_key')
  ) {
    warnings.push(
      '已開啟 POST URL Query 金鑰傳遞（allow_post_query_key=true）：建議僅核發一把可隨時撤銷的專用 contributor 金鑰給 Muse 等平台，且 owner 管理員金鑰仍會被系統強制封鎖於 URL 之外。'
    );
  }

  return buildApiEnvelope_(true, 200, {
    config: updatedConfig,
    warnings: warnings,
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isSafeExternalIcsUrl_,
    parseWindowDaysInput_,
    resolveEffectiveDays: resolveEffectiveDays_,
    resolveEffectiveDays_,
    validateConfigPatch: validateConfigPatch_,
    validateConfigPatch_,
    parseConfigValue_,
    getSystemConfig: getSystemConfig_,
    getSystemConfig_,
    updateSystemConfig: updateSystemConfig_,
    updateSystemConfig_,
  };
}
