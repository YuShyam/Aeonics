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
function getGatewaySpreadsheet() {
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
function initializeGateway(spreadsheetId) {
  const props = PropertiesService.getScriptProperties();
  if (spreadsheetId && typeof spreadsheetId === 'string' && spreadsheetId.trim()) {
    props.setProperty(SCRIPT_PROP_KEYS.SPREADSHEET_ID, spreadsheetId.trim());
  }

  const ss = getGatewaySpreadsheet();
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

  cacheRemoveAll([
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
    cacheRemove(CACHE_KEYS.KEYS);
    Logger.log('[StorageInit] 偵測到 Access_Keys 變更，已立即清除金鑰快取。');
  } else if (sheetName === SHEET_NAMES.SYSTEM_CONFIG) {
    cacheRemoveAll([CACHE_KEYS.CONFIG, CACHE_KEYS.CAL_SOURCE]);
    Logger.log('[StorageInit] 偵測到 System_Config 變更，已立即清除設定與日曆快取。');
  }
}

/**
 * 冪等安裝 onGatewaySheetEdit 試算表編輯觸發器（避免重複安裝）。
 *
 * @returns {{installed: boolean, alreadyExists: boolean}} 安裝結果
 */
function installOnEditTrigger() {
  const ss = getGatewaySpreadsheet();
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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getGatewaySpreadsheet,
    ensureSheetWithHeaders_,
    ensureKeyPepper_,
    bytesToHex_,
    seedDefaultConfigRows_,
    initializeGateway,
    onGatewaySheetEdit,
    installOnEditTrigger,
  };
}
