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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    archiveExpiredVirtualEvents: archiveExpiredVirtualEvents_,
    archiveExpiredVirtualEvents_,
    nextAuditArchiveSheetName_,
    rotateAuditLogIfNeeded: rotateAuditLogIfNeeded_,
    rotateAuditLogIfNeeded_,
    runDailyMaintenance,
    installDailyMaintenanceTrigger: installDailyMaintenanceTrigger_,
    installDailyMaintenanceTrigger_,
  };
}
