/**
 * @fileoverview Phase 4（每日歸檔輪替、相容升級）與選配 Z 日曆單向鏡像整合測試。
 */

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { installGasMocks, loadPhase1Modules } = require('./gasMock.js');

/**
 * 建立支援讀寫與事件追蹤的 Mock Google 日曆物件。
 *
 * @param {string} id 日曆 ID
 * @param {string} name 日曆名稱
 * @param {Array<Object>} [initialEvents] 預設唯讀來源事件
 * @returns {Object} Mock Calendar 實例
 */
function createMockCalendar(id, name, initialEvents = []) {
  let seq = 0;
  const store = new Map();

  const makeEventObj = (rec) => ({
    getId: () => rec.id,
    getTitle: () => rec.title,
    getStartTime: () => new Date(rec.start),
    getEndTime: () => new Date(rec.end),
    isAllDayEvent: () => Boolean(rec.allDay),
    isRecurringEvent: () => Boolean(rec.isRecurring),
    getLocation: () => rec.location || '',
    getDescription: () => rec.description || '',
    getColor: () => rec.color || '',
    setTitle: (t) => {
      rec.title = t;
    },
    setTime: (s, e) => {
      rec.start = new Date(s);
      rec.end = new Date(e);
    },
    setAllDayDates: (s, e) => {
      rec.allDay = true;
      rec.start = new Date(s);
      rec.end = new Date(e);
    },
    setLocation: (loc) => {
      rec.location = String(loc || '');
    },
    setDescription: (desc) => {
      rec.description = String(desc || '');
    },
    setColor: (c) => {
      rec.color = c;
    },
    deleteEvent: () => {
      store.delete(rec.id);
    },
  });

  for (const item of initialEvents) {
    const eid = item.id || `${id}_evt_${++seq}`;
    store.set(eid, {
      id: eid,
      title: item.title,
      start: new Date(item.start),
      end: new Date(item.end),
      allDay: Boolean(item.allDay),
      isRecurring: Boolean(item.isRecurring),
      location: item.location || '',
      description: item.description || '',
      color: '',
    });
  }

  return {
    _store: store,
    getId: () => id,
    getName: () => name,
    isOwnedByMe: () => true,
    getEvents: (start, end) => {
      const sMs = start.getTime();
      const eMs = end.getTime();
      const out = [];
      for (const rec of store.values()) {
        if (rec.end.getTime() > sMs && rec.start.getTime() < eMs) {
          out.push(makeEventObj(rec));
        }
      }
      return out;
    },
    getEventById: (eid) => {
      const rec = store.get(eid);
      return rec ? makeEventObj(rec) : null;
    },
    createEvent: (title, start, end, opts = {}) => {
      const eid = `z_evt_${++seq}`;
      const rec = {
        id: eid,
        title,
        start: new Date(start),
        end: new Date(end),
        allDay: false,
        location: opts.location || '',
        description: opts.description || '',
        color: '',
      };
      store.set(eid, rec);
      return makeEventObj(rec);
    },
    createAllDayEvent: (title, start, end, opts = {}) => {
      const eid = `z_evt_${++seq}`;
      const rec = {
        id: eid,
        title,
        start: new Date(start),
        end: new Date(end),
        allDay: true,
        location: opts.location || '',
        description: opts.description || '',
        color: '',
      };
      store.set(eid, rec);
      return makeEventObj(rec);
    },
  };
}

describe('Phase 4 & Z-Mirror: 專屬副日曆單向鏡像、Fail-Soft 與每日歸檔輪替', () => {
  let env;
  let api;

  beforeEach(() => {
    env = installGasMocks();
    api = loadPhase1Modules();
    api.initializeGateway('mock-spreadsheet-id-001');
  });

  it('應支援 V -> Z 單向鏡像（建立、append_tombstone 改期、direct_write 改寫與刪除），且來源聚合自動跳過 Z', () => {
    const futureStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const futureEnd = new Date(futureStart.getTime() + 60 * 60 * 1000);
    const moveStart = new Date(futureStart.getTime() + 24 * 60 * 60 * 1000);
    const moveEnd = new Date(moveStart.getTime() + 60 * 60 * 1000);

    const sourceCal = createMockCalendar('cal_source_a', 'Work_A', [
      { id: 'src_fixed_1', title: '固定週會', start: futureStart, end: futureEnd },
    ]);
    const mirrorCal = createMockCalendar('cal_mirror_z', 'Aeonics_Sandbox');

    env.calendars.set('cal_source_a', sourceCal);
    env.calendars.set('cal_mirror_z', mirrorCal);

    // 故意同時勾選來源 A 與鏡像 Z，驗證警告與來源防重複過濾
    const cfgRes = api.updateSystemConfig(
      {
        selected_calendar_ids: ['cal_source_a', 'cal_mirror_z'],
        mirror_calendar_id: 'cal_mirror_z',
        mutation_mode: 'append_tombstone',
      },
      'Owner_Test'
    );
    assert.equal(cfgRes.ok, true);
    assert.ok(cfgRes.warnings.some((w) => w.includes('跳過唯讀讀取防重複')));
    assert.ok(cfgRes.warnings.some((w) => w.includes('appsscript.mirror.json')));

    // 1. 建立虛擬事件應同步鏡像到 Z，並於 Virtual_Events 第 12 欄寫入 mirror_event_id
    const created = api.createVirtualEvent(
      {
        title: 'AI 預約牙醫',
        start_iso: futureStart.toISOString(),
        end_iso: futureEnd.toISOString(),
      },
      'AI_Bot'
    );
    assert.equal(created.ok, true);
    assert.ok(created.event.mirror_event_id);
    assert.equal(mirrorCal._store.size, 1);
    const zFirst = mirrorCal._store.get(created.event.mirror_event_id);
    assert.equal(zFirst.title, 'AI 預約牙醫');

    // 2. 來源聚合不得讀回 Z 內的鏡像事件（只會有 sourceCal 的 1 筆）
    const sourceEvents = api.fetchReadOnlySourceEvents(api.getSystemConfig(true), true);
    assert.equal(sourceEvents.events.length, 1);
    assert.equal(sourceEvents.events[0].title, '固定週會');

    // 3. append_tombstone 改期：Z 的舊事件應變成 [已取消] + 灰色，並建立新鏡像事件
    const rescheduled = api.rescheduleVirtualEvent(
      {
        event_id: created.event.event_id,
        title: 'AI 預約牙醫（改期）',
        start_iso: moveStart.toISOString(),
        end_iso: moveEnd.toISOString(),
      },
      'AI_Bot',
      'contributor'
    );
    assert.equal(rescheduled.ok, true);
    assert.equal(mirrorCal._store.size, 2);
    assert.equal(zFirst.title, '[已取消] AI 預約牙醫');
    assert.equal(zFirst.color, globalThis.CalendarApp.EventColor.GRAY);
    const zSecond = mirrorCal._store.get(rescheduled.event.mirror_event_id);
    assert.equal(zSecond.title, 'AI 預約牙醫（改期）');

    // 4. direct_write 原地改期與刪除：Z 應原地更新後再同步刪除
    api.updateSystemConfig({ mutation_mode: 'direct_write' }, 'Owner_Test');
    const directUpdated = api.rescheduleVirtualEvent(
      {
        event_id: rescheduled.event.event_id,
        title: 'AI 預約牙醫（直改）',
        start_iso: futureStart.toISOString(),
        end_iso: futureEnd.toISOString(),
      },
      'AI_Bot',
      'contributor'
    );
    assert.equal(directUpdated.ok, true);
    assert.equal(directUpdated.event.mirror_event_id, zSecond.id);
    assert.equal(zSecond.title, 'AI 預約牙醫（直改）');

    const deleted = api.deleteVirtualEvent(
      rescheduled.event.event_id,
      'Owner_Test',
      'owner'
    );
    assert.equal(deleted.ok, true);
    assert.equal(mirrorCal._store.has(zSecond.id), false);
    assert.equal(mirrorCal._store.size, 1); // 僅剩之前的已取消留痕
  });

  it('Mirror Fail-Soft：缺少 calendar 權限或寫入 Z 拋錯時，Virtual_Events 仍應成功且 Audit_Log 記錄 MIRROR_SYNC_ERROR', () => {
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    const brokenCal = createMockCalendar('cal_mirror_broken', 'Broken_Z');
    brokenCal.createEvent = () => {
      throw new Error('Exception: No permission for calendar scope');
    };
    env.calendars.set('cal_mirror_broken', brokenCal);

    api.updateSystemConfig({ mirror_calendar_id: 'cal_mirror_broken' }, 'Owner_Test');

    const created = api.createVirtualEvent(
      {
        title: 'FailSoft 測試排程',
        start_iso: start.toISOString(),
        end_iso: end.toISOString(),
      },
      'AI_Bot'
    );
    assert.equal(created.ok, true);
    assert.equal(created.event.mirror_event_id, '');

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const auditRows = auditSheet.getRange(2, 1, auditSheet.getLastRow() - 1, 9).getValues();
    const mirrorErrRow = auditRows.find((r) => r[3] === api.AUDIT_ACTIONS.MIRROR_SYNC_ERROR);
    assert.ok(mirrorErrRow);
    assert.equal(mirrorErrRow[4], created.event.event_id);
  });

  it('ArchiverService 應正確搬移過期與 deleted 行程至 Archived_Events，保留活躍行程', () => {
    const vSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.VIRTUAL_EVENTS);
    const aSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.ARCHIVED_EVENTS);

    const oldStart = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const oldEnd = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000 + 3600000).toISOString();
    const futureStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const futureEnd = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000 + 3600000).toISOString();

    const nowIso = new Date().toISOString();
    vSheet.getRange(2, 1, 3, 15).setValues([
      ['vevt_old_1', '', 'active', '十天前過期行程', oldStart, oldEnd, '#1A73E8', false, 'Bot', nowIso, nowIso, 'z_1', '', '', false],
      ['vevt_del_1', '', 'deleted', '未來但已刪除', futureStart, futureEnd, '#1A73E8', false, 'Bot', nowIso, nowIso, '', '', '', false],
      ['vevt_keep_1', '', 'active', '兩天後有效行程', futureStart, futureEnd, '#1A73E8', false, 'Bot', nowIso, nowIso, 'z_2', '', '', false],
    ]);

    const res = api.archiveExpiredVirtualEvents();
    assert.equal(res.ok, true);
    assert.equal(res.archived_count, 2);
    assert.equal(res.remaining_count, 1);

    assert.equal(vSheet.getLastRow(), 2); // header + 1 kept row
    assert.equal(vSheet.getRange(2, 1, 1, 1).getValues()[0][0], 'vevt_keep_1');

    assert.equal(aSheet.getLastRow(), 3); // header + 2 archived rows
    const archivedIds = aSheet.getRange(2, 1, 2, 15).getValues().map((r) => r[0]);
    assert.deepEqual(archivedIds, ['vevt_old_1', 'vevt_del_1']);
    assert.equal(aSheet.getRange(2, 12, 1, 1).getValues()[0][0], 'z_1');
  });

  it('rotateAuditLogIfNeeded 超過 audit_max_rows 時應先寫入 Audit_Log_Archive_NNN 再保留最新筆數', () => {
    const minMax = api.CONFIG_BOUNDS.MIN_AUDIT_MAX_ROWS;
    const minKeep = api.CONFIG_BOUNDS.MIN_AUDIT_KEEP_ROWS;
    api.updateSystemConfig({ audit_max_rows: minMax, audit_keep_rows: minKeep }, 'Owner_Test');

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const totalToSeed = minMax + 25;
    const rows = [];
    for (let i = 1; i <= totalToSeed; i++) {
      rows.push([
        `log_seed_${i}`,
        new Date().toISOString(),
        'Tester',
        'CREATE',
        `vevt_${i}`,
        '',
        '',
        'SUCCESS',
        `seed ${i}`,
      ]);
    }
    auditSheet.getRange(2, 1, totalToSeed, 9).setValues(rows);

    const rot1 = api.rotateAuditLogIfNeeded();
    assert.equal(rot1.ok, true);
    assert.equal(rot1.rotated, true);
    assert.equal(rot1.archive_sheet, 'Audit_Log_Archive_001');
    assert.equal(rot1.kept_count, minKeep);
    assert.equal(rot1.moved_count, totalToSeed - minKeep);

    const arch1 = env.spreadsheet.getSheetByName('Audit_Log_Archive_001');
    assert.ok(arch1);
    assert.equal(arch1.getLastRow(), 1 + rot1.moved_count);
    assert.equal(arch1.getRange(2, 1, 1, 1).getValues()[0][0], 'log_seed_1');

    // Audit_Log 目前保留 minKeep 筆 + 1 筆輪替紀錄
    assert.equal(auditSheet.getLastRow(), 1 + minKeep + 1);
    assert.equal(
      auditSheet.getRange(2, 1, 1, 1).getValues()[0][0],
      `log_seed_${rot1.moved_count + 1}`
    );

    // 再次塞超過上限，應自動產生 Audit_Log_Archive_002
    const extraRows = [];
    for (let i = 1; i <= totalToSeed; i++) {
      extraRows.push([
        `log_round2_${i}`,
        new Date().toISOString(),
        'Tester',
        'CREATE',
        `vevt_r2_${i}`,
        '',
        '',
        'SUCCESS',
        'round2',
      ]);
    }
    auditSheet.getRange(2, 1, totalToSeed, 9).setValues(extraRows);
    const rot2 = api.rotateAuditLogIfNeeded();
    assert.equal(rot2.rotated, true);
    assert.equal(rot2.archive_sheet, 'Audit_Log_Archive_002');
  });

  it('setupStep1_Init 與 initializeGateway 應冪等安裝每日排程並相容舊版 11 欄工作表補齊第 12~15 欄', () => {
    // 清除測試前建好的第 12~15 欄標題，模擬從舊版升級
    const vSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.VIRTUAL_EVENTS);
    vSheet.getRange(1, 12, 1, 4).setValues([['', '', '', '']]);
    vSheet.getRange(2, 1, 1, 11).setValues([
      ['vevt_legacy_1', '', 'active', '舊版行程', '2026-12-20T01:00:00Z', '2026-12-20T02:00:00Z', '#1A73E8', false, 'Owner', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z'],
    ]);

    const s1 = api.setupStep1_Init('mock-spreadsheet-id-001');
    assert.deepEqual(vSheet.getRange(1, 12, 1, 4).getValues()[0], [
      'mirror_event_id',
      'location',
      'description',
      'is_all_day',
    ]);
    assert.equal(vSheet.getRange(2, 1, 1, 1).getValues()[0][0], 'vevt_legacy_1');
    assert.equal(s1.dailyTrigger.installed, true);

    const s2 = api.installDailyMaintenanceTrigger();
    assert.equal(s2.installed, false);
    assert.equal(s2.alreadyExists, true);
  });

  it('Z <-> V 雙向拉取（更新）：人類於共用 Z 日曆修改標題與時間後，getAggregatedCalendarView 應立即回寫 V 且不重複迴圈', () => {
    const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    const editedStart = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const editedEnd = new Date(editedStart.getTime() + 90 * 60 * 1000);

    // 模擬他人共用給本帳號的副日曆 (isOwnedByMe() === false)
    const sharedZ = createMockCalendar('cal_shared_z', 'Team_Shared_Z');
    sharedZ.isOwnedByMe = () => false;
    env.calendars.set('cal_shared_z', sharedZ);
    api.updateSystemConfig({ mirror_calendar_id: 'cal_shared_z' }, 'Owner_Test');

    const created = api.createVirtualEvent(
      {
        title: 'AI 初排聚餐',
        start_iso: start.toISOString(),
        end_iso: end.toISOString(),
      },
      'Teammate_A_Key'
    );
    assert.equal(created.ok, true);

    // 模擬隊友直接在手機 Google Calendar 的共用 Z 日曆改標題與時間
    const zEvt = sharedZ.getEventById(created.event.mirror_event_id);
    zEvt.setTitle('人工微調聚餐（改晚上）');
    zEvt.setTime(editedStart, editedEnd);

    const view = api.getAggregatedCalendarView(true);
    const matched = view.events.find((e) => e.event_id === created.event.event_id);
    assert.ok(matched);
    assert.equal(matched.title, '人工微調聚餐（改晚上）');
    assert.equal(new Date(matched.start_iso).getTime(), editedStart.getTime());
    assert.equal(new Date(matched.end_iso).getTime(), editedEnd.getTime());

    // 二次同步應無異動，不會造成重複或無限迴圈
    const secondSync = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(secondSync.ok, true);
    assert.equal(secondSync.created, 0);
    assert.equal(secondSync.updated, 0);
    assert.equal(secondSync.deleted, 0);

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const auditRows = auditSheet.getRange(2, 1, auditSheet.getLastRow() - 1, 9).getValues();
    assert.ok(auditRows.some((r) => r[3] === api.AUDIT_ACTIONS.MIRROR_PULL_UPDATE));
  });

  it('Z <-> V 雙向拉取（刪除）：Z 上刪除事件應依 mutation_mode 將 V 標為 superseded 或 deleted', () => {
    const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    const sharedZ = createMockCalendar('cal_shared_z', 'Team_Shared_Z');
    sharedZ.isOwnedByMe = () => false;
    env.calendars.set('cal_shared_z', sharedZ);

    // 模式 1：append_tombstone
    api.updateSystemConfig(
      { mirror_calendar_id: 'cal_shared_z', mutation_mode: 'append_tombstone' },
      'Owner_Test'
    );
    const ev1 = api.createVirtualEvent(
      { title: '待砍行程 A', start_iso: start.toISOString(), end_iso: end.toISOString() },
      'Teammate_A'
    );
    sharedZ.getEventById(ev1.event.mirror_event_id).deleteEvent();

    const syncTomb = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(syncTomb.ok, true);
    assert.equal(syncTomb.deleted, 1);

    const activeListAfterTomb = api.listActiveVirtualEvents(true);
    const v1 = activeListAfterTomb.find((e) => e.event_id === ev1.event.event_id);
    assert.equal(v1.status, 'superseded');
    assert.equal(v1.title, '[已取消] 待砍行程 A');

    // 模式 2：direct_write
    api.updateSystemConfig({ mutation_mode: 'direct_write' }, 'Owner_Test');
    const ev2 = api.createVirtualEvent(
      { title: '待砍行程 B', start_iso: start.toISOString(), end_iso: end.toISOString() },
      'Teammate_B'
    );
    sharedZ.getEventById(ev2.event.mirror_event_id).deleteEvent();

    const syncDirect = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(syncDirect.ok, true);
    assert.equal(syncDirect.deleted, 1);

    const activeListAfterDirect = api.listActiveVirtualEvents(true);
    assert.equal(
      activeListAfterDirect.some((e) => e.event_id === ev2.event.event_id),
      false
    );

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const auditRows = auditSheet.getRange(2, 1, auditSheet.getLastRow() - 1, 9).getValues();
    assert.ok(auditRows.some((r) => r[3] === api.AUDIT_ACTIONS.MIRROR_PULL_DELETE));
  });

  it('Z <-> V 雙向拉取（新增與防呆）：共用 Z 直接新增行程應匯入 V 且不重複，並忽略 [已取消] 標記', () => {
    const start = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 60 * 60 * 1000);

    const sharedZ = createMockCalendar('cal_shared_z', 'Team_Shared_Z');
    sharedZ.isOwnedByMe = () => false;
    env.calendars.set('cal_shared_z', sharedZ);
    api.updateSystemConfig({ mirror_calendar_id: 'cal_shared_z' }, 'Owner_Test');

    const createdZ = sharedZ.createEvent('隊友直接新增會議', start, end);
    sharedZ.createEvent('[已取消] 歷史保留卡片', start, end);

    const sync1 = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(sync1.ok, true);
    assert.equal(sync1.created, 1);

    const list1 = api.listActiveVirtualEvents(true);
    const imported = list1.find((e) => e.mirror_event_id === createdZ.getId());
    assert.ok(imported);
    assert.equal(imported.title, '隊友直接新增會議');
    assert.equal(imported.created_by_key, 'Z_CALENDAR_SYNC');
    assert.equal(
      list1.some((e) => e.title === '[已取消] 歷史保留卡片'),
      false
    );

    // 二次強制同步不得重複匯入同一筆 Z 事件
    const sync2 = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(sync2.created, 0);

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const auditRows = auditSheet.getRange(2, 1, auditSheet.getLastRow() - 1, 9).getValues();
    assert.ok(auditRows.some((r) => r[3] === api.AUDIT_ACTIONS.MIRROR_PULL_CREATE));
  });

  it('syncMirrorChangesFromCalendar 應支援 15 秒節流快取，且 forceSync=true 可略過節流', () => {
    const sharedZ = createMockCalendar('cal_shared_z', 'Team_Shared_Z');
    env.calendars.set('cal_shared_z', sharedZ);
    api.updateSystemConfig({ mirror_calendar_id: 'cal_shared_z' }, 'Owner_Test');

    const cfg = api.getSystemConfig(true);
    const first = api.syncMirrorChangesFromCalendar(cfg, false);
    assert.equal(first.ok, true);
    assert.equal(Boolean(first.throttled), false);

    const throttled = api.syncMirrorChangesFromCalendar(cfg, false);
    assert.equal(throttled.ok, true);
    assert.equal(throttled.throttled, true);

    const forced = api.syncMirrorChangesFromCalendar(cfg, true);
    assert.equal(forced.ok, true);
    assert.equal(Boolean(forced.throttled), false);
  });

  it('allow_post_query_key 開關：預設拒收 Query 金鑰；開啟後放行 contributor 且仍永久封鎖 owner 走 Query', () => {
    const ownerRes = api.createAccessKey('Owner_Admin', api.ROLES.OWNER, '');
    const contribRes = api.createAccessKey('Muse_Bot', api.ROLES.CONTRIBUTOR, '');

    const makePostEvent = (queryKey, payloadObj) => ({
      parameter: queryKey ? { key: queryKey } : {},
      postData: { contents: JSON.stringify(payloadObj) },
    });

    // 1. 預設 allow_post_query_key=false：Query 帶 contributor 金鑰必須被拒 (401)
    const defaultDenied = JSON.parse(
      api.doPost(makePostEvent(contribRes.key.raw_key, { action: 'list_events' })).getContent()
    );
    assert.equal(defaultDenied.ok, false);
    assert.equal(defaultDenied.status, 401);

    // 2. Owner 開啟 allow_post_query_key=true 並收到安全提醒
    const cfgRes = api.updateSystemConfig({ allow_post_query_key: true }, 'Owner_Admin');
    assert.equal(cfgRes.ok, true);
    assert.ok(cfgRes.warnings.some((w) => w.includes('allow_post_query_key=true')));

    // 3. contributor 透過 URL Query ?key=... 可成功呼叫 list_events
    const queryAllowed = JSON.parse(
      api.doPost(makePostEvent(contribRes.key.raw_key, { action: 'list_events' })).getContent()
    );
    assert.equal(queryAllowed.ok, true);
    assert.equal(queryAllowed.status, 200);
    assert.equal(queryAllowed.role, 'contributor');

    // 4. 即便開啟開關，owner 金鑰走 Query 仍必被 403 OWNER_KEY_IN_QUERY_FORBIDDEN 擋下
    const ownerBlocked = JSON.parse(
      api.doPost(makePostEvent(ownerRes.key.raw_key, { action: 'list_events' })).getContent()
    );
    assert.equal(ownerBlocked.ok, false);
    assert.equal(ownerBlocked.status, 403);
    assert.equal(ownerBlocked.error, 'OWNER_KEY_IN_QUERY_FORBIDDEN');
  });

  it('預設 mutation_mode 應為 direct_write、create_key 支援 expires_at、且管理員端點與 showAiPromptTemplate 應回傳範本', () => {
    const cfg = api.getSystemConfig(true);
    assert.equal(cfg.mutation_mode, 'direct_write');

    const ownerRes = api.createAccessKey('Owner_Admin', api.ROLES.OWNER, '');
    const futureExp = new Date(Date.now() + 7 * 86400000).toISOString();

    const mintedWithExp = api.webAppDispatch({
      key: ownerRes.key.raw_key,
      action: 'create_key',
      payload: { key_name: 'Temp_Bot', role: 'contributor', expires_at: futureExp },
    });
    assert.equal(mintedWithExp.ok, true);
    assert.ok(mintedWithExp.ai_agent_prompt.includes('Content-Length'));

    const adminData = api.webAppDispatch({
      key: ownerRes.key.raw_key,
      action: 'owner_get_admin_data',
      payload: {},
    });
    assert.equal(adminData.ok, true);
    assert.ok(adminData.ics_url_template.includes('?format=ics&key='));
    assert.ok(adminData.ai_agent_prompt_template.includes('Content-Length'));
    const tempKeyRow = adminData.keys.find((k) => k.key_name === 'Temp_Bot');
    assert.ok(tempKeyRow);
    assert.equal(tempKeyRow.expires_at, futureExp);

    const tpl = api.showAiPromptTemplate();
    assert.ok(tpl.ics_url_template.includes('?format=ics&key='));
    assert.ok(tpl.ai_agent_prompt_template.includes('Content-Length'));
    assert.ok(tpl.ai_agent_prompt_template.includes('KEY_REVOKED'));
    assert.ok(tpl.ai_agent_prompt_template.includes('常駐指示'));
  });

  it('webAppDispatch update_config 更新讀取 60 天與寫入 90 天後，應直接回寫至 System_Config 工作表並回傳更新後範本', () => {
    const ownerRes = api.createAccessKey('Owner_Admin', api.ROLES.OWNER, '');
    const updRes = api.webAppDispatch({
      key: ownerRes.key.raw_key,
      action: 'update_config',
      payload: {
        read_future_days: 60,
        write_future_days: 90,
      },
    });
    assert.equal(updRes.ok, true);
    assert.equal(updRes.config.read_future_days, 60);
    assert.equal(updRes.config.write_future_days, 90);
    assert.ok(updRes.warnings.some((w) => w.includes('盲約模式')));
    assert.ok(updRes.ics_url_template.includes('?format=ics&key='));
    assert.ok(updRes.ai_agent_prompt_template.includes('Content-Length'));

    // 直接檢查 Google Sheet 實體儲存格內容
    const cfgSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.SYSTEM_CONFIG);
    const rows = cfgSheet.getRange(2, 1, cfgSheet.getLastRow() - 1, 2).getValues();
    const map = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    assert.equal(Number(map.read_future_days), 60);
    assert.equal(Number(map.write_future_days), 90);

    // 強制清快取重讀 Sheet 也必須為 60 / 90
    const reloaded = api.getSystemConfig(true);
    assert.equal(reloaded.read_future_days, 60);
    assert.equal(reloaded.write_future_days, 90);
  });

  it('週期性重複活動保護：同步日曆內的重複活動不得匯入為可編修行程，應改以唯讀顯示且禁止改刪', () => {
    const recStart = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const recEnd = new Date(recStart.getTime() + 60 * 60 * 1000);
    const singleStart = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
    const singleEnd = new Date(singleStart.getTime() + 60 * 60 * 1000);

    const sharedC = createMockCalendar('cal_shared_c', 'Team_C', [
      {
        id: 'rec_weekly_standup',
        title: '每週固定例會',
        start: recStart,
        end: recEnd,
        isRecurring: true,
      },
      {
        id: 'single_adhoc',
        title: '單次臨時討論',
        start: singleStart,
        end: singleEnd,
        isRecurring: false,
      },
    ]);
    env.calendars.set('cal_shared_c', sharedC);
    api.updateSystemConfig({ mirror_calendar_id: 'cal_shared_c' }, 'Owner_Test');

    // 1. 取得聚合視圖：單次活動被拉進 V（可編修），週期性活動不進 V 而以 src_ 唯讀顯示
    const view = api.getAggregatedCalendarView(true);
    const virtualTitles = api.listActiveVirtualEvents(true).map((e) => e.title);
    assert.deepEqual(virtualTitles, ['單次臨時討論']);

    const recurringViewItem = view.events.find(
      (e) => e.title === '每週固定例會' && e.readonly === true
    );
    assert.ok(recurringViewItem);
    assert.ok(recurringViewItem.event_id.startsWith('src_rec_weekly_standup_'));
    assert.equal(recurringViewItem.is_recurring, true);

    // 2. 嘗試透過系統改期或刪除該 src_ 重複活動必被拒絕
    const moveErr = api.rescheduleVirtualEvent(
      {
        event_id: recurringViewItem.event_id,
        start_iso: singleStart.toISOString(),
        end_iso: singleEnd.toISOString(),
      },
      'AI_Bot'
    );
    assert.equal(moveErr.ok, false);
    assert.equal(moveErr.status, 403);
    assert.equal(moveErr.error, 'READONLY_SOURCE_EVENT');

    // 3. MirrorService 防禦性深層保護：即使直接呼叫 mirrorRescheduleOnCalendar / mirrorDeleteOnCalendar 也絕不動到重複活動
    const cfg = api.getSystemConfig(true);
    const blockMove = api.mirrorRescheduleOnCalendar(
      { mirror_event_id: 'rec_weekly_standup', title: '每週固定例會' },
      { event_id: 'v_fake', title: '想偷改', start_iso: singleStart.toISOString(), end_iso: singleEnd.toISOString() },
      'direct_write',
      cfg
    );
    assert.equal(blockMove.ok, false);
    assert.equal(blockMove.blocked_recurring, true);
    assert.equal(sharedC.getEventById('rec_weekly_standup').getTitle(), '每週固定例會');

    const blockDel = api.mirrorDeleteOnCalendar(
      { event_id: 'v_fake', mirror_event_id: 'rec_weekly_standup' },
      cfg
    );
    assert.equal(blockDel.ok, false);
    assert.equal(blockDel.blocked_recurring, true);
    assert.ok(sharedC.getEventById('rec_weekly_standup'));
  });

  it('應完整支援原生 location、description 與 is_all_day（Sheet、Google 日曆雙向同步、.ics 與改期保留）', () => {
    const start = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const movedStart = new Date(start.getTime() + 24 * 60 * 60 * 1000);
    const movedEnd = new Date(movedStart.getTime() + 24 * 60 * 60 * 1000);

    const syncCal = createMockCalendar('cal_sync_rich', 'Rich_C');
    env.calendars.set('cal_sync_rich', syncCal);
    api.updateSystemConfig({ mirror_calendar_id: 'cal_sync_rich' }, 'Owner_Test');

    const roKey = api.createAccessKey('ICS_Reader', api.ROLES.READONLY, '').key.raw_key;

    // 1. 建立含地點、備註與全天旗標的行程
    const created = api.createVirtualEvent(
      {
        title: '台中出差參訪',
        start_iso: start.toISOString(),
        end_iso: end.toISOString(),
        location: '台中市西屯區台灣大道三段 99 號',
        description: '攜帶簡報筆與名片',
        is_all_day: true,
      },
      'AI_Bot'
    );
    assert.equal(created.ok, true);
    assert.equal(created.event.location, '台中市西屯區台灣大道三段 99 號');
    assert.equal(created.event.description, '攜帶簡報筆與名片');
    assert.equal(created.event.is_all_day, true);

    const zEvt = syncCal.getEventById(created.event.mirror_event_id);
    assert.equal(zEvt.getLocation(), '台中市西屯區台灣大道三段 99 號');
    assert.equal(zEvt.getDescription(), '攜帶簡報筆與名片');
    assert.equal(zEvt.isAllDayEvent(), true);

    // 2. 僅拖曳改時間，不傳 location/description/is_all_day，應自動沿用原值
    const moved = api.rescheduleVirtualEvent(
      {
        event_id: created.event.event_id,
        start_iso: movedStart.toISOString(),
        end_iso: movedEnd.toISOString(),
      },
      'WebUI'
    );
    assert.equal(moved.ok, true);
    assert.equal(moved.event.location, '台中市西屯區台灣大道三段 99 號');
    assert.equal(moved.event.description, '攜帶簡報筆與名片');
    assert.equal(moved.event.is_all_day, true);

    // 3. 在 Google 日曆上修改地點與備註，拉取同步回試算表
    zEvt.setLocation('高鐵台中站 2 號出口');
    zEvt.setDescription('已改約高鐵站見面');
    const pullRes = api.syncMirrorChangesFromCalendar(api.getSystemConfig(true), true);
    assert.equal(pullRes.ok, true);
    assert.equal(pullRes.updated, 1);

    // 4. 匯出 .ics 應包含 LOCATION、DESCRIPTION 與 DTSTART;VALUE=DATE
    const icsOut = api.doGet({ parameter: { format: 'ics', key: roKey } }).getContent();
    assert.ok(icsOut.includes('LOCATION:高鐵台中站 2 號出口'));
    assert.ok(icsOut.includes('DESCRIPTION:已改約高鐵站見面'));
    assert.ok(icsOut.includes('DTSTART;VALUE=DATE:'));
  });

  it('init() 應將預設「工作表1」更名為 Info（不含明文金鑰）並寫入操作摘要', () => {
    const freshEnv = installGasMocks();
    freshEnv.spreadsheet.insertSheet('工作表1');
    const freshApi = loadPhase1Modules();

    const initOut = freshApi.init('mock-spreadsheet-id-001');
    assert.equal(initOut.init.infoSheetRenamed, true);
    assert.equal(freshEnv.spreadsheet.getSheetByName('工作表1'), null);

    const infoSheet = freshEnv.spreadsheet.getSheetByName('Info');
    assert.ok(infoSheet);
    const infoText = infoSheet
      .getRange(1, 1, infoSheet.getLastRow(), 2)
      .getValues()
      .map((r) => r.join(' '))
      .join('\n');
    assert.ok(infoText.includes('setupStep3_MintInitialKeys'));
    assert.ok(infoText.includes('Aeonics'));
    assert.equal(infoText.includes('vcg_'), false);
  });

  it('GAS 公開函式白名單守門檢查：所有非入口輔助函式必須以底線 _ 結尾隱藏', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    const srcDir = path.resolve(__dirname, '../src');
    const whitelist = new Set([
      'init',
      'setupStep3_MintInitialKeys',
      'showAiPromptTemplate',
      'doGet',
      'doPost',
      'webAppDispatch',
      'onGatewaySheetEdit',
      'runDailyMaintenance',
    ]);

    const exposed = [];
    for (const file of fs.readdirSync(srcDir).filter((f) => f.endsWith('.js'))) {
      const code = fs.readFileSync(path.join(srcDir, file), 'utf8');
      for (const m of code.matchAll(/^function\s+([A-Za-z0-9_]+)\s*\(/gm)) {
        const fn = m[1];
        if (!fn.endsWith('_')) {
          exposed.push(fn);
        }
      }
    }

    assert.deepEqual(exposed.sort(), Array.from(whitelist).sort());
  });
});
