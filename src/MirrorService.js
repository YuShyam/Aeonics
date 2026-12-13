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
function mirrorCreateToCalendar(virtualEvent, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, mirror_event_id: '' };
      }
      writeAuditLog({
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
    const created = target.cal.createEvent(virtualEvent.title, start, end, {
      description: 'Synced by Aeonics (' + virtualEvent.event_id + ')',
    });
    return {
      ok: true,
      mirror_event_id: created && created.getId ? created.getId() : '',
    };
  } catch (err) {
    writeAuditLog({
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
 * - append_tombstone：將舊事件標為 [已取消] 並改為灰色，再於 Z 建立新版行程。
 *
 * @param {Object} oldEvent 原虛擬事件
 * @param {Object} newEvent 新版（或原地更新後）虛擬事件
 * @param {string} mode 修改模式
 * @param {Object} config 系統設定
 * @returns {{skipped?: boolean, ok: boolean, mirror_event_id?: string, error?: string}}
 */
function mirrorRescheduleOnCalendar(oldEvent, newEvent, mode, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, mirror_event_id: '' };
      }
      writeAuditLog({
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

    if (mode === MUTATION_MODES.DIRECT_WRITE) {
      if (existing) {
        existing.setTitle(newEvent.title);
        existing.setTime(new Date(newEvent.start_iso), new Date(newEvent.end_iso));
        return { ok: true, mirror_event_id: existing.getId() };
      }
      const createdDirect = cal.createEvent(
        newEvent.title,
        new Date(newEvent.start_iso),
        new Date(newEvent.end_iso),
        { description: 'Synced by Aeonics (' + newEvent.event_id + ')' }
      );
      return {
        ok: true,
        mirror_event_id: createdDirect && createdDirect.getId ? createdDirect.getId() : '',
      };
    }

    // append_tombstone：將 Z 上舊事件標成 [已取消] + 灰色，並建立新版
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

    const createdNew = cal.createEvent(
      newEvent.title,
      new Date(newEvent.start_iso),
      new Date(newEvent.end_iso),
      { description: 'Synced by Aeonics (' + newEvent.event_id + ')' }
    );
    return {
      ok: true,
      mirror_event_id: createdNew && createdNew.getId ? createdNew.getId() : '',
    };
  } catch (err) {
    writeAuditLog({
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
function mirrorDeleteOnCalendar(targetEvent, config) {
  try {
    const target = getMirrorTargetCalendar_(config);
    if (!target.cal) {
      if (target.reason === 'DISABLED') {
        return { ok: true, skipped: true, deleted: false };
      }
      writeAuditLog({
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
      existing.deleteEvent();
      return { ok: true, deleted: true };
    }
    return { ok: true, deleted: false };
  } catch (err) {
    writeAuditLog({
      actor_key_name: 'MIRROR_Z',
      action_type: AUDIT_ACTIONS.MIRROR_SYNC_ERROR,
      target_event_id: targetEvent.event_id,
      result_status: AUDIT_STATUS.ERROR,
      remark: '刪除鏡像行程失敗：' + err.message,
    });
    return { ok: false, error: err.message };
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getMirrorTargetCalendar_,
    mirrorCreateToCalendar,
    mirrorRescheduleOnCalendar,
    mirrorDeleteOnCalendar,
  };
}
