/**
 * @fileoverview Audit_Log 同步稽核寫入服務。
 * 特色：
 * 1. 直接同步寫入 Google Sheet（不經 PENDING_LOGS 暫存佇列），避免異常遺失軌跡。
 * 2. 強制去敏消毒（Redaction），確保明文金鑰與 Pepper 絕不進入稽核紀錄。
 * 3. 支援單筆與批次寫入，方便 Phase 2 合併操作。
 */

/** @const {RegExp} 用於偵測並遮罩本系統金鑰格式的正規表達式 */
const RAW_KEY_PATTERN_ = /vcg_(ro|ct|ow)_[a-fA-F0-9]{16,}/g;

/** @const {Set<string>} 禁止記錄明文的敏感物件鍵名（小寫比對） */
const SENSITIVE_FIELD_NAMES_ = new Set([
  'key',
  'raw_key',
  'rawkey',
  'key_token',
  'pepper',
  'vcg_key_pepper',
  'authorization',
  'password',
  'secret',
]);

/**
 * 遞迴去敏函式：遮罩任何疑似金鑰字串與敏感欄位值。
 *
 * @param {*} data 任意資料（物件、陣列、字串或基本型別）
 * @returns {*} 去敏後的安全複本
 */
function redactSensitiveData_(data) {
  if (data === null || data === undefined) {
    return data;
  }

  if (typeof data === 'string') {
    return data.replace(RAW_KEY_PATTERN_, '[REDACTED_KEY]');
  }

  if (Array.isArray(data)) {
    return data.map(function (item) {
      return redactSensitiveData_(item);
    });
  }

  if (typeof data === 'object') {
    const clean = {};
    const keys = Object.keys(data);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (SENSITIVE_FIELD_NAMES_.has(k.toLowerCase())) {
        clean[k] = '[REDACTED]';
      } else {
        clean[k] = redactSensitiveData_(data[k]);
      }
    }
    return clean;
  }

  return data;
}

/**
 * 產生唯一稽核日誌 ID（格式：log_YYYYMMDD_<8hex>）。
 *
 * @returns {string} 唯一日誌識別碼
 */
function generateAuditLogId_() {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const suffix = Utilities.getUuid().replace(/-/g, '').slice(0, 8);
  return 'log_' + y + m + d + '_' + suffix;
}

/**
 * 將快照物件安全序列化為 JSON 字串（先去敏）。
 *
 * @param {*} snapshot 變更前或變更後快照
 * @returns {string} JSON 字串（空值回傳空字串）
 */
function serializeSnapshot_(snapshot) {
  if (snapshot === null || snapshot === undefined || snapshot === '') {
    return '';
  }
  const safe = redactSensitiveData_(snapshot);
  if (typeof safe === 'string') {
    return safe;
  }
  try {
    return JSON.stringify(safe);
  } catch (err) {
    return '[UNSERIALIZABLE_SNAPSHOT]';
  }
}

/**
 * 將單筆稽核輸入轉為符合 Audit_Log 表頭順序的二維列陣列。
 *
 * @param {Object} entry 稽核內容
 * @param {string} [entry.actor_key_name='ANONYMOUS'] 操作來源 Key 名稱或介面
 * @param {string} entry.action_type 動作類型（見 AUDIT_ACTIONS）
 * @param {string} [entry.target_event_id=''] 涉及的事件 ID
 * @param {*} [entry.before_snapshot=''] 變更前快照
 * @param {*} [entry.after_snapshot=''] 變更後快照
 * @param {string} [entry.result_status='SUCCESS'] 結果狀態（見 AUDIT_STATUS）
 * @param {string} [entry.remark=''] 備註
 * @returns {{logId: string, row: Array<*>}} 編號與列資料
 */
function buildAuditRow_(entry) {
  const logId = generateAuditLogId_();
  const timestamp = new Date().toISOString();
  const actor = sanitizeSheetText_(String(entry.actor_key_name || 'ANONYMOUS'));
  const action = String(entry.action_type || 'UNKNOWN');
  const targetId = sanitizeSheetText_(String(entry.target_event_id || ''));
  const beforeJson = serializeSnapshot_(entry.before_snapshot);
  const afterJson = serializeSnapshot_(entry.after_snapshot);
  const status = String(entry.result_status || AUDIT_STATUS.SUCCESS);
  const remark = sanitizeSheetText_(
    String(redactSensitiveData_(entry.remark || ''))
  );

  return {
    logId: logId,
    row: [
      logId,
      timestamp,
      actor,
      action,
      targetId,
      beforeJson,
      afterJson,
      status,
      remark,
    ],
  };
}

/**
 * 批次同步寫入多筆稽核日誌至 Audit_Log 工作表。
 *
 * @param {Array<Object>} entries 稽核項目陣列
 * @returns {string[]} 已寫入的 log_id 陣列
 */
function writeAuditLogsBatch_(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    return [];
  }

  const ss = getGatewaySpreadsheet_();
  const sheet = ss.getSheetByName(SHEET_NAMES.AUDIT_LOG);
  if (!sheet) {
    throw new Error('找不到 Audit_Log 工作表，請先執行 initializeGateway()。');
  }

  const rows = [];
  const logIds = [];

  for (let i = 0; i < entries.length; i++) {
    const built = buildAuditRow_(entries[i] || {});
    logIds.push(built.logId);
    rows.push(built.row);
  }

  const startRow = sheet.getLastRow() + 1;
  sheet.getRange(startRow, 1, rows.length, SHEET_HEADERS[SHEET_NAMES.AUDIT_LOG].length).setValues(rows);

  return logIds;
}

/**
 * 同步寫入單筆稽核日誌至 Audit_Log 工作表。
 *
 * @param {Object} entry 稽核內容（見 buildAuditRow_）
 * @returns {string} 已寫入的 log_id
 */
function writeAuditLog_(entry) {
  const ids = writeAuditLogsBatch_([entry]);
  return ids[0];
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    redactSensitiveData_,
    generateAuditLogId_,
    serializeSnapshot_,
    buildAuditRow_,
    writeAuditLogsBatch: writeAuditLogsBatch_,
    writeAuditLogsBatch_,
    writeAuditLog: writeAuditLog_,
    writeAuditLog_,
  };
}
