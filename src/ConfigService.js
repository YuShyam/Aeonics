/**
 * @fileoverview System_Config 設定讀寫與白名單驗證服務。
 * Sheet 為唯一真理來源，CacheService 負責加速讀取。
 */

/** @const {RegExp} 合法 IANA 時區格式檢核 */
const TIMEZONE_PATTERN_ = /^[A-Za-z0-9_+\-/]{2,64}$/;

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
function validateConfigPatch(patch, currentConfig) {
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
    } else if (key === 'window_days') {
      const num = Number(val);
      if (
        !Number.isInteger(num) ||
        num < CONFIG_BOUNDS.MIN_WINDOW_DAYS ||
        num > CONFIG_BOUNDS.MAX_WINDOW_DAYS
      ) {
        return {
          valid: false,
          error:
            'window_days 必須為 ' +
            CONFIG_BOUNDS.MIN_WINDOW_DAYS +
            ' 至 ' +
            CONFIG_BOUNDS.MAX_WINDOW_DAYS +
            ' 之間的整數。',
        };
      }
      sanitized[key] = num;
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
    try {
      const parsed = JSON.parse(String(rawValue || '[]'));
      return Array.isArray(parsed) ? parsed : [];
    } catch (err) {
      return [];
    }
  }

  if (key === 'window_days' || key === 'audit_max_rows' || key === 'audit_keep_rows') {
    const num = Number(rawValue);
    return Number.isFinite(num) ? Math.floor(num) : DEFAULT_CONFIG[key];
  }

  return String(rawValue || DEFAULT_CONFIG[key] || '').trim();
}

/**
 * 讀取系統設定（優先命中 CacheService，未命中時由 System_Config 工作表載入）。
 *
 * @param {boolean} [forceRefresh=false] 是否強制忽略快取重讀 Sheet
 * @returns {Object} 完整系統設定物件
 */
function getSystemConfig(forceRefresh) {
  if (!forceRefresh) {
    const cached = cacheGetJson(CACHE_KEYS.CONFIG);
    if (cached && typeof cached === 'object') {
      return cached;
    }
  }

  const ss = getGatewaySpreadsheet();
  const sheet = ss.getSheetByName(SHEET_NAMES.SYSTEM_CONFIG);
  if (!sheet) {
    throw new Error('找不到 System_Config 工作表，請先執行 initializeGateway()。');
  }

  const config = {
    selected_calendar_ids: DEFAULT_CONFIG.selected_calendar_ids.slice(),
    external_ics_urls: DEFAULT_CONFIG.external_ics_urls.slice(),
    window_days: DEFAULT_CONFIG.window_days,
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

  // 防呆夾限：即使管理者手動在 Sheet 填入超標值，執行期仍強制套用硬上限
  config.window_days = Math.max(
    CONFIG_BOUNDS.MIN_WINDOW_DAYS,
    Math.min(CONFIG_BOUNDS.MAX_WINDOW_DAYS, config.window_days)
  );

  cachePutJson(CACHE_KEYS.CONFIG, config, CACHE_LIMITS.CONFIG_TTL_SEC);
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
function updateSystemConfig(patch, actorKeyName) {
  const actor = actorKeyName || 'OWNER';
  const current = getSystemConfig(true);
  const validation = validateConfigPatch(patch, current);

  if (!validation.valid) {
    return buildApiEnvelope(false, 400, {
      error: 'INVALID_CONFIG',
      message: validation.error,
    });
  }

  const lockOutcome = withScriptLock(function () {
    const ss = getGatewaySpreadsheet();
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

    const updated = Object.assign({}, current, sanitized);
    cachePutJson(CACHE_KEYS.CONFIG, updated, CACHE_LIMITS.CONFIG_TTL_SEC);
    cacheRemove(CACHE_KEYS.CAL_SOURCE);

    writeAuditLog({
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
    writeAuditLog({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.LOCK_TIMEOUT,
      result_status: AUDIT_STATUS.ERROR,
      remark: 'updateSystemConfig 取得鎖定逾時',
    });
    return buildApiEnvelope(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  return buildApiEnvelope(true, 200, { config: lockOutcome.result });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    isSafeExternalIcsUrl_,
    validateConfigPatch,
    parseConfigValue_,
    getSystemConfig,
    updateSystemConfig,
  };
}
