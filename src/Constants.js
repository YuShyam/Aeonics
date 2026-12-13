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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    SHEET_NAMES,
    SHEET_HEADERS,
    SCRIPT_PROP_KEYS,
    CACHE_KEYS,
    CACHE_LIMITS,
    ROLES,
    ROLE_RANK,
    ROLE_PREFIX_MAP,
    AUDIT_ACTIONS,
    MUTATION_MODES,
    AUDIT_STATUS,
    DEFAULT_CONFIG,
    EVENT_STATUS,
    EVENT_DEFAULTS,
    CONFIG_BOUNDS,
    CONFIG_DESCRIPTIONS,
    sanitizeSheetText: sanitizeSheetText_,
    sanitizeSheetText_,
    buildApiEnvelope: buildApiEnvelope_,
    buildApiEnvelope_,
  };
}
