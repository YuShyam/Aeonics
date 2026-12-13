/**
 * Aeonics — All-in-One Google Apps Script Bundle
 * License: GNU AGPL-3.0 (https://github.com/YuShyam/Aeonics)
 *
 * 使用方式（只需 2 個檔案）：
 * 1. 將本檔案完整貼入 Apps Script 的 Code.gs
 * 2. 新增 HTML 檔案命名為 WebUI，貼入同目錄下的 WebUI.html
 * 3. 上方選擇 init 函式按「執行」，接著部署為 Web App 並在瀏覽器開啟即可！
 */

// ============================================================================
// Module: Constants.js
// ============================================================================
/**
 * @fileoverview 系統常數、工作表結構定義、權限角色與快取設定。
 * 所有模組共用此檔案之定義，避免魔術字串散落各處。
 */

/** @const {Object<string, string>} 工作表名稱定義 */
const SHEET_NAMES = Object.freeze({
  INFO: 'Info',
  VIRTUAL_EVENTS: 'Virtual_Events',
  AUDIT_LOG: 'Audit_Log',
  ACCESS_KEYS: 'Access_Keys',
  SYSTEM_CONFIG: 'System_Config',
  ARCHIVED_EVENTS: 'Archived_Events',
});

/** @const {Object<string, string[]>} 各工作表表頭欄位（順序不可隨意更動） */
const SHEET_HEADERS = Object.freeze({
  [SHEET_NAMES.VIRTUAL_EVENTS]: [
    'event_id',
    'parent_event_id',
    'status',
    'title',
    'start_iso',
    'end_iso',
    'color',
    'notify_enabled',
    'created_by_key',
    'created_at',
    'updated_at',
    'mirror_event_id',
    'location',
    'description',
    'is_all_day',
  ],
  [SHEET_NAMES.AUDIT_LOG]: [
    'log_id',
    'timestamp',
    'actor_key_name',
    'action_type',
    'target_event_id',
    'before_snapshot',
    'after_snapshot',
    'result_status',
    'remark',
  ],
  [SHEET_NAMES.ACCESS_KEYS]: [
    'key_name',
    'key_hash',
    'key_prefix',
    'role',
    'is_active',
    'expires_at',
    'created_at',
  ],
  [SHEET_NAMES.SYSTEM_CONFIG]: [
    'config_key',
    'config_value',
    'updated_at',
    'description',
  ],
  [SHEET_NAMES.ARCHIVED_EVENTS]: [
    'event_id',
    'parent_event_id',
    'status',
    'title',
    'start_iso',
    'end_iso',
    'color',
    'notify_enabled',
    'created_by_key',
    'created_at',
    'updated_at',
    'mirror_event_id',
    'location',
    'description',
    'is_all_day',
  ],
});

/** @const {Object<string, string>} Script Properties 鍵名（僅存極少量環境機敏參數） */
const SCRIPT_PROP_KEYS = Object.freeze({
  SPREADSHEET_ID: 'VCG_SPREADSHEET_ID',
  KEY_PEPPER: 'VCG_KEY_PEPPER',
  WEB_APP_URL: 'VCG_WEB_APP_URL',
  FIRST_RUN_LOCKED: 'VCG_FIRST_RUN_LOCKED',
});

/** @const {Object<string, string>} CacheService 快取鍵名 */
const CACHE_KEYS = Object.freeze({
  KEYS: 'VCG_CACHE_KEYS_V1',
  CONFIG: 'VCG_CACHE_CONFIG_V1',
  EVENTS_ACTIVE: 'VCG_CACHE_EVENTS_ACTIVE_V1',
  CAL_SOURCE: 'VCG_CACHE_CAL_SOURCE_V1',
  MIRROR_SYNC: 'VCG_CACHE_MIRROR_SYNC_V1',
  AUTH_FAIL_PREFIX: 'VCG_AUTH_FAIL_',
});

/** @const {Object<string, number>} 快取 TTL（秒）與容量邊界 */
const CACHE_LIMITS = Object.freeze({
  KEYS_TTL_SEC: 240,        // 4 分鐘（搭配 onEdit 立即失效）
  CONFIG_TTL_SEC: 300,      // 5 分鐘
  EVENTS_TTL_SEC: 180,      // 3 分鐘
  CAL_SOURCE_TTL_SEC: 120,  // 2 分鐘
  MIRROR_SYNC_TTL_SEC: 15,  // Z 日曆雙向同步節流視窗（15 秒）
  MAX_VALUE_BYTES: 95000,   // GAS CacheService 單鍵上限 100KB，保留安全餘裕
  AUTH_FAIL_WINDOW_SEC: 60, // 認證失敗速率計算視窗
  AUTH_FAIL_MAX_PER_MIN: 20,// 每分鐘最多允許失敗次數
});

/** @const {Object<string, string>} 權限角色枚舉 */
const ROLES = Object.freeze({
  READONLY: 'readonly',
  CONTRIBUTOR: 'contributor',
  OWNER: 'owner',
});

/** @const {Object<string, number>} 角色權限層級（數值越高權限越大） */
const ROLE_RANK = Object.freeze({
  [ROLES.READONLY]: 1,
  [ROLES.CONTRIBUTOR]: 2,
  [ROLES.OWNER]: 3,
});

/** @const {Object<string, string>} 金鑰前綴對應角色代碼 */
const ROLE_PREFIX_MAP = Object.freeze({
  [ROLES.READONLY]: 'ro',
  [ROLES.CONTRIBUTOR]: 'ct',
  [ROLES.OWNER]: 'ow',
});

/** @const {Object<string, string>} 稽核動作類型 */
const AUDIT_ACTIONS = Object.freeze({
  CREATE: 'CREATE',
  AUTO_RESCHEDULE: 'AUTO_RESCHEDULE',
  DIRECT_UPDATE: 'DIRECT_UPDATE',
  DEDUP_BLOCKED: 'DEDUP_BLOCKED',
  RANGE_REJECTED: 'RANGE_REJECTED',
  OWNER_DELETE: 'OWNER_DELETE',
  DIRECT_DELETE: 'DIRECT_DELETE',
  DAILY_ARCHIVE: 'DAILY_ARCHIVE',
  AUTH_FAILED: 'AUTH_FAILED',
  LOCK_TIMEOUT: 'LOCK_TIMEOUT',
  CONFIG_UPDATED: 'CONFIG_UPDATED',
  KEY_CREATED: 'KEY_CREATED',
  KEY_REVOKED: 'KEY_REVOKED',
  MIRROR_SYNC_ERROR: 'MIRROR_SYNC_ERROR',
  MIRROR_PULL_CREATE: 'MIRROR_PULL_CREATE',
  MIRROR_PULL_UPDATE: 'MIRROR_PULL_UPDATE',
  MIRROR_PULL_DELETE: 'MIRROR_PULL_DELETE',
});

/** @const {Object<string, string>} 虛擬行程修改與刪除策略 */
const MUTATION_MODES = Object.freeze({
  APPEND_TOMBSTONE: 'append_tombstone',
  DIRECT_WRITE: 'direct_write',
});

/** @const {Object<string, string>} 稽核結果狀態 */
const AUDIT_STATUS = Object.freeze({
  SUCCESS: 'SUCCESS',
  BLOCKED: 'BLOCKED',
  ERROR: 'ERROR',
});

/** @const {Object<string, *>} 系統預設設定值與硬上限 */
const DEFAULT_CONFIG = Object.freeze({
  selected_calendar_ids: [],
  external_ics_urls: [],
  mirror_calendar_id: '',
  read_past_days: 0,
  read_future_days: 14,
  write_past_days: 0,
  write_future_days: 14,
  mutation_mode: MUTATION_MODES.DIRECT_WRITE,
  allow_post_query_key: false,
  timezone: 'Asia/Taipei',
  audit_max_rows: 20000,
  audit_keep_rows: 5000,
});

/** @const {Object<string, string>} 事件狀態枚舉 */
const EVENT_STATUS = Object.freeze({
  ACTIVE: 'active',
  SUPERSEDED: 'superseded',
  DELETED: 'deleted',
});

/** @const {Object<string, string>} 預設顯示色碼與作廢標記 */
const EVENT_DEFAULTS = Object.freeze({
  DEFAULT_COLOR: '#1A73E8',
  CANCELLED_COLOR: '#9E9E9E',
  CANCELLED_PREFIX: '[CANCELLED] ',
});

/** @const {Object<string, number>} 系統安全硬性邊界 */
const CONFIG_BOUNDS = Object.freeze({
  ALL_WINDOW_VALUE: -1,
  ALL_WINDOW_TECH_CAP_DAYS: 1095, // 選擇 "all" 時的技術保護上限（約 3 年），避免 GAS 逾時
  MAX_EXPLICIT_DAYS: 365,
  MIN_FUTURE_DAYS: 1,
  MIN_PAST_DAYS: 0,
  MIN_AUDIT_MAX_ROWS: 1000,
  MIN_AUDIT_KEEP_ROWS: 100,
  LOCK_TIMEOUT_MS: 10000,
});

/** @const {Object<string, string>} System_Config 預設欄位說明 */
const CONFIG_DESCRIPTIONS = Object.freeze({
  selected_calendar_ids: '唯讀聚合的 Google 日曆 ID 清單（JSON 陣列）',
  external_ics_urls: '唯讀聚合的外部 HTTPS .ics 訂閱網址（支援 Outlook / iCloud / Fastmail 等）',
  mirror_calendar_id: '選填：同步新排程的 Google 日曆 ID（留空代表不同步）',
  read_past_days: '允許讀取的過去天數（0、7、14、30、60、90、365 或 -1 代表全部）',
  read_future_days: '允許讀取的未來天數（7、14、30、60、90、365 或 -1 代表全部）',
  write_past_days: '允許補登或修改的過去天數（0 代表不允許補登過去，或填天數 / -1 代表全部）',
  write_future_days: '允許寫入的未來天數上限（7、14、30、60、90、365 或 -1 代表全部）',
  mutation_mode: '行程修改方式：direct_write（預設：直接修改與刪除）或 append_tombstone（修改時保留舊紀錄）',
  allow_post_query_key: '選配：是否允許 POST 從 URL Query (?key=...) 讀取 readonly/contributor 金鑰（預設 FALSE；僅建議在 Muse/Zapier 等無法把密鑰注入 JSON Body 的平台開啟，owner 金鑰仍永遠禁止走 URL）',
  timezone: '系統預設時區（IANA 格式，例如 Asia/Taipei）',
  audit_max_rows: 'Audit_Log 觸發自動歸檔輪替的列數上限',
  audit_keep_rows: 'Audit_Log 輪替後在主表保留的最新列數',
});

/**
 * 防止 Google Sheets 公式注入（Formula Injection）：
 * 若純文字以 =、+、-、@ 開頭，加上前導單引號強制視為文字。
 * 注意：不應套用於已知的 ISO 日期、JSON 字串或布林值欄位。
 *
 * @param {*} value 待寫入的儲存格值
 * @returns {*} 消毒後的值
 */
function sanitizeSheetText_(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return value;
  }
  const firstChar = value.charAt(0);
  if (firstChar === '=' || firstChar === '+' || firstChar === '-' || firstChar === '@') {
    return "'" + value;
  }
  return value;
}

/**
 * 建立統一的 API JSON 回應信封（因應 GAS ContentService 無法自訂 HTTP Status Code）。
 *
 * @param {boolean} ok 是否成功
 * @param {number} status 語意狀態碼（如 200, 400, 401, 403, 429, 500, 503）
 * @param {Object} [payload={}] 成功資料或錯誤細節
 * @returns {{ok: boolean, status: number, timestamp: string}} 統一信封物件
 */
function buildApiEnvelope_(ok, status, payload) {
  const base = {
    ok: Boolean(ok),
    status: status,
    timestamp: new Date().toISOString(),
  };
  if (payload && typeof payload === 'object') {
    return Object.assign(base, payload);
  }
  return base;
}

// ============================================================================
// Module: CacheHelper.js
// ============================================================================
/**
 * @fileoverview CacheService 安全封裝層。
 * 提供 JSON 自動序列化、100KB 容量防護、快取失效與容錯機制。
 * 快取僅作為加速層，任何快取異常皆應降級回 Sheet 讀取，不得中斷主流程。
 */

/**
 * 取得 Script 層級快取實例。
 * @returns {GoogleAppsScript.Cache.Cache} ScriptCache 實例
 */
function getScriptCache_() {
  return CacheService.getScriptCache();
}

/**
 * 從快取讀取並反序列化 JSON 資料。
 *
 * @param {string} key 快取鍵名
 * @returns {*|null} 反序列化後的物件；未命中或解析失敗時回傳 null
 */
function cacheGetJson_(key) {
  if (!key || typeof key !== 'string') {
    return null;
  }
  try {
    const raw = getScriptCache_().get(key);
    if (raw === null || raw === undefined) {
      return null;
    }
    return JSON.parse(raw);
  } catch (err) {
    Logger.log('[CacheHelper] cacheGetJson 失敗 (%s): %s', key, err.message);
    return null;
  }
}

/**
 * 將物件序列化為 JSON 並寫入快取。
 * 若超過安全容量上限（95KB），略過快取寫入而不拋錯，確保主流程不受影響。
 *
 * @param {string} key 快取鍵名
 * @param {*} value 待快取之資料
 * @param {number} ttlSeconds 存活時間（秒，GAS 上限 21600 秒）
 * @returns {boolean} 是否成功寫入快取
 */
function cachePutJson_(key, value, ttlSeconds) {
  if (!key || typeof key !== 'string') {
    return false;
  }
  try {
    const serialized = JSON.stringify(value);
    const byteLength = Utilities.newBlob(serialized).getBytes().length;
    if (byteLength > CACHE_LIMITS.MAX_VALUE_BYTES) {
      Logger.log(
        '[CacheHelper] 快取值超過安全上限 (%s bytes > %s)，略過寫入: %s',
        byteLength,
        CACHE_LIMITS.MAX_VALUE_BYTES,
        key
      );
      return false;
    }
    const safeTtl = Math.max(1, Math.min(21600, Math.floor(ttlSeconds || 60)));
    getScriptCache_().put(key, serialized, safeTtl);
    return true;
  } catch (err) {
    Logger.log('[CacheHelper] cachePutJson 失敗 (%s): %s', key, err.message);
    return false;
  }
}

/**
 * 移除單一快取鍵。
 *
 * @param {string} key 快取鍵名
 */
function cacheRemove_(key) {
  if (!key || typeof key !== 'string') {
    return;
  }
  try {
    getScriptCache_().remove(key);
  } catch (err) {
    Logger.log('[CacheHelper] cacheRemove 失敗 (%s): %s', key, err.message);
  }
}

/**
 * 批次移除多個快取鍵。
 *
 * @param {string[]} keys 快取鍵名陣列
 */
function cacheRemoveAll_(keys) {
  if (!Array.isArray(keys) || keys.length === 0) {
    return;
  }
  try {
    getScriptCache_().removeAll(keys);
  } catch (err) {
    Logger.log('[CacheHelper] cacheRemoveAll 失敗: %s', err.message);
  }
}

// ============================================================================
// Module: LockHelper.js
// ============================================================================
/**
 * @fileoverview LockService 併發控制封裝。
 * 所有寫入與狀態異動皆須透過 withScriptLock 執行，防止併發寫入競態與覆蓋。
 */

/**
 * 在 ScriptLock 保護下執行回呼函式。
 * 確保不論回呼成功或拋出例外，鎖定皆會於 finally 區塊釋放。
 *
 * @template T
 * @param {function(): T} fn 需原子化執行的作業
 * @param {number} [timeoutMs=CONFIG_BOUNDS.LOCK_TIMEOUT_MS] 等待鎖定逾時毫秒數
 * @returns {{acquired: boolean, result?: T, error?: string}} 執行結果物件
 */
function withScriptLock_(fn, timeoutMs) {
  if (typeof fn !== 'function') {
    throw new Error('withScriptLock 需要傳入有效的回呼函式');
  }

  const waitMs = typeof timeoutMs === 'number' && timeoutMs > 0
    ? timeoutMs
    : CONFIG_BOUNDS.LOCK_TIMEOUT_MS;

  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(waitMs);

  if (!acquired) {
    return {
      acquired: false,
      error: 'LOCK_TIMEOUT',
    };
  }

  try {
    const result = fn();
    return {
      acquired: true,
      result: result,
    };
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      Logger.log('[LockHelper] 釋放鎖定異常: %s', releaseErr.message);
    }
  }
}

// ============================================================================
// Module: StorageInit.js
// ============================================================================
/**
 * @fileoverview Google Sheet 基礎設施初始化、Pepper 安全管理與 onEdit 觸發器安裝。
 */

/**
 * 取得本閘道系統綁定的 Google Spreadsheet 實例（Fail-Closed）。
 * 優先讀取 Script Properties 的 VCG_SPREADSHEET_ID，若未設定則嘗試取用綁定試算表。
 *
 * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet} 目標試算表實例
 * @throws {Error} 無法解析試算表時直接拋錯拒絕執行
 */
function getGatewaySpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const sheetId = props.getProperty(SCRIPT_PROP_KEYS.SPREADSHEET_ID);

  if (sheetId && sheetId.trim().length > 0) {
    return SpreadsheetApp.openById(sheetId.trim());
  }

  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    return active;
  }

  throw new Error(
    '找不到目標試算表：請先執行 initializeGateway(spreadsheetId) 或在 Script Properties 設定 VCG_SPREADSHEET_ID。'
  );
}

/**
 * 確保指定工作表存在並具備正確表頭。
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss 目標試算表
 * @param {string} sheetName 工作表名稱
 * @param {string[]} headers 表頭欄位陣列
 * @returns {{sheet: GoogleAppsScript.Spreadsheet.Sheet, created: boolean}} 工作表實例與是否新建
 */
function ensureSheetWithHeaders_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  let created = false;

  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    created = true;
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else {
    // 升級擴充欄位時，安全補齊第一列缺少的表頭，不動既有資料列
    const existingHeaderRow = sheet.getRange(1, 1, 1, headers.length).getValues()[0];
    for (let i = 0; i < headers.length; i++) {
      if (!String(existingHeaderRow[i] || '').trim()) {
        sheet.getRange(1, i + 1).setValue(headers[i]);
      }
    }
  }

  return { sheet: sheet, created: created };
}

/**
 * 確保 Script Properties 中已存在高熵 KEY_PEPPER（64 hex = 256 bit）。
 * 若已存在則絕不覆蓋，避免現有金鑰全數失效。
 *
 * @returns {{created: boolean}} 是否為本次新建
 */
function ensureKeyPepper_() {
  const props = PropertiesService.getScriptProperties();
  const existing = props.getProperty(SCRIPT_PROP_KEYS.KEY_PEPPER);

  if (existing && existing.length >= 64) {
    return { created: false };
  }

  const seed = [
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    String(Date.now()),
  ].join(':');

  const digestBytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    seed,
    Utilities.Charset.UTF_8
  );
  const pepperHex = bytesToHex_(digestBytes);
  props.setProperty(SCRIPT_PROP_KEYS.KEY_PEPPER, pepperHex);

  return { created: true };
}

/**
 * 將 GAS byte 陣列（signed -128..127）轉為小寫十六進位字串。
 *
 * @param {number[]} bytes 位元組陣列
 * @returns {string} 小寫 hex 字串
 */
function bytesToHex_(bytes) {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const unsigned = (bytes[i] + 256) % 256;
    hex += (unsigned < 16 ? '0' : '') + unsigned.toString(16);
  }
  return hex;
}

/**
 * 初始化 System_Config 預設鍵值（僅補齊缺少的設定鍵，不覆蓋既有設定）。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} configSheet System_Config 工作表
 * @returns {number} 本次補齊的設定列數
 */
function seedDefaultConfigRows_(configSheet) {
  const lastRow = configSheet.getLastRow();
  const existingKeys = new Set();

  if (lastRow > 1) {
    const keyCol = configSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keyCol.length; i++) {
      const k = String(keyCol[i][0] || '').trim();
      if (k) {
        existingKeys.add(k);
      }
    }
  }

  const nowIso = new Date().toISOString();
  const rowsToInsert = [];
  const defaultKeys = Object.keys(DEFAULT_CONFIG);

  for (let i = 0; i < defaultKeys.length; i++) {
    const key = defaultKeys[i];
    if (!existingKeys.has(key)) {
      const val = DEFAULT_CONFIG[key];
      const serialized = typeof val === 'string' ? val : JSON.stringify(val);
      rowsToInsert.push([
        key,
        serialized,
        nowIso,
        CONFIG_DESCRIPTIONS[key] || '',
      ]);
    }
  }

  if (rowsToInsert.length > 0) {
    const startRow = Math.max(2, configSheet.getLastRow() + 1);
    configSheet
      .getRange(startRow, 1, rowsToInsert.length, 4)
      .setValues(rowsToInsert);
  }

  return rowsToInsert.length;
}

/**
 * 確保 Info 說明分頁存在（首次初始化會將預設「工作表1 / Sheet1」更名為 Info 並移至首頁）。
 * 僅寫入 Web App 網址、.ics 訂閱格式與操作指引，嚴禁存入任何明文金鑰。
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss 目標試算表
 * @returns {{sheetName: string, renamedFromDefault: boolean}} 處理結果
 */
function ensureInfoSheet_(ss) {
  let infoSheet = ss.getSheetByName(SHEET_NAMES.INFO);
  let renamedFromDefault = false;

  if (!infoSheet) {
    const defaultSheet = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
    if (defaultSheet && typeof defaultSheet.setName === 'function') {
      defaultSheet.setName(SHEET_NAMES.INFO);
      infoSheet = defaultSheet;
      renamedFromDefault = true;
    } else {
      infoSheet = ss.insertSheet(SHEET_NAMES.INFO);
    }
  }

  if (typeof ss.setActiveSheet === 'function' && typeof ss.moveActiveSheet === 'function') {
    try {
      ss.setActiveSheet(infoSheet);
      ss.moveActiveSheet(1);
    } catch (moveErr) {
      Logger.log('[StorageInit] 移動 Info 分頁至首頁略過: %s', moveErr.message);
    }
  }

  let webUrl = '（尚未部署 Web App：請點右上方「部署 -> 新增部署作業 -> 網頁應用程式」取得 /exec 網址）';
  if (typeof resolveWebAppExecUrl_ === 'function') {
    const resolved = resolveWebAppExecUrl_();
    if (resolved && resolved.indexOf('https://script.google.com/macros/s/') === 0) {
      webUrl = resolved;
    }
  }

  const rows = [
    ['項目', '說明與資訊（本頁不含明文金鑰，試算表仍應妥善控管權限）'],
    ['系統名稱', 'Aeonics — 讓 AI 幫你排程，但絕不碰原本的日曆'],
    ['Web App /exec 網址', webUrl],
    ['.ics 訂閱網址格式', '<你的_WebApp_/exec_網址>?format=ics&key=<你的_readonly_金鑰>'],
    ['首次開通與拿取金鑰', '打開上方 /exec 網址依畫面完成開通；或於 GAS 編輯器執行 mintKeys 重新建立一組金鑰'],
    ['查看 AI 指令範本', '登入 Web UI「Owner 管理控制台」可即時帶入金鑰複製，或在 GAS 執行 showAiPromptTemplate'],
    ['更新程式後如何發佈', '貼上新版程式碼後請點右上角「部署 -> 管理部署作業 -> 編輯 -> 建立新版本 -> 部署」（GAS 平台限制無法由 init 自動部署）'],
    ['最後 init 更新時間', new Date().toISOString()],
  ];

  infoSheet.getRange(1, 1, rows.length, 2).setValues(rows);
  infoSheet.setFrozenRows(1);

  return {
    sheetName: SHEET_NAMES.INFO,
    renamedFromDefault: renamedFromDefault,
  };
}

/**
 * 執行 Phase 1 完整環境初始化（冪等，可重複安全執行）。
 * 1. 綁定 Spreadsheet ID（若有傳入）。
 * 2. 建立 5 張核心工作表與凍結表頭。
 * 3. 補齊 System_Config 預設列。
 * 4. 確保 Script Properties 中存在 KEY_PEPPER。
 * 5. 清除相關快取。
 *
 * @param {string} [spreadsheetId] 目標 Google Sheet ID（若腳本已綁定試算表可省略）
 * @returns {{spreadsheetId: string, createdSheets: string[], seededConfigCount: number, pepperCreated: boolean}} 初始化摘要
 */
function initializeGateway_(spreadsheetId) {
  const props = PropertiesService.getScriptProperties();
  if (spreadsheetId && typeof spreadsheetId === 'string' && spreadsheetId.trim()) {
    props.setProperty(SCRIPT_PROP_KEYS.SPREADSHEET_ID, spreadsheetId.trim());
  }

  const ss = getGatewaySpreadsheet_();
  if (!props.getProperty(SCRIPT_PROP_KEYS.SPREADSHEET_ID)) {
    props.setProperty(SCRIPT_PROP_KEYS.SPREADSHEET_ID, ss.getId());
  }

  const createdSheets = [];
  const sheetOrder = [
    SHEET_NAMES.VIRTUAL_EVENTS,
    SHEET_NAMES.AUDIT_LOG,
    SHEET_NAMES.ACCESS_KEYS,
    SHEET_NAMES.SYSTEM_CONFIG,
    SHEET_NAMES.ARCHIVED_EVENTS,
  ];

  for (let i = 0; i < sheetOrder.length; i++) {
    const name = sheetOrder[i];
    const res = ensureSheetWithHeaders_(ss, name, SHEET_HEADERS[name]);
    if (res.created) {
      createdSheets.push(name);
    }
  }

  const configSheet = ss.getSheetByName(SHEET_NAMES.SYSTEM_CONFIG);
  const seededConfigCount = seedDefaultConfigRows_(configSheet);
  const pepperRes = ensureKeyPepper_();
  const infoRes = ensureInfoSheet_(ss);

  if (typeof SpreadsheetApp.flush === 'function') {
    SpreadsheetApp.flush();
  }

  cacheRemoveAll_([
    CACHE_KEYS.KEYS,
    CACHE_KEYS.CONFIG,
    CACHE_KEYS.EVENTS_ACTIVE,
    CACHE_KEYS.CAL_SOURCE,
  ]);

  return {
    spreadsheetId: ss.getId(),
    createdSheets: createdSheets,
    seededConfigCount: seededConfigCount,
    pepperCreated: pepperRes.created,
    infoSheetRenamed: infoRes.renamedFromDefault,
  };
}

/**
 * Installable onEdit 觸發器處理函式：
 * 當管理者手動修改 Access_Keys 或 System_Config 分頁時，立即清除對應快取，
 * 確保金鑰撤銷與設定異動零延遲生效。
 *
 * @param {GoogleAppsScript.Events.SheetsOnEdit} e 試算表編輯事件物件
 */
function onGatewaySheetEdit(e) {
  if (!e || !e.range) {
    return;
  }
  const sheet = e.range.getSheet();
  if (!sheet) {
    return;
  }

  const sheetName = sheet.getName();
  if (sheetName === SHEET_NAMES.ACCESS_KEYS) {
    cacheRemove_(CACHE_KEYS.KEYS);
    Logger.log('[StorageInit] 偵測到 Access_Keys 變更，已立即清除金鑰快取。');
  } else if (sheetName === SHEET_NAMES.SYSTEM_CONFIG) {
    cacheRemoveAll_([CACHE_KEYS.CONFIG, CACHE_KEYS.CAL_SOURCE]);
    Logger.log('[StorageInit] 偵測到 System_Config 變更，已立即清除設定與日曆快取。');
  }
}

/**
 * 冪等安裝 onGatewaySheetEdit 試算表編輯觸發器（避免重複安裝）。
 *
 * @returns {{installed: boolean, alreadyExists: boolean}} 安裝結果
 */
function installOnEditTrigger_() {
  const ss = getGatewaySpreadsheet_();
  const triggers = ScriptApp.getProjectTriggers();

  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'onGatewaySheetEdit') {
      return { installed: false, alreadyExists: true };
    }
  }

  ScriptApp.newTrigger('onGatewaySheetEdit')
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  return { installed: true, alreadyExists: false };
}

// ============================================================================
// Module: AuditService.js
// ============================================================================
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

// ============================================================================
// Module: ConfigService.js
// ============================================================================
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

// ============================================================================
// Module: AuthService.js
// ============================================================================
/**
 * @fileoverview 金鑰生成、HMAC-SHA-512 + Pepper 雜湊驗證、即時撤銷與速率保護服務。
 *
 * 安全設計原則：
 * 1. 金鑰採 >=256-bit 高熵隨機產生，明文僅於建立當下回傳一次，Sheet 只存 HMAC-SHA-512。
 * 2. Pepper 僅存於 Script Properties，缺失時 Fail-Closed 拒絕驗證（絕不使用硬編碼預設值）。
 * 3. 雜湊比對全程採固定時間（Constant-Time）比較，且掃描全部啟用索引不提前中斷。
 * 4. 驗證失敗一律記錄 AUTH_FAILED（不含明文金鑰）並套用每分鐘失敗速率保護。
 */

/**
 * 取得 Script Properties 中的 KEY_PEPPER（Fail-Closed）。
 *
 * @returns {string} 64-hex Pepper 秘密值
 * @throws {Error} Pepper 缺失或長度不足時拒絕運作
 */
function getRequiredPepper_() {
  const pepper = PropertiesService.getScriptProperties().getProperty(
    SCRIPT_PROP_KEYS.KEY_PEPPER
  );
  if (!pepper || pepper.length < 64) {
    throw new Error(
      '系統未完成金鑰 Pepper 初始化（VCG_KEY_PEPPER 缺失），拒絕驗證請求。請先執行 initializeGateway()。'
    );
  }
  return pepper;
}

/**
 * 產生 256-bit（64 hex 字元）高熵隨機字串。
 * 結合多組 UUIDv4 與 SHA-512 混洗後取前 64 hex，避免使用不安全的 Math.random()。
 *
 * @returns {string} 64 字元小寫十六進位隨機字串
 */
function generateHighEntropyTokenHex_() {
  const entropyInput = [
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    String(Date.now()),
  ].join('|');

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_512,
    entropyInput,
    Utilities.Charset.UTF_8
  );
  return bytesToHex_(digest).slice(0, 64);
}

/**
 * 使用 HMAC-SHA-512(pepper, rawKey) 計算金鑰雜湊值（128 hex 字元）。
 *
 * @param {string} rawKey 原始明文金鑰
 * @returns {string} 小寫十六進位 HMAC-SHA-512 雜湊值
 */
function computeKeyHmac_(rawKey) {
  if (typeof rawKey !== 'string' || rawKey.length === 0) {
    throw new Error('無效的金鑰輸入');
  }
  const pepper = getRequiredPepper_();
  const sigBytes = Utilities.computeHmacSignature(
    Utilities.MacAlgorithm.HMAC_SHA_512,
    rawKey,
    pepper,
    Utilities.Charset.UTF_8
  );
  return bytesToHex_(sigBytes);
}

/**
 * 固定時間字串比對（Constant-Time Comparison），防止時序側信道攻擊。
 *
 * @param {string} a 字串 A
 * @param {string} b 字串 B
 * @returns {boolean} 兩字串是否完全相等
 */
function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;

  for (let i = 0; i < maxLen; i++) {
    const codeA = i < lenA ? a.charCodeAt(i) : 0;
    const codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }

  return diff === 0;
}

/**
 * 檢查並遞增認證失敗速率計數器（依來源通道分桶，每分鐘滑動視窗）。
 *
 * @param {string} bucketKey 來源通道識別（如 API / WEB / ICS）
 * @returns {{blocked: boolean, count: number}} 速率檢查結果
 */
function checkAuthRateLimit_(bucketKey) {
  const safeBucket = String(bucketKey || 'GLOBAL').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
  const minuteSlice = Math.floor(Date.now() / 60000);
  const cacheKey = CACHE_KEYS.AUTH_FAIL_PREFIX + safeBucket + '_' + minuteSlice;
  const current = cacheGetJson_(cacheKey);
  const count = typeof current === 'number' ? current : 0;
  return {
    blocked: count >= CACHE_LIMITS.AUTH_FAIL_MAX_PER_MIN,
    count: count,
    cacheKey: cacheKey,
  };
}

/**
 * 遞增認證失敗次數。
 *
 * @param {string} cacheKey 速率計數快取鍵
 * @param {number} currentCount 目前計數
 */
function incrementAuthFailCount_(cacheKey, currentCount) {
  cachePutJson_(cacheKey, currentCount + 1, CACHE_LIMITS.AUTH_FAIL_WINDOW_SEC + 10);
}

/**
 * 讀取 Access_Keys 雜湊索引表（優先命中 CacheService，TTL 4 分鐘）。
 *
 * @param {boolean} [forceRefresh=false] 是否強制重讀 Sheet
 * @returns {Array<{key_name: string, key_hash: string, key_prefix: string, role: string, is_active: boolean, expires_at: string}>} 金鑰記錄陣列
 */
function loadKeyIndex_(forceRefresh) {
  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.KEYS);
    if (Array.isArray(cached)) {
      return cached;
    }
  }

  const ss = getGatewaySpreadsheet_();
  const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
  if (!sheet) {
    throw new Error('找不到 Access_Keys 工作表，請先執行 initializeGateway()。');
  }

  const records = [];
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
    for (let i = 0; i < rows.length; i++) {
      const keyHash = String(rows[i][1] || '').trim().toLowerCase();
      if (!keyHash) {
        continue;
      }
      const rawActive = rows[i][4];
      const isActive = rawActive === true || String(rawActive).toUpperCase() === 'TRUE';
      records.push({
        key_name: String(rows[i][0] || '').trim(),
        key_hash: keyHash,
        key_prefix: String(rows[i][2] || '').trim(),
        role: String(rows[i][3] || '').trim().toLowerCase(),
        is_active: isActive,
        expires_at: String(rows[i][5] || '').trim(),
      });
    }
  }

  cachePutJson_(CACHE_KEYS.KEYS, records, CACHE_LIMITS.KEYS_TTL_SEC);
  return records;
}

/**
 * 建立一組新的高強度存取金鑰並寫入 Access_Keys（僅存雜湊，明文僅回傳一次）。
 *
 * @param {string} keyName 金鑰用途名稱（例：AI_Agent_Main）
 * @param {string} role 角色權限（readonly / contributor / owner）
 * @param {string} [expiresAtIso=''] 到期日 ISO 字串（選填）
 * @param {string} [actorKeyName='OWNER_SETUP'] 建立者名稱
 * @returns {{ok: boolean, status: number, key?: Object, error?: string}} 建立結果（含唯一一次明文 raw_key）
 */
function createAccessKey_(keyName, role, expiresAtIso, actorKeyName) {
  const cleanName = typeof keyName === 'string' ? keyName.trim() : '';
  const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : '';

  if (!cleanName || cleanName.length > 64) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_KEY_NAME',
      message: 'key_name 必須為 1~64 字元的非空字串。',
    });
  }

  if (!ROLE_PREFIX_MAP[cleanRole]) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_ROLE',
      message: 'role 必須為 readonly、contributor 或 owner。',
    });
  }

  let cleanExpires = '';
  if (expiresAtIso && String(expiresAtIso).trim().length > 0) {
    const parsedDate = new Date(expiresAtIso);
    if (isNaN(parsedDate.getTime())) {
      return buildApiEnvelope_(false, 400, {
        error: 'INVALID_EXPIRES_AT',
        message: 'expires_at 必須為合法的 ISO-8601 時間格式。',
      });
    }
    cleanExpires = parsedDate.toISOString();
  }

  const rawKey = 'vcg_' + ROLE_PREFIX_MAP[cleanRole] + '_' + generateHighEntropyTokenHex_();
  const keyHash = computeKeyHmac_(rawKey);
  const keyPrefix = rawKey.slice(0, 11); // 例：vcg_ro_a1b2
  const nowIso = new Date().toISOString();
  const actor = actorKeyName || 'OWNER_SETUP';

  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
    if (!sheet) {
      throw new Error('找不到 Access_Keys 工作表，請先執行 initializeGateway()。');
    }

    const row = [
      sanitizeSheetText_(cleanName),
      keyHash,
      keyPrefix,
      cleanRole,
      true,
      cleanExpires,
      nowIso,
    ];
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 7).setValues([row]);
    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    cacheRemove_(CACHE_KEYS.KEYS);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.KEY_CREATED,
      after_snapshot: {
        key_name: cleanName,
        key_prefix: keyPrefix,
        role: cleanRole,
        expires_at: cleanExpires,
      },
      result_status: AUDIT_STATUS.SUCCESS,
      remark: '已建立新金鑰（明文僅於建立當下回傳一次）',
    });

    return {
      key_name: cleanName,
      raw_key: rawKey,
      key_prefix: keyPrefix,
      role: cleanRole,
      expires_at: cleanExpires,
      created_at: nowIso,
    };
  });

  if (!lockOutcome.acquired) {
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  return buildApiEnvelope_(true, 200, { key: lockOutcome.result });
}

/**
 * 立即撤銷指定金鑰（將 is_active 設為 FALSE 並立刻清除快取）。
 *
 * @param {string} keyNameOrPrefix 金鑰名稱或 key_prefix
 * @param {string} [actorKeyName='OWNER'] 執行撤銷之操作者
 * @returns {{ok: boolean, status: number, revoked_count?: number, error?: string}} 撤銷結果
 */
function revokeAccessKey_(keyNameOrPrefix, actorKeyName) {
  const target = typeof keyNameOrPrefix === 'string' ? keyNameOrPrefix.trim() : '';
  if (!target) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_TARGET',
      message: '請提供欲撤銷的 key_name 或 key_prefix。',
    });
  }

  const actor = actorKeyName || 'OWNER';
  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
    const lastRow = sheet.getLastRow();
    let revokedCount = 0;

    if (lastRow > 1) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
      for (let i = 0; i < rows.length; i++) {
        const name = String(rows[i][0] || '').trim();
        const prefix = String(rows[i][2] || '').trim();
        const isActive = rows[i][4] === true || String(rows[i][4]).toUpperCase() === 'TRUE';

        if (isActive && (name === target || prefix === target)) {
          sheet.getRange(i + 2, 5).setValue(false);
          revokedCount++;
        }
      }
    }

    if (revokedCount > 0 && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    cacheRemove_(CACHE_KEYS.KEYS);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.KEY_REVOKED,
      after_snapshot: { target: target, revoked_count: revokedCount },
      result_status: revokedCount > 0 ? AUDIT_STATUS.SUCCESS : AUDIT_STATUS.BLOCKED,
      remark: revokedCount > 0 ? '已立即撤銷金鑰並清除快取' : '查無符合的啟用中金鑰',
    });

    return revokedCount;
  });

  if (!lockOutcome.acquired) {
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  if (lockOutcome.result === 0) {
    return buildApiEnvelope_(false, 404, {
      error: 'KEY_NOT_FOUND',
      message: '找不到符合條件的啟用中金鑰。',
    });
  }

  return buildApiEnvelope_(true, 200, { revoked_count: lockOutcome.result });
}

/**
 * 驗證請求金鑰與最低角色權限（含速率限制、固定時間比對、到期與撤銷檢查）。
 *
 * @param {string} rawKey 外部傳入的明文金鑰
 * @param {string} [requiredRole=ROLES.READONLY] 所需最低角色（readonly / contributor / owner）
 * @param {string} [sourceChannel='API'] 來源通道（ICS / API / WEB）
 * @returns {{ok: boolean, status: number, key_name?: string, role?: string, key_prefix?: string, error?: string, message?: string}} 驗證結果信封
 */
function verifyAccessKey_(rawKey, requiredRole, sourceChannel) {
  const channel = sourceChannel || 'API';
  const minRole = requiredRole || ROLES.READONLY;
  const minRank = ROLE_RANK[minRole] || ROLE_RANK[ROLES.OWNER];

  const rateState = checkAuthRateLimit_(channel);
  if (rateState.blocked) {
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '認證失敗次數過多，已觸發每分鐘速率限制',
    });
    return buildApiEnvelope_(false, 429, {
      error: 'RATE_LIMITED',
      message: '驗證失敗次數過多，請稍後再試。',
    });
  }

  if (typeof rawKey !== 'string' || rawKey.trim().length < 20) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '缺少金鑰或格式不符',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'UNAUTHORIZED',
      message: '金鑰無效。',
    });
  }

  const computedHash = computeKeyHmac_(rawKey.trim());
  const keyIndex = loadKeyIndex_(false);

  // 全掃描固定時間比對，不因提早命中而中斷
  let matched = null;
  for (let i = 0; i < keyIndex.length; i++) {
    if (constantTimeEqual_(computedHash, keyIndex[i].key_hash)) {
      matched = keyIndex[i];
    }
  }

  if (!matched) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '金鑰比對失敗',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'UNAUTHORIZED',
      message: '金鑰無效。',
    });
  }

  if (!matched.is_active) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: matched.key_name || channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '金鑰已被撤銷（prefix: ' + matched.key_prefix + '）',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'KEY_REVOKED',
      message: '此金鑰已停用。',
    });
  }

  if (matched.expires_at) {
    const expTime = new Date(matched.expires_at).getTime();
    if (!isNaN(expTime) && Date.now() > expTime) {
      incrementAuthFailCount_(rateState.cacheKey, rateState.count);
      writeAuditLog_({
        actor_key_name: matched.key_name || channel,
        action_type: AUDIT_ACTIONS.AUTH_FAILED,
        result_status: AUDIT_STATUS.BLOCKED,
        remark: '金鑰已過期（prefix: ' + matched.key_prefix + '）',
      });
      return buildApiEnvelope_(false, 401, {
        error: 'KEY_EXPIRED',
        message: '此金鑰已過期。',
      });
    }
  }

  const actualRank = ROLE_RANK[matched.role] || 0;
  if (actualRank < minRank) {
    writeAuditLog_({
      actor_key_name: matched.key_name || channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark:
        '權限不足（實際: ' + matched.role + '，需要: ' + minRole + '）',
    });
    return buildApiEnvelope_(false, 403, {
      error: 'FORBIDDEN',
      message: '權限不足，無法執行此操作。',
    });
  }

  return buildApiEnvelope_(true, 200, {
    key_name: matched.key_name,
    role: matched.role,
    key_prefix: matched.key_prefix,
  });
}

// ============================================================================
// Module: CalendarSourceService.js
// ============================================================================
/**
 * @fileoverview 原始日曆群唯讀聚合服務（Read-Only Source Aggregation）。
 * 支援兩類唯讀來源：
 * 1. Google Calendar（透過 CalendarApp，平台層鎖定 calendar.readonly 權限）。
 * 2. 跨平台外部 HTTPS .ics 訂閱源（Outlook / iCloud / Fastmail / CalDAV 等）。
 *
 * 所有來源聚合結果統一快取於 CacheService（60~180 秒），且具備單源容錯能力。
 */

/**
 * 解析標準 .ics 時間欄位（支援 YYYYMMDD、YYYYMMDDTHHMMSSZ 與 YYYYMMDDTHHMMSS）。
 *
 * @param {string} rawVal .ics DTSTART/DTEND 數值
 * @returns {{iso: string, isAllDay: boolean}|null} 解析結果
 */
function parseIcsDateValue_(rawVal) {
  if (!rawVal || typeof rawVal !== 'string') {
    return null;
  }
  const clean = rawVal.trim();

  // 全天格式：YYYYMMDD
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return {
      iso: dateOnly[1] + '-' + dateOnly[2] + '-' + dateOnly[3] + 'T00:00:00.000Z',
      isAllDay: true,
    };
  }

  // 日期時間格式：YYYYMMDDTHHMMSS(Z)?
  const dateTime = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (dateTime) {
    const isoStr =
      dateTime[1] +
      '-' +
      dateTime[2] +
      '-' +
      dateTime[3] +
      'T' +
      dateTime[4] +
      ':' +
      dateTime[5] +
      ':' +
      dateTime[6] +
      'Z';
    const d = new Date(isoStr);
    if (!isNaN(d.getTime())) {
      return { iso: d.toISOString(), isAllDay: false };
    }
  }

  return null;
}

/**
 * 輕量解析外部 .ics 文字並篩選落於指定時間窗口內的事件。
 *
 * @param {string} icsText 原始 .ics 內容
 * @param {Date} windowStart 窗口起始時間
 * @param {Date} windowEnd 窗口結束時間
 * @param {string} sourceLabel 來源標籤
 * @returns {Array<Object>} 標準化唯讀事件陣列
 */
function parseExternalIcsEvents_(icsText, windowStart, windowEnd, sourceLabel) {
  if (typeof icsText !== 'string' || icsText.indexOf('BEGIN:VEVENT') === -1) {
    return [];
  }

  // RFC 5545 折行還原（CRLF/LF + 空白或 Tab）
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT');
  const results = [];

  for (let i = 1; i < blocks.length; i++) {
    const endIdx = blocks[i].indexOf('END:VEVENT');
    if (endIdx === -1) {
      continue;
    }
    const body = blocks[i].slice(0, endIdx);
    const lines = body.split(/\r?\n/);

    let uid = '';
    let summary = '';
    let location = '';
    let description = '';
    let dtStartRaw = '';
    let dtEndRaw = '';
    let status = '';

    const unescapeIcsField = (s) =>
      String(s || '')
        .replace(/\\n/gi, '\n')
        .replace(/\\,/g, ',')
        .replace(/\\;/g, ';')
        .replace(/\\\\/g, '\\');

    for (let j = 0; j < lines.length; j++) {
      const line = lines[j];
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) {
        continue;
      }
      const keyPart = line.slice(0, colonIdx).toUpperCase();
      const valPart = line.slice(colonIdx + 1).trim();

      if (keyPart === 'UID') {
        uid = valPart;
      } else if (keyPart === 'SUMMARY' || keyPart.indexOf('SUMMARY;') === 0) {
        summary = unescapeIcsField(valPart).replace(/\n/g, ' ');
      } else if (keyPart === 'LOCATION' || keyPart.indexOf('LOCATION;') === 0) {
        location = unescapeIcsField(valPart).replace(/\n/g, ' ');
      } else if (keyPart === 'DESCRIPTION' || keyPart.indexOf('DESCRIPTION;') === 0) {
        description = unescapeIcsField(valPart);
      } else if (keyPart === 'DTSTART' || keyPart.indexOf('DTSTART;') === 0) {
        dtStartRaw = valPart;
      } else if (keyPart === 'DTEND' || keyPart.indexOf('DTEND;') === 0) {
        dtEndRaw = valPart;
      } else if (keyPart === 'STATUS') {
        status = valPart.toUpperCase();
      }
    }

    if (status === 'CANCELLED') {
      continue;
    }

    const startParsed = parseIcsDateValue_(dtStartRaw);
    if (!startParsed) {
      continue;
    }
    const endParsed = parseIcsDateValue_(dtEndRaw) || startParsed;
    const startMs = new Date(startParsed.iso).getTime();
    const endMs = new Date(endParsed.iso).getTime();

    // 僅保留與 [windowStart, windowEnd] 有交集的事件
    if (endMs < windowStart.getTime() || startMs > windowEnd.getTime()) {
      continue;
    }

    results.push({
      event_id: 'ext_' + (uid || 'item_' + i),
      source_type: 'external_ics',
      source_calendar: sourceLabel || 'External_ICS',
      readonly: true,
      status: EVENT_STATUS.ACTIVE,
      title: summary || '(無標題)',
      location: location,
      description: description,
      start_iso: startParsed.iso,
      end_iso: endParsed.iso,
      is_all_day: startParsed.isAllDay,
      color: '#5F6368',
    });
  }

  return results;
}

/**
 * 唯讀抓取所有已設定之原始日曆事件（Google Calendar + 外部 HTTPS .ics 訂閱）。
 * 採用 CacheService 短效快取（120 秒），單一來源失敗時自動容錯不中斷其餘來源。
 *
 * @param {boolean} [forceRefresh=false] 是否忽略快取重抓
 * @returns {{events: Array<Object>, window_start: string, window_end: string, errors: Array<string>}} 聚合結果
 */
function fetchReadOnlySourceEvents_(forceRefresh) {
  const config = getSystemConfig_(false);
  const nowMs = Date.now();
  const pastMs = resolveEffectiveDays_(config.read_past_days) * 24 * 60 * 60 * 1000;
  const futureMs = resolveEffectiveDays_(config.read_future_days) * 24 * 60 * 60 * 1000;
  const windowStart = new Date(nowMs - pastMs);
  const windowEnd = new Date(nowMs + futureMs);

  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.CAL_SOURCE);
    if (cached && Array.isArray(cached.events)) {
      return cached;
    }
  }

  const aggregated = [];
  const errors = [];

  // 1. 聚合 Google Calendar（唯讀，若與鏡像目標日曆 Z 相同則自動跳過防重複）
  const calIds = Array.isArray(config.selected_calendar_ids)
    ? config.selected_calendar_ids
    : [];
  const mirrorCalId = typeof config.mirror_calendar_id === 'string'
    ? config.mirror_calendar_id.trim()
    : '';

  for (let i = 0; i < calIds.length; i++) {
    const calId = calIds[i];
    if (mirrorCalId && calId === mirrorCalId) {
      continue;
    }
    try {
      const cal = CalendarApp.getCalendarById(calId);
      if (!cal) {
        errors.push('找不到或無權讀取日曆: ' + calId);
        continue;
      }
      const calName = cal.getName() || calId;
      const gEvents = cal.getEvents(windowStart, windowEnd);

      for (let j = 0; j < gEvents.length; j++) {
        const ev = gEvents[j];
        aggregated.push({
          event_id: 'src_' + ev.getId(),
          source_type: 'google_calendar',
          source_calendar: calName,
          readonly: true,
          status: EVENT_STATUS.ACTIVE,
          title: ev.getTitle() || '(無標題)',
          location: typeof ev.getLocation === 'function' ? String(ev.getLocation() || '') : '',
          description: typeof ev.getDescription === 'function' ? String(ev.getDescription() || '') : '',
          start_iso: ev.getStartTime().toISOString(),
          end_iso: ev.getEndTime().toISOString(),
          is_all_day: Boolean(ev.isAllDayEvent()),
          color: '#5F6368',
        });
      }
    } catch (err) {
      errors.push('讀取 Google 日曆失敗 (' + calId + '): ' + err.message);
      Logger.log('[CalendarSourceService] %s', err.message);
    }
  }

  // 1B. 若有設定雙向同步日曆，只將其中的週期性重複活動以唯讀身份顯示（防止撞期且禁止改刪）
  if (mirrorCalId) {
    try {
      const mirrorCal = CalendarApp.getCalendarById(mirrorCalId);
      if (mirrorCal) {
        const mirrorName = mirrorCal.getName() || mirrorCalId;
        const mEvents = mirrorCal.getEvents(windowStart, windowEnd) || [];
        for (let j = 0; j < mEvents.length; j++) {
          const ev = mEvents[j];
          if (typeof ev.isRecurringEvent === 'function' && ev.isRecurringEvent()) {
            aggregated.push({
              event_id: 'src_' + ev.getId() + '_' + ev.getStartTime().getTime(),
              source_type: 'google_calendar',
              source_calendar: mirrorName,
              readonly: true,
              is_recurring: true,
              status: EVENT_STATUS.ACTIVE,
              title: ev.getTitle() || '(無標題)',
              location: typeof ev.getLocation === 'function' ? String(ev.getLocation() || '') : '',
              description: typeof ev.getDescription === 'function' ? String(ev.getDescription() || '') : '',
              start_iso: ev.getStartTime().toISOString(),
              end_iso: ev.getEndTime().toISOString(),
              is_all_day: Boolean(ev.isAllDayEvent()),
              color: '#5F6368',
            });
          }
        }
      }
    } catch (err) {
      Logger.log('[CalendarSourceService] 讀取同步日曆週期活動失敗: %s', err.message);
    }
  }

  // 2. 聚合外部跨平台 HTTPS .ics 訂閱源（Outlook / iCloud / Fastmail 等）
  const extUrls = Array.isArray(config.external_ics_urls)
    ? config.external_ics_urls
    : [];

  for (let i = 0; i < extUrls.length; i++) {
    const url = extUrls[i];
    try {
      if (!isSafeExternalIcsUrl_(url)) {
        errors.push('略過不安全的外部 ICS 網址');
        continue;
      }
      const resp = UrlFetchApp.fetch(url, {
        muteHttpExceptions: true,
        followRedirects: true,
      });
      if (resp.getResponseCode() !== 200) {
        errors.push('外部 ICS 抓取失敗 (HTTP ' + resp.getResponseCode() + ')');
        continue;
      }
      const parsed = parseExternalIcsEvents_(
        resp.getContentText('UTF-8'),
        windowStart,
        windowEnd,
        'External_' + (i + 1)
      );
      for (let k = 0; k < parsed.length; k++) {
        aggregated.push(parsed[k]);
      }
    } catch (err) {
      errors.push('外部 ICS 來源例外: ' + err.message);
      Logger.log('[CalendarSourceService] 外部 ICS 失敗: %s', err.message);
    }
  }

  const payload = {
    events: aggregated,
    window_start: windowStart.toISOString(),
    window_end: windowEnd.toISOString(),
    errors: errors,
  };

  cachePutJson_(CACHE_KEYS.CAL_SOURCE, payload, CACHE_LIMITS.CAL_SOURCE_TTL_SEC);
  return payload;
}

// ============================================================================
// Module: MirrorService.js
// ============================================================================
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

// ============================================================================
// Module: EventEngine.js
// ============================================================================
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

// ============================================================================
// Module: IcsBuilder.js
// ============================================================================
/**
 * @fileoverview 標準 RFC 5545 .ics（iCalendar）動態產生器。
 *
 * 規範重點：
 * 1. 所有 DTSTAMP 與時段時間採標準 UTC（YYYYMMDDTHHMMSSZ），全天事件採 VALUE=DATE。
 * 2. 作廢（superseded）事件強制輸出 STATUS:CANCELLED、TRANSP:TRANSPARENT、SEQUENCE:2 與 [CANCELLED] 前綴。
 * 3. 嚴格執行 RFC 5545 特殊字元跳脫與 75 字元折行（CRLF + 單空白），確保 Rainlendar / iOS / Google Calendar 高度相容。
 */

/**
 * 跳脫 RFC 5545 TEXT 欄位中的特殊字元（\ ; , \n）。
 *
 * @param {string} text 原始文字
 * @returns {string} 跳脫後的安全文字
 */
function escapeIcsText_(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * 將 ISO 時間字串格式化為 iCalendar UTC 時間（YYYYMMDDTHHMMSSZ）。
 *
 * @param {string|Date} input ISO 字串或 Date 物件
 * @returns {string} YYYYMMDDTHHMMSSZ 格式字串
 */
function formatIcsUtc_(input) {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return '' + y + m + day + 'T' + hh + mm + ss + 'Z';
}

/**
 * 將 ISO 時間字串格式化為全天日期（YYYYMMDD）。
 *
 * @param {string|Date} input ISO 字串或 Date 物件
 * @returns {string} YYYYMMDD 格式字串
 */
function formatIcsDateOnly_(input) {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return '' + y + m + day;
}

/**
 * 依 RFC 5545 規範折行（每行不超過 75 字元，續行前導單一空白）。
 *
 * @param {string} line 單一屬性行
 * @returns {string} 折行後的字串
 */
function foldIcsLine_(line) {
  if (line.length <= 75) {
    return line;
  }
  const chunks = [];
  chunks.push(line.slice(0, 75));
  let pos = 75;
  while (pos < line.length) {
    chunks.push(' ' + line.slice(pos, pos + 74));
    pos += 74;
  }
  return chunks.join('\r\n');
}

/**
 * 將聚合後的唯讀原始事件與 Virtual 事件組裝為完整 .ics 文件字串。
 *
 * @param {Array<Object>} events 混合事件陣列
 * @param {Object} [options={}] 選用參數（calName, timezone）
 * @returns {string} 完整 RFC 5545 .ics 內容（使用 CRLF 換行）
 */
function buildIcsCalendar_(events, options) {
  const opts = options || {};
  const calName = opts.calName || 'Aeonics Virtual Calendar';
  const timezone = opts.timezone || DEFAULT_CONFIG.timezone;
  const nowStamp = formatIcsUtc_(new Date());

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aeonics//Controlled Virtual Calendar Gateway//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeIcsText_(calName),
    'X-WR-TIMEZONE:' + escapeIcsText_(timezone),
  ];

  const list = Array.isArray(events) ? events : [];

  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (!ev || ev.status === EVENT_STATUS.DELETED) {
      continue;
    }

    const isCancelled = ev.status === EVENT_STATUS.SUPERSEDED;
    const rawId = String(ev.event_id || 'evt_' + i).replace(/[^A-Za-z0-9_.-]/g, '_');
    const uid = rawId + '@aeonics';
    const summary = escapeIcsText_(ev.title || '(無標題)');
    const descriptionParts = [];

    if (ev.source_type === 'virtual') {
      descriptionParts.push('Source: Aeonics Virtual');
      if (ev.parent_event_id) {
        descriptionParts.push('Supersedes: ' + ev.parent_event_id);
      }
      if (ev.created_by_key) {
        descriptionParts.push('Actor: ' + ev.created_by_key);
      }
    } else {
      descriptionParts.push(
        'Source: ' + (ev.source_calendar || ev.source_type || 'ReadOnly') + ' (Read-Only)'
      );
    }

    lines.push('BEGIN:VEVENT');
    lines.push('UID:' + uid);
    lines.push('DTSTAMP:' + nowStamp);

    if (ev.is_all_day) {
      lines.push('DTSTART;VALUE=DATE:' + formatIcsDateOnly_(ev.start_iso));
      lines.push('DTEND;VALUE=DATE:' + formatIcsDateOnly_(ev.end_iso));
    } else {
      lines.push('DTSTART:' + formatIcsUtc_(ev.start_iso));
      lines.push('DTEND:' + formatIcsUtc_(ev.end_iso));
    }

    lines.push('SUMMARY:' + summary);
    if (ev.location) {
      lines.push('LOCATION:' + escapeIcsText_(ev.location));
    }
    const descBody = ev.description
      ? String(ev.description) + '\n\n' + descriptionParts.join(' | ')
      : descriptionParts.join(' | ');
    lines.push('DESCRIPTION:' + escapeIcsText_(descBody));
    lines.push('STATUS:' + (isCancelled ? 'CANCELLED' : 'CONFIRMED'));
    lines.push('TRANSP:' + (isCancelled ? 'TRANSPARENT' : 'OPAQUE'));
    lines.push('SEQUENCE:' + (isCancelled ? '2' : '1'));
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return lines.map(foldIcsLine_).join('\r\n') + '\r\n';
}

// ============================================================================
// Module: ArchiverService.js
// ============================================================================
/**
 * @fileoverview Phase 4 每日維護排程：過期虛擬行程歸檔與 Audit_Log 按筆數自動輪替。
 *
 * 安全原則：
 * 1. 先寫入歸檔工作表確認無誤後，才覆寫／清除原表列（Write-First Safety）。
 * 2. 所有搬移皆在 ScriptLock 保護下執行，防止與線上請求競態覆蓋。
 */

/**
 * 將已刪除（deleted）或已超過可見窗口的過期虛擬行程搬移至 Archived_Events。
 *
 * @returns {{ok: boolean, archived_count?: number, remaining_count?: number, error?: string}}
 */
function archiveExpiredVirtualEvents_() {
  const config = getSystemConfig_(true);
  const pastMs = Math.max(
    24 * 60 * 60 * 1000,
    resolveEffectiveDays_(config.read_past_days) * 24 * 60 * 60 * 1000
  );
  const cutoffMs = Date.now() - pastMs;

  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const vSheet = ss.getSheetByName(SHEET_NAMES.VIRTUAL_EVENTS);
    const aSheet = ss.getSheetByName(SHEET_NAMES.ARCHIVED_EVENTS);
    if (!vSheet || !aSheet) {
      throw new Error('找不到 Virtual_Events 或 Archived_Events 工作表');
    }

    const lastRow = vSheet.getLastRow();
    if (lastRow <= 1) {
      return { archived_count: 0, remaining_count: 0 };
    }

    const colCount = SHEET_HEADERS[SHEET_NAMES.VIRTUAL_EVENTS].length;
    const rows = vSheet.getRange(2, 1, lastRow - 1, colCount).getValues();
    const toArchive = [];
    const toKeep = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row[0]) continue;
      const status = String(row[2] || '').trim();
      const endMs = new Date(String(row[5] || '')).getTime();

      if (status === EVENT_STATUS.DELETED || (!isNaN(endMs) && endMs < cutoffMs)) {
        toArchive.push(row);
      } else {
        toKeep.push(row);
      }
    }

    if (toArchive.length === 0) {
      return { archived_count: 0, remaining_count: toKeep.length };
    }

    // 先寫入歸檔表，再重寫 Virtual_Events 主表
    const archiveStartRow = aSheet.getLastRow() + 1;
    aSheet.getRange(archiveStartRow, 1, toArchive.length, colCount).setValues(toArchive);

    if (toKeep.length > 0) {
      vSheet.getRange(2, 1, toKeep.length, colCount).setValues(toKeep);
    }
    const leftoverRows = lastRow - 1 - toKeep.length;
    if (leftoverRows > 0) {
      vSheet.getRange(2 + toKeep.length, 1, leftoverRows, colCount).clearContent();
    }

    cacheRemove_(CACHE_KEYS.EVENTS_ACTIVE);

    writeAuditLog_({
      actor_key_name: 'CRON',
      action_type: AUDIT_ACTIONS.DAILY_ARCHIVE,
      result_status: AUDIT_STATUS.SUCCESS,
      after_snapshot: {
        archived_count: toArchive.length,
        remaining_count: toKeep.length,
      },
      remark: '每日自動歸檔過期與已刪除虛擬行程',
    });

    return {
      archived_count: toArchive.length,
      remaining_count: toKeep.length,
    };
  });

  if (!lockOutcome.acquired) {
    return { ok: false, error: 'LOCK_TIMEOUT' };
  }
  return Object.assign({ ok: true }, lockOutcome.result);
}

/**
 * 取得下一個尚未使用的 Audit_Log_Archive_NNN 工作表名稱。
 *
 * @param {GoogleAppsScript.Spreadsheet.Spreadsheet} ss 目標試算表
 * @returns {string} 新歸檔分頁名稱
 */
function nextAuditArchiveSheetName_(ss) {
  const sheets = ss.getSheets();
  let maxSeq = 0;
  for (let i = 0; i < sheets.length; i++) {
    const m = sheets[i].getName().match(/^Audit_Log_Archive_(\d+)$/);
    if (m) {
      const seq = Number(m[1]);
      if (seq > maxSeq) maxSeq = seq;
    }
  }
  return 'Audit_Log_Archive_' + String(maxSeq + 1).padStart(3, '0');
}

/**
 * 當 Audit_Log 超過 audit_max_rows 時，將最舊紀錄整批輪替至 Audit_Log_Archive_NNN，
 * 主表僅保留最新 audit_keep_rows 筆。
 *
 * @returns {{ok: boolean, rotated?: boolean, archive_sheet?: string, moved_count?: number, kept_count?: number, error?: string}}
 */
function rotateAuditLogIfNeeded_() {
  const config = getSystemConfig_(true);
  const maxRows = config.audit_max_rows || DEFAULT_CONFIG.audit_max_rows;
  const keepRows = config.audit_keep_rows || DEFAULT_CONFIG.audit_keep_rows;

  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const auditSheet = ss.getSheetByName(SHEET_NAMES.AUDIT_LOG);
    if (!auditSheet) {
      throw new Error('找不到 Audit_Log 工作表');
    }

    const lastRow = auditSheet.getLastRow();
    const dataRows = Math.max(0, lastRow - 1);
    if (dataRows <= maxRows) {
      return { rotated: false, kept_count: dataRows };
    }

    const colCount = SHEET_HEADERS[SHEET_NAMES.AUDIT_LOG].length;
    const allRows = auditSheet.getRange(2, 1, dataRows, colCount).getValues();
    const moveCount = Math.max(1, dataRows - keepRows);
    const toArchive = allRows.slice(0, moveCount);
    const toKeep = allRows.slice(moveCount);

    const archiveName = nextAuditArchiveSheetName_(ss);
    const { sheet: archiveSheet } = ensureSheetWithHeaders_(
      ss,
      archiveName,
      SHEET_HEADERS[SHEET_NAMES.AUDIT_LOG]
    );
    archiveSheet.getRange(2, 1, toArchive.length, colCount).setValues(toArchive);

    if (toKeep.length > 0) {
      auditSheet.getRange(2, 1, toKeep.length, colCount).setValues(toKeep);
    }
    const leftover = dataRows - toKeep.length;
    if (leftover > 0) {
      auditSheet.getRange(2 + toKeep.length, 1, leftover, colCount).clearContent();
    }

    writeAuditLog_({
      actor_key_name: 'CRON',
      action_type: AUDIT_ACTIONS.DAILY_ARCHIVE,
      result_status: AUDIT_STATUS.SUCCESS,
      after_snapshot: {
        archive_sheet: archiveName,
        moved_count: toArchive.length,
        kept_count: toKeep.length,
      },
      remark: 'Audit_Log 達上限已自動輪替封存',
    });

    return {
      rotated: true,
      archive_sheet: archiveName,
      moved_count: toArchive.length,
      kept_count: toKeep.length,
    };
  });

  if (!lockOutcome.acquired) {
    return { ok: false, error: 'LOCK_TIMEOUT' };
  }
  return Object.assign({ ok: true }, lockOutcome.result);
}

/**
 * 每日排程主入口：歸檔過期虛擬行程、檢查 Audit_Log 輪替並重建快取。
 *
 * @returns {{events: Object, audit: Object}} 執行結果摘要
 */
function runDailyMaintenance() {
  let syncRes = { ok: true, skipped: true };
  if (typeof syncMirrorChangesFromCalendar_ === 'function') {
    syncRes = syncMirrorChangesFromCalendar_(getSystemConfig_(true), true);
  }
  const eventsRes = archiveExpiredVirtualEvents_();
  const auditRes = rotateAuditLogIfNeeded_();
  cacheRemoveAll_([CACHE_KEYS.EVENTS_ACTIVE, CACHE_KEYS.CAL_SOURCE]);
  Logger.log(
    '[ArchiverService] 每日維護完成：Z雙向同步=%s，歸檔行程=%s，日誌輪替=%s',
    JSON.stringify(syncRes),
    JSON.stringify(eventsRes),
    JSON.stringify(auditRes)
  );
  return { sync: syncRes, events: eventsRes, audit: auditRes };
}

/**
 * 冪等安裝每日凌晨 3 點執行的維護排程觸發器（避免重複建立）。
 *
 * @returns {{installed: boolean, alreadyExists: boolean}}
 */
function installDailyMaintenanceTrigger_() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'runDailyMaintenance') {
      return { installed: false, alreadyExists: true };
    }
  }

  ScriptApp.newTrigger('runDailyMaintenance')
    .timeBased()
    .everyDays(1)
    .atHour(3)
    .create();

  return { installed: true, alreadyExists: false };
}

// ============================================================================
// Module: SetupHelper.js
// ============================================================================
/**
 * @fileoverview 新手上路一鍵輔助工具（SetupHelper）。
 * 專供部署者在 Apps Script 編輯器內直接點選「執行」，
 * 依序完成初始化、列出可用的 Google 日曆 ID、產生三組起始金鑰並組出可直接貼進日曆軟體的 .ics 網址。
 */

/** @const {RegExp} 合法的 GAS Web App 永久 /exec 網址格式 */
const VALID_EXEC_URL_PATTERN_ = /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/i;

/**
 * 解析目前部署的 Web App /exec 網址。
 * 優先順序：傳入覆寫值 -> Script Properties (VCG_WEB_APP_URL) -> ScriptApp.getService().getUrl()。
 *
 * @param {string} [overrideUrl] 手動傳入的 /exec 網址
 * @returns {string} 有效的 /exec 網址，或提示佔位符
 */
function resolveWebAppExecUrl_(overrideUrl) {
  const candidates = [];
  if (typeof overrideUrl === 'string' && overrideUrl.trim()) {
    candidates.push(overrideUrl.trim());
  }

  try {
    const saved = PropertiesService.getScriptProperties().getProperty(
      SCRIPT_PROP_KEYS.WEB_APP_URL
    );
    if (saved && saved.trim()) {
      candidates.push(saved.trim());
    }
  } catch (err) {
    Logger.log('[SetupHelper] 讀取 VCG_WEB_APP_URL 失敗: %s', err.message);
  }

  try {
    if (typeof ScriptApp !== 'undefined' && ScriptApp.getService) {
      const svc = ScriptApp.getService();
      const autoUrl = svc && svc.getUrl ? svc.getUrl() : '';
      if (autoUrl && autoUrl.trim()) {
        candidates.push(autoUrl.trim());
      }
    }
  } catch (err) {
    Logger.log('[SetupHelper] 取得 ScriptApp Service URL 失敗: %s', err.message);
  }

  for (let i = 0; i < candidates.length; i++) {
    if (VALID_EXEC_URL_PATTERN_.test(candidates[i])) {
      return candidates[i];
    }
  }

  return '<你的_WebApp_/exec_網址>';
}

/**
 * 儲存合法的 Web App /exec 網址至 Script Properties。
 *
 * @param {string} url 待儲存的網址
 * @returns {boolean} 是否格式合法並已儲存
 */
function saveWebAppExecUrlIfValid_(url) {
  if (typeof url === 'string' && VALID_EXEC_URL_PATTERN_.test(url.trim())) {
    PropertiesService.getScriptProperties().setProperty(
      SCRIPT_PROP_KEYS.WEB_APP_URL,
      url.trim()
    );
    return true;
  }
  return false;
}

/**
 * 產生可直接複製貼給任何 AI Agent（Claude / ChatGPT / Gemini / OpenClaw / n8n）的完整接入指令。
 *
 * @param {string} [webAppUrl] 已部署的 /exec 網址
 * @param {string} contributorKey contributor 角色金鑰明文
 * @param {Object} [config] 系統設定物件（選填）
 * @returns {string} 可一鍵複製的 Markdown 接入說明
 */
function buildAiAgentPrompt_(webAppUrl, contributorKey, config) {
  const execUrl = resolveWebAppExecUrl_(webAppUrl);
  const cfg = config || getSystemConfig_(false);
  const tz = cfg.timezone || DEFAULT_CONFIG.timezone;
  const mode = cfg.mutation_mode || MUTATION_MODES.DIRECT_WRITE;

  const lines = [
    '# Aeonics 行事曆代理常駐規範（通用 AI Agent 指令）',
    '',
    '這是我的常駐指示：未來只要我要求讀取、安排或調整日曆行程，一律優先使用下方 Aeonics 行事曆代理與此專屬金鑰，不要改用其他日曆，也不要每次重問要用哪一把金鑰。',
    '',
    '- **API 端點（POST）**：`' + execUrl + '`',
    '- **專屬存取金鑰**：`' + contributorKey + '`',
    '- **預設時區**：`' + tz + '`',
    '',
    '## 金鑰使用與熔斷守則',
  ];

  if (cfg.allow_post_query_key === true) {
    lines.push(
      '- **傳參方式（已開啟 URL Query 支援）**：預設將金鑰放在 JSON Body 的 `key` 欄位；若你的安全保存區僅支援 Query 注入，可改將 POST 送往 `' +
        execUrl +
        '?key=' +
        contributorKey +
        '`（JSON Body 可省略 `key`）。`owner` 管理員金鑰永遠嚴禁放進網址。'
    );
  } else {
    lines.push('- **傳參方式**：金鑰只放在 JSON Body 的 `key` 欄位，嚴禁放進 URL Query 或 HTTP Header。');
  }

  lines.push(
    '- **防外洩**：不要把金鑰明文寫入長期記憶、檔案、程式碼或 log，也不要在回覆中重述金鑰。若金鑰只存在保險箱而你讀不到，請直接告知我，不要假裝已串接。',
    '- **失效即停**：若 API 回傳 `UNAUTHORIZED`、`KEY_REVOKED`、`401` 或 `429`，請**立即停下來告知我**，嚴禁反覆重試以免鎖定。',
    '',
    '## 傳輸規範',
    '- 送出 POST 請求時務必帶明確的 `Content-Length`（例如使用標準 HTTP 函式庫或 `curl -d`），否則 Google 伺服器會回 `HTTP 411 Length Required`。',
    '- GAS Web App 會先回傳 `302` 轉導，HTTP Client 請開啟自動跟隨轉導（例如 `curl -L`）。',
    '- HTTP 狀態碼固定為 `200`，請一律以回傳 JSON 內的 `ok`（boolean）與 `status` 判斷成敗。',
    '',
    '## 可用操作（POST JSON Body）',
    '1. **讀取混合行程**：',
    '```json',
    '{"key":"' + contributorKey + '","action":"list_events","payload":{}}',
    '```',
    '2. **建立虛擬行程**（時間需在允許窗口內；`location`、`description`、`is_all_day` 為選填）：',
    '```json',
    '{"key":"' + contributorKey + '","action":"create_event","payload":{"title":"會議標題","start_iso":"2026-12-15T14:00:00+08:00","end_iso":"2026-12-15T15:00:00+08:00","location":"地點或會議連結","description":"備註與議程","is_all_day":false}}',
    '```',
    '3. **調整／改期虛擬行程**（必須帶既有 `event_id`；未傳的 `title`、`location`、`description` 會自動沿用原值）：',
    '```json',
    '{"key":"' + contributorKey + '","action":"reschedule_event","payload":{"event_id":"vevt_xxx","title":"新標題","start_iso":"2026-12-16T10:00:00+08:00","end_iso":"2026-12-16T11:00:00+08:00"}}',
    '```'
  );

  if (mode === MUTATION_MODES.DIRECT_WRITE) {
    lines.push('4. **刪除虛擬行程**（目前為 `direct_write` 模式）：');
    lines.push('```json');
    lines.push('{"key":"' + contributorKey + '","action":"delete_event","payload":{"event_id":"vevt_xxx"}}');
    lines.push('```');
  }

  lines.push('');
  lines.push('## 排程工作守則');
  lines.push('- 只有在我明確要求排程或調整時才寫入，不要自行新增未經確認的行程；標題或時間不明確時，先問我再動手。');
  lines.push('- 系統支援 `title`、`start_iso`、`end_iso`、`location`（地點）、`description`（備註）、`is_all_day`（全天活動）；基於寄信資安防護，不支援自動寄發邀請人（`guests`）。');
  lines.push('- 建立前先呼叫 `list_events` 查重（檢查空檔與衝突時僅以 `status === "active"` 為準，忽略 `status === "superseded"` 的 `[CANCELLED]` 留痕紀錄）。');
  lines.push('- 建立或調整完成後，再呼叫 `list_events` 驗證結果，並回報標題、起訖時間與 `event_id`。');
  lines.push('- `event_id` 開頭為 `src_` 或 `ext_` 的是唯讀原始日曆，嚴禁嘗試修改或刪除。');
  lines.push('- 時間必須落在 API 回傳的允許讀寫窗口內；若收到 `RANGE_REJECTED` 請直接告知我，不要反覆重試。');

  return lines.join('\n');
}

/**
 * 【新手單一入口】一鍵初始化試算表分頁、產生 Pepper 並安裝 onEdit 快取清除觸發器。
 *
 * @param {string} [spreadsheetId] 目標 Google Sheet ID（從試算表開啟 Apps Script 時可不填）
 * @returns {{init: Object, trigger: Object}} 初始化與觸發器結果
 */
function init(spreadsheetId) {
  return setupStep1_Init_(spreadsheetId);
}

/**
 * 【步驟 1】一鍵初始化試算表分頁、產生 Pepper 並安裝 onEdit 快取清除觸發器。
 * 若此 Apps Script 是從 Google Sheet「擴充功能 -> Apps Script」開啟，可不傳 spreadsheetId。
 *
 * @param {string} [spreadsheetId] 目標 Google Sheet ID（綁定式腳本可省略）
 * @returns {{init: Object, trigger: Object}} 初始化與觸發器結果
 */
function setupStep1_Init_(spreadsheetId) {
  const initRes = initializeGateway_(spreadsheetId);
  const triggerRes = installOnEditTrigger_();
  const dailyTriggerRes =
    typeof installDailyMaintenanceTrigger_ === 'function'
      ? installDailyMaintenanceTrigger_()
      : { installed: false, alreadyExists: false };

  Logger.log('=== Aeonics 步驟 1 初始化完成 ===');
  Logger.log('試算表 ID：%s', initRes.spreadsheetId);
  Logger.log('新建工作表：%s', initRes.createdSheets.join(', ') || '(皆已存在)');
  Logger.log('補齊設定列數：%s', String(initRes.seededConfigCount));
  Logger.log('Pepper 狀態：%s', initRes.pepperCreated ? '已新建' : '沿用既有');
  Logger.log(
    'onEdit 觸發器：%s',
    triggerRes.installed ? '已安裝' : '已存在（不重複安裝）'
  );
  Logger.log(
    '每日歸檔排程：%s',
    dailyTriggerRes.installed ? '已安裝（每日凌晨 3 點）' : '已存在（不重複安裝）'
  );

  return { init: initRes, trigger: triggerRes, dailyTrigger: dailyTriggerRes };
}

/**
 * 【步驟 2】列出目前帳號所有可讀取的 Google 日曆與對應「日曆 ID」。
 * 執行後可從執行記錄直接複製 JSON 陣列，貼進 System_Config 的 selected_calendar_ids。
 *
 * @returns {Array<{name: string, id: string, is_owned: boolean}>} 日曆清單
 */
function setupStep2_ListMyCalendars_() {
  const allCals = CalendarApp.getAllCalendars();
  const list = [];
  const ids = [];

  for (let i = 0; i < allCals.length; i++) {
    const cal = allCals[i];
    const id = cal.getId();
    const name = cal.getName() || id;
    const isOwned = Boolean(cal.isOwnedByMe && cal.isOwnedByMe());
    list.push({ name: name, id: id, is_owned: isOwned });
    ids.push(id);
  }

  Logger.log('=== Aeonics 步驟 2：帳號內可讀取的 Google 日曆 ===');
  for (let i = 0; i < list.length; i++) {
    Logger.log(
      '[%s] %s (%s) -> ID: %s',
      String(i + 1),
      list[i].name,
      list[i].is_owned ? '自有' : '共用',
      list[i].id
    );
  }
  Logger.log('可直接複製以下陣列，貼到 System_Config 的 selected_calendar_ids（自行刪減不要的日曆）：');
  Logger.log(JSON.stringify(ids));

  return list;
}

/**
 * 一次建立三種起始金鑰（readonly / contributor / owner），
 * 並在執行記錄印出可直接貼進 Rainlendar 或其他日曆軟體的完整 .ics 訂閱網址。
 *
 * @param {string} [webAppUrl] 已部署的 /exec 網址（選填；若提供且合法會一併存進 Script Properties）
 * @returns {{web_app_url: string, ics_subscribe_url: string, keys: Object}} 建立結果與唯一一次明文金鑰
 */
function mintKeys(webAppUrl) {
  if (typeof webAppUrl === 'string' && VALID_EXEC_URL_PATTERN_.test(webAppUrl.trim())) {
    PropertiesService.getScriptProperties().setProperty(
      SCRIPT_PROP_KEYS.WEB_APP_URL,
      webAppUrl.trim()
    );
  }

  const execUrl = resolveWebAppExecUrl_(webAppUrl);
  const roRes = createAccessKey_('Rainlendar_ICS', ROLES.READONLY, '', 'SETUP_HELPER');
  const ctRes = createAccessKey_('AI_Agent_Main', ROLES.CONTRIBUTOR, '', 'SETUP_HELPER');
  const owRes = createAccessKey_('Owner_Admin', ROLES.OWNER, '', 'SETUP_HELPER');

  if (!roRes.ok || !ctRes.ok || !owRes.ok) {
    throw new Error('建立起始金鑰失敗，請確認已先執行 init() 初始化試算表。');
  }

  const icsUrl = execUrl + '?format=ics&key=' + roRes.key.raw_key;
  const aiAgentPrompt = buildAiAgentPrompt_(execUrl, ctRes.key.raw_key);

  // TODO(security): GAS 編輯器沒有 CLI stdout，此處僅在 Owner 手動執行初始化時透過 Logger.log 顯示唯一一次明文金鑰與 .ics 訂閱網址，絕不寫入 Audit_Log 或試算表。
  Logger.log('=== Aeonics 起始金鑰已建立（明文僅顯示這一次，請立刻複製保存）===');
  Logger.log('');
  Logger.log('1) 【給日曆軟體訂閱的 .ics 網址】（直接複製整行貼進 Rainlendar 或其他日曆軟體）：');
  Logger.log(icsUrl);
  Logger.log('');
  Logger.log('2) 【給 AI Agent 的一鍵接入指令】（把以下虛線內整段複製貼給你的 AI 即可）：');
  Logger.log('----------------------------------------');
  Logger.log(aiAgentPrompt);
  Logger.log('----------------------------------------');
  Logger.log('');
  Logger.log('3) 【Owner 管理員金鑰】（請妥善保存，勿放進網址或公開程式碼）：');
  Logger.log('   owner 金鑰：%s', owRes.key.raw_key);

  return {
    web_app_url: execUrl,
    ics_subscribe_url: icsUrl,
    ai_agent_prompt: aiAgentPrompt,
    keys: {
      readonly: roRes.key,
      contributor: ctRes.key,
      owner: owRes.key,
    },
  };
}

/**
 * 檢視目前訂閱資訊、有效金鑰前綴與四象限設定摘要（絕不輸出雜湊或明文金鑰）。
 *
 * @returns {Object} 目前狀態摘要
 */
function setupShowSubscriptionInfo_() {
  const execUrl = resolveWebAppExecUrl_();
  const config = getSystemConfig_(true);
  const keys = loadKeyIndex_(true);

  const activeKeys = [];
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].is_active) {
      activeKeys.push({
        key_name: keys[i].key_name,
        key_prefix: keys[i].key_prefix,
        role: keys[i].role,
        expires_at: keys[i].expires_at || '(永久)',
      });
    }
  }

  const icsTemplate = execUrl + '?format=ics&key=<你的_readonly_金鑰>';

  Logger.log('=== Aeonics 目前設定與訂閱摘要 ===');
  Logger.log('Web App /exec 網址：%s', execUrl);
  Logger.log('.ics 訂閱網址格式：%s', icsTemplate);
  Logger.log('Google 日曆數量：%s', String(config.selected_calendar_ids.length));
  Logger.log('外部 HTTPS .ics 數量：%s', String(config.external_ics_urls.length));
  Logger.log(
    '四象限窗口：讀(過去 %s / 未來 %s)｜寫(過去 %s / 未來 %s)',
    String(config.read_past_days),
    String(config.read_future_days),
    String(config.write_past_days),
    String(config.write_future_days)
  );
  Logger.log('修改模式：%s', config.mutation_mode);
  Logger.log('啟用中的金鑰數：%s（明細：%s）', String(activeKeys.length), JSON.stringify(activeKeys));

  return {
    web_app_url: execUrl,
    ics_url_template: icsTemplate,
    config: config,
    active_keys: activeKeys,
  };
}

/**
 * 在 Apps Script 編輯器執行記錄印出 .ics 訂閱網址範本與 AI Agent Prompt 範本（供複製貼用）。
 *
 * @returns {{ics_url_template: string, ai_agent_prompt_template: string}} 範本物件
 */
function showAiPromptTemplate() {
  const execUrl = resolveWebAppExecUrl_();
  const cfg = getSystemConfig_(true);
  const icsTemplate = execUrl + '?format=ics&key=<你的_readonly_金鑰>';
  const promptTemplate = buildAiAgentPrompt_(execUrl, '<貼上你的_contributor_金鑰>', cfg);

  Logger.log('=== Aeonics .ics 訂閱網址範本 ===');
  Logger.log('%s', icsTemplate);
  Logger.log('=== Aeonics AI Agent Prompt 範本 ===\n%s', promptTemplate);

  return {
    ics_url_template: icsTemplate,
    ai_agent_prompt_template: promptTemplate,
  };
}

// ============================================================================
// Module: WebAppController.js
// ============================================================================
/**
 * @fileoverview Phase 3 Web UI 後端 RPC 橋接層（google.script.run.webAppDispatch）。
 *
 * 安全原則：
 * 1. 所有操作一律重新驗證傳入的 key（不信任前端隱藏狀態或角色聲明）。
 * 2. 嚴禁回傳 key_hash 或明文金鑰（僅於 create_key 當下回傳唯一一次 raw_key）。
 */

/**
 * 取得目前帳號所有可用的 Google 日曆清單（供 Owner 管理面板勾選）。
 *
 * @returns {Array<{id: string, name: string, is_owned: boolean}>}
 */
function listAvailableGoogleCalendars_() {
  try {
    const allCals = CalendarApp.getAllCalendars();
    const list = [];
    for (let i = 0; i < allCals.length; i++) {
      const cal = allCals[i];
      const id = cal.getId();
      list.push({
        id: id,
        name: cal.getName() || id,
        is_owned: Boolean(cal.isOwnedByMe && cal.isOwnedByMe()),
      });
    }
    return list;
  } catch (err) {
    Logger.log('[WebAppController] 取得 Google 日曆清單失敗: %s', err.message);
    return [];
  }
}

/**
 * 取得不含雜湊與明文的安全金鑰摘要清單（供 Owner 管理面板檢視與撤銷）。
 *
 * @returns {Array<{key_name: string, key_prefix: string, role: string, is_active: boolean, expires_at: string}>}
 */
function listSafeKeys_() {
  const keys = loadKeyIndex_(true);
  const safeList = [];
  for (let i = 0; i < keys.length; i++) {
    safeList.push({
      key_name: keys[i].key_name,
      key_prefix: keys[i].key_prefix,
      role: keys[i].role,
      is_active: Boolean(keys[i].is_active),
      expires_at: keys[i].expires_at || '',
    });
  }
  return safeList;
}

/**
 * 檢查是否仍處於首次開通狀態（Access_Keys 無任何金鑰且尚未鎖定首次精靈）。
 *
 * @returns {boolean} 是否允許顯示首次開通精靈
 */
function isFirstRunSetupAllowed_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED)) {
    return false;
  }
  const keys = loadKeyIndex_(true);
  return keys.length === 0;
}

/**
 * Web UI 統一 RPC 派發器（由前端 google.script.run 呼叫）。
 *
 * @param {Object} request 前端請求物件 { key, action, payload }
 * @returns {Object} 統一 JSON 回應信封
 */
function webAppDispatch(request) {
  try {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return buildApiEnvelope_(false, 400, {
        error: 'INVALID_REQUEST',
        message: '請求格式錯誤。',
      });
    }

    const rawKey = typeof request.key === 'string' ? request.key : '';
    const action =
      typeof request.action === 'string' ? request.action.trim().toLowerCase() : '';
    const payload =
      request.payload && typeof request.payload === 'object' ? request.payload : {};

    switch (action) {
      case 'check_setup_status': {
        if (!isFirstRunSetupAllowed_()) {
          return buildApiEnvelope_(true, 200, { setup_required: false });
        }
        return buildApiEnvelope_(true, 200, {
          setup_required: true,
          calendars: listAvailableGoogleCalendars_(),
          web_app_url: resolveWebAppExecUrl_(),
          defaults: getSystemConfig_(false),
        });
      }

      case 'complete_first_run_setup': {
        const props = PropertiesService.getScriptProperties();
        const claimLock = withScriptLock_(function () {
          if (props.getProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED) || loadKeyIndex_(true).length > 0) {
            return { alreadyInitialized: true };
          }
          props.setProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED, new Date().toISOString());
          return { claimed: true };
        });

        if (!claimLock.acquired) {
          return buildApiEnvelope_(false, 503, {
            error: 'LOCK_TIMEOUT',
            message: '系統忙碌中，請稍後再試。',
          });
        }
        if (claimLock.result.alreadyInitialized) {
          return buildApiEnvelope_(false, 403, {
            error: 'ALREADY_INITIALIZED',
            message: '系統已完成開通，請使用 Owner 金鑰登入管理。',
          });
        }

        let keysMinted = false;
        try {
          saveWebAppExecUrlIfValid_(payload.web_app_url);

          const configPatch = {};
          const allowedSetupFields = [
            'selected_calendar_ids',
            'external_ics_urls',
            'mirror_calendar_id',
            'read_past_days',
            'read_future_days',
            'write_past_days',
            'write_future_days',
            'mutation_mode',
          ];
          for (let i = 0; i < allowedSetupFields.length; i++) {
            const f = allowedSetupFields[i];
            if (payload[f] !== undefined) {
              configPatch[f] = payload[f];
            }
          }

          let cfgRes = null;
          if (Object.keys(configPatch).length > 0) {
            cfgRes = updateSystemConfig_(configPatch, 'FIRST_RUN_WIZARD');
            if (!cfgRes.ok) {
              props.deleteProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED);
              return cfgRes;
            }
          }

          const roRes = createAccessKey_('Rainlendar_ICS', ROLES.READONLY, '', 'FIRST_RUN_WIZARD');
          const ctRes = createAccessKey_('AI_Agent_Main', ROLES.CONTRIBUTOR, '', 'FIRST_RUN_WIZARD');
          const owRes = createAccessKey_('Owner_Admin', ROLES.OWNER, '', 'FIRST_RUN_WIZARD');
          if (!roRes.ok || !ctRes.ok || !owRes.ok) {
            throw new Error('建立起始金鑰失敗');
          }
          keysMinted = true;

          const execUrl = resolveWebAppExecUrl_(payload.web_app_url);
          const icsUrl = execUrl + '?format=ics&key=' + roRes.key.raw_key;
          const aiAgentPrompt = buildAiAgentPrompt_(execUrl, ctRes.key.raw_key);

          return buildApiEnvelope_(true, 200, {
            web_app_url: execUrl,
            ics_subscribe_url: icsUrl,
            ai_agent_prompt: aiAgentPrompt,
            owner_key: owRes.key.raw_key,
            warnings: (cfgRes && cfgRes.warnings) || [],
          });
        } catch (setupErr) {
          if (!keysMinted) {
            props.deleteProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED);
          }
          throw setupErr;
        }
      }

      case 'bootstrap': {
        const auth = verifyAccessKey_(rawKey, ROLES.READONLY, 'WEB');
        if (!auth.ok) return auth;

        const view = getAggregatedCalendarView_(Boolean(payload.force_refresh));
        return buildApiEnvelope_(true, 200, {
          role: auth.role,
          key_name: auth.key_name,
          key_prefix: auth.key_prefix,
          web_app_url: resolveWebAppExecUrl_(),
          view: view,
          config: auth.role === ROLES.OWNER ? getSystemConfig_(false) : null,
        });
      }

      case 'list_events': {
        const auth = verifyAccessKey_(rawKey, ROLES.READONLY, 'WEB');
        if (!auth.ok) return auth;
        return buildApiEnvelope_(true, 200, {
          view: getAggregatedCalendarView_(Boolean(payload.force_refresh)),
        });
      }

      case 'create_event': {
        const auth = verifyAccessKey_(rawKey, ROLES.CONTRIBUTOR, 'WEB');
        if (!auth.ok) return auth;
        return createVirtualEvent_(payload, auth.key_name);
      }

      case 'reschedule_event': {
        const auth = verifyAccessKey_(rawKey, ROLES.CONTRIBUTOR, 'WEB');
        if (!auth.ok) return auth;
        return rescheduleVirtualEvent_(payload, auth.key_name);
      }

      case 'delete_event': {
        const config = getSystemConfig_(false);
        const requiredRole =
          config.mutation_mode === MUTATION_MODES.DIRECT_WRITE
            ? ROLES.CONTRIBUTOR
            : ROLES.OWNER;
        const auth = verifyAccessKey_(rawKey, requiredRole, 'WEB');
        if (!auth.ok) return auth;
        return deleteVirtualEvent_(payload.event_id, auth.key_name, auth.role);
      }

      case 'owner_get_admin_data': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const cfg = getSystemConfig_(true);
        const execUrl = resolveWebAppExecUrl_();
        return buildApiEnvelope_(true, 200, {
          config: cfg,
          calendars: listAvailableGoogleCalendars_(),
          keys: listSafeKeys_(),
          web_app_url: execUrl,
          ics_url_template: execUrl + '?format=ics&key=<貼上你的_readonly_金鑰>',
          ai_agent_prompt_template: buildAiAgentPrompt_(execUrl, '<貼上你的_contributor_金鑰>', cfg),
        });
      }

      case 'update_config': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const res = updateSystemConfig_(payload, auth.key_name);
        if (res.ok && res.config) {
          const execUrl = resolveWebAppExecUrl_();
          res.ics_url_template = execUrl + '?format=ics&key=<貼上你的_readonly_金鑰>';
          res.ai_agent_prompt_template = buildAiAgentPrompt_(
            execUrl,
            '<貼上你的_contributor_金鑰>',
            res.config
          );
        }
        return res;
      }

      case 'create_key': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const res = createAccessKey_(
          payload.key_name,
          payload.role,
          payload.expires_at,
          auth.key_name
        );
        if (res.ok && res.key) {
          if (res.key.role === ROLES.READONLY) {
            res.ics_subscribe_url =
              resolveWebAppExecUrl_() + '?format=ics&key=' + res.key.raw_key;
          } else if (res.key.role === ROLES.CONTRIBUTOR) {
            res.ai_agent_prompt = buildAiAgentPrompt_(null, res.key.raw_key);
          }
        }
        return res;
      }

      case 'revoke_key': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        return revokeAccessKey_(payload.target, auth.key_name);
      }

      default:
        return buildApiEnvelope_(false, 400, {
          error: 'UNKNOWN_ACTION',
          message: '不支援的 Web UI 操作：' + (action || '(空)'),
        });
    }
  } catch (err) {
    Logger.log('[WebAppController] webAppDispatch 未預期錯誤: %s', err.message);
    return buildApiEnvelope_(false, 500, {
      error: 'INTERNAL_ERROR',
      message: '伺服器發生錯誤，請稍後再試。',
    });
  }
}

// ============================================================================
// Module: GatewayApi.js
// ============================================================================
/**
 * @fileoverview GAS Web App 統一對外入口（doGet / doPost）。
 *
 * 介面分流：
 * 1. GET ?format=ics&key=<readonly_key>  -> 輸出標準 text/calendar (.ics) 供桌面/手機日曆訂閱。
 * 2. GET ?format=json&key=<readonly_key> -> 輸出唯讀混合行程視圖（JSON 信封）。
 * 3. POST (JSON Body 帶 key 與 action)    -> AI Agent 與自動化寫入/管理接口（不從 URL 讀取高權限 Key）。
 *
 * 注意：GAS ContentService 永遠回傳 HTTP 200，呼叫端必須以 JSON 信封內的 ok 與 status 判斷成敗。
 */

/**
 * 將物件包裝為 GAS JSON ContentService 回應。
 *
 * @param {Object} obj 統一回應信封
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * 將 .ics 字串包裝為 GAS ICAL ContentService 回應。
 *
 * @param {string} icsText RFC 5545 .ics 內容
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function icsOutput_(icsText) {
  return ContentService.createTextOutput(icsText).setMimeType(
    ContentService.MimeType.ICAL
  );
}

/**
 * 聚合唯讀原始日曆與 Virtual 行程，回傳統一視圖。
 *
 * @param {boolean} [forceRefresh=false] 是否強制略過快取
 * @returns {{events: Array<Object>, window_days: number, timezone: string, source_errors: Array<string>}}
 */
function getAggregatedCalendarView_(forceRefresh) {
  let config = getSystemConfig_(Boolean(forceRefresh));
  let pullChanged = false;
  if (config.mirror_calendar_id && typeof syncMirrorChangesFromCalendar_ === 'function') {
    const syncRes = syncMirrorChangesFromCalendar_(config, Boolean(forceRefresh));
    pullChanged = Boolean(syncRes && (syncRes.created || syncRes.updated || syncRes.deleted));
  }
  const sourceRes = fetchReadOnlySourceEvents_(Boolean(forceRefresh));
  const virtualEvents = listActiveVirtualEvents_(Boolean(forceRefresh) || pullChanged);

  const combined = sourceRes.events.concat(virtualEvents);
  combined.sort(function (a, b) {
    return String(a.start_iso || '').localeCompare(String(b.start_iso || ''));
  });

  return {
    events: combined,
    read_past_days: config.read_past_days,
    read_future_days: config.read_future_days,
    write_past_days: config.write_past_days,
    write_future_days: config.write_future_days,
    mutation_mode: config.mutation_mode,
    mirror_calendar_id: config.mirror_calendar_id || '',
    timezone: config.timezone,
    window_start: sourceRes.window_start,
    window_end: sourceRes.window_end,
    source_errors: sourceRes.errors,
  };
}

/**
 * 處理 HTTP GET 請求（.ics 訂閱、唯讀 JSON 檢視、Web UI 預留入口）。
 *
 * @param {GoogleAppsScript.Events.DoGet} e GAS GET 事件物件
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const format = String(params.format || '').trim().toLowerCase();
    const rawKey = typeof params.key === 'string' ? params.key : '';

    if (format === 'ics') {
      const auth = verifyAccessKey_(rawKey, ROLES.READONLY, 'ICS');
      if (!auth.ok) {
        return jsonOutput_(auth);
      }
      const view = getAggregatedCalendarView_(false);
      const icsContent = buildIcsCalendar_(view.events, {
        calName: 'Aeonics Virtual Calendar',
        timezone: view.timezone,
      });
      return icsOutput_(icsContent);
    }

    if (format === 'json') {
      const auth = verifyAccessKey_(rawKey, ROLES.READONLY, 'API_GET');
      if (!auth.ok) {
        return jsonOutput_(auth);
      }
      const view = getAggregatedCalendarView_(false);
      return jsonOutput_(
        buildApiEnvelope_(true, 200, {
          role: auth.role,
          read_past_days: view.read_past_days,
          read_future_days: view.read_future_days,
          write_past_days: view.write_past_days,
          write_future_days: view.write_future_days,
          mutation_mode: view.mutation_mode,
          timezone: view.timezone,
          window_start: view.window_start,
          window_end: view.window_end,
          events: view.events,
          source_errors: view.source_errors,
        })
      );
    }

    if (format === 'health') {
      return jsonOutput_(
        buildApiEnvelope_(true, 200, {
          service: 'Aeonics — The Safe Calendar Sandbox & ICS Engine for AI',
          phase: 'Phase 3 (Web UI, ICS Feed & JSON API Ready)',
          endpoints: {
            web_ui: 'GET (default)',
            ics_feed: 'GET ?format=ics&key=<readonly_key>',
            json_view: 'GET ?format=json&key=<readonly_key>',
            agent_api: 'POST (JSON body with key, action, payload)',
          },
        })
      );
    }

    // 預設（或 ?format=ui）開啟 FullCalendar Web UI
    // TODO(security): GAS HtmlService.XFrameOptionsMode 僅支援 DEFAULT 與 ALLOWALL（不支援 DENY）；DEFAULT 為最嚴格的反點擊劫持模式。
    return HtmlService.createHtmlOutputFromFile('WebUI')
      .setTitle('Aeonics — Safe Calendar Sandbox')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);
  } catch (err) {
    Logger.log('[GatewayApi] doGet 未預期錯誤: %s', err.message);
    return jsonOutput_(
      buildApiEnvelope_(false, 500, {
        error: 'INTERNAL_ERROR',
        message: '伺服器內部錯誤，請稍後再試。',
      })
    );
  }
}

/**
 * 處理 HTTP POST 請求（AI Agent 與管理工具統一 JSON 接口）。
 * 高權限 Key 一律由 JSON Body 傳入，嚴禁從 URL Query 讀取。
 *
 * @param {GoogleAppsScript.Events.DoPost} e GAS POST 事件物件
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonOutput_(
        buildApiEnvelope_(false, 400, {
          error: 'EMPTY_BODY',
          message: 'POST 請求必須包含 JSON Body。',
        })
      );
    }

    let body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonOutput_(
        buildApiEnvelope_(false, 400, {
          error: 'INVALID_JSON',
          message: 'JSON Body 解析失敗。',
        })
      );
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return jsonOutput_(
        buildApiEnvelope_(false, 400, {
          error: 'INVALID_JSON',
          message: 'JSON Body 必須為物件。',
        })
      );
    }

    let rawKey = typeof body.key === 'string' ? body.key.trim() : '';
    let keyFromQuery = false;
    const queryKey =
      e && e.parameter && typeof e.parameter.key === 'string' ? e.parameter.key.trim() : '';
    if (!rawKey && queryKey) {
      const cfg = getSystemConfig_(false);
      if (cfg && cfg.allow_post_query_key === true) {
        rawKey = queryKey;
        keyFromQuery = true;
      }
    }

    if (keyFromQuery && rawKey.indexOf('vcg_ow_') === 0) {
      return jsonOutput_(
        buildApiEnvelope_(false, 403, {
          error: 'OWNER_KEY_IN_QUERY_FORBIDDEN',
          message:
            '基於安全限制，owner 管理員金鑰嚴禁透過 URL Query 傳遞，請改用 JSON Body 或 Web UI。',
        })
      );
    }

    const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
    const payload = body.payload && typeof body.payload === 'object' ? body.payload : {};

    switch (action) {
      case 'list_events': {
        const auth = verifyAccessKey_(rawKey, ROLES.READONLY, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        const view = getAggregatedCalendarView_(Boolean(payload.force_refresh));
        return jsonOutput_(
          buildApiEnvelope_(true, 200, {
            role: auth.role,
            read_past_days: view.read_past_days,
            read_future_days: view.read_future_days,
            write_past_days: view.write_past_days,
            write_future_days: view.write_future_days,
            mutation_mode: view.mutation_mode,
            timezone: view.timezone,
            events: view.events,
            source_errors: view.source_errors,
          })
        );
      }

      case 'create_event': {
        const auth = verifyAccessKey_(rawKey, ROLES.CONTRIBUTOR, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(createVirtualEvent_(payload, auth.key_name));
      }

      case 'reschedule_event': {
        const auth = verifyAccessKey_(rawKey, ROLES.CONTRIBUTOR, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(rescheduleVirtualEvent_(payload, auth.key_name));
      }

      case 'delete_event': {
        const config = getSystemConfig_(false);
        const requiredRole =
          config.mutation_mode === MUTATION_MODES.DIRECT_WRITE
            ? ROLES.CONTRIBUTOR
            : ROLES.OWNER;
        const auth = verifyAccessKey_(rawKey, requiredRole, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(deleteVirtualEvent_(payload.event_id, auth.key_name, auth.role));
      }

      case 'get_config': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(
          buildApiEnvelope_(true, 200, { config: getSystemConfig_(Boolean(payload.force_refresh)) })
        );
      }

      case 'update_config': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(updateSystemConfig_(payload, auth.key_name));
      }

      case 'create_key': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(
          createAccessKey_(payload.key_name, payload.role, payload.expires_at, auth.key_name)
        );
      }

      case 'revoke_key': {
        const auth = verifyAccessKey_(rawKey, ROLES.OWNER, 'API');
        if (!auth.ok) return jsonOutput_(auth);
        return jsonOutput_(revokeAccessKey_(payload.target, auth.key_name));
      }

      default:
        return jsonOutput_(
          buildApiEnvelope_(false, 400, {
            error: 'UNKNOWN_ACTION',
            message: '不支援的 action：' + (action || '(空)'),
          })
        );
    }
  } catch (err) {
    Logger.log('[GatewayApi] doPost 未預期錯誤: %s', err.message);
    return jsonOutput_(
      buildApiEnvelope_(false, 500, {
        error: 'INTERNAL_ERROR',
        message: '伺服器內部錯誤，請稍後再試。',
      })
    );
  }
}
