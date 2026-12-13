/**
 * @fileoverview Phase 2 核心防呆引擎、跨平台日曆聚合、.ics 出口與 JSON API 單元測試。
 */

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { installGasMocks, loadPhase1Modules } = require('./gasMock.js');

/**
 * 產生相對於現在偏移小時數的 ISO 時間字串。
 * @param {number} offsetHours 偏移小時數
 * @returns {string} ISO-8601 字串
 */
function hoursFromNow(offsetHours) {
  return new Date(Date.now() + offsetHours * 3600 * 1000).toISOString();
}

describe('Phase 2: 防呆寫入引擎、跨平台唯讀聚合、ICS 與 JSON API', () => {
  let env;
  let api;
  let ownerKey;
  let contribKey;
  let readonlyKey;

  beforeEach(() => {
    env = installGasMocks();
    api = loadPhase1Modules();
    api.initializeGateway('mock-spreadsheet-id-001');

    ownerKey = api.createAccessKey('Owner_Main', 'owner', '', 'INIT').key.raw_key;
    contribKey = api.createAccessKey('AI_Agent', 'contributor', '', 'INIT').key.raw_key;
    readonlyKey = api.createAccessKey('Rainlendar', 'readonly', '', 'INIT').key.raw_key;
  });

  it('四象限時間窗口：預設拒寫過去與超窗；開啟 write_past_days 與盲約（讀 7 寫 30）後放行', () => {
    const pastRes = api.createVirtualEvent(
      {
        title: '過去會議',
        start_iso: hoursFromNow(-24),
        end_iso: hoursFromNow(-23),
      },
      'AI_Agent'
    );
    assert.equal(pastRes.ok, false);
    assert.equal(pastRes.error, 'RANGE_REJECTED');

    // 預設 write_future_days = 14，建立 20 天後的事件應被拒
    const farRes = api.createVirtualEvent(
      {
        title: '太遠的會議',
        start_iso: hoursFromNow(20 * 24),
        end_iso: hoursFromNow(20 * 24 + 1),
      },
      'AI_Agent'
    );
    assert.equal(farRes.ok, false);
    assert.equal(farRes.error, 'RANGE_REJECTED');

    // 開放補登過去 7 天 ＋ 盲約（讀 7 天、寫 30 天）
    const cfgRes = api.updateSystemConfig(
      {
        read_future_days: 7,
        write_past_days: 7,
        write_future_days: 30,
      },
      'Owner_Main'
    );
    assert.equal(cfgRes.ok, true);
    assert.equal(cfgRes.warnings.length, 1);

    const pastAllowed = api.createVirtualEvent(
      {
        title: '補登三天前工時',
        start_iso: hoursFromNow(-3 * 24),
        end_iso: hoursFromNow(-3 * 24 + 1),
      },
      'AI_Agent'
    );
    assert.equal(pastAllowed.ok, true);

    const blindAllowed = api.createVirtualEvent(
      {
        title: '20 天後盲約預約',
        start_iso: hoursFromNow(20 * 24),
        end_iso: hoursFromNow(20 * 24 + 1),
      },
      'AI_Agent'
    );
    assert.equal(blindAllowed.ok, true);
  });

  it('情境 A（去重攔截）與情境 B（同時段不同標題 Overbooking 允許）', () => {
    const start = hoursFromNow(24);
    const end = hoursFromNow(25);

    // 第一次建立成功
    const first = api.createVirtualEvent(
      { title: 'AI 預約牙醫', start_iso: start, end_iso: end },
      'AI_Agent'
    );
    assert.equal(first.ok, true);
    assert.equal(first.deduped, false);
    assert.match(first.event.event_id, /^vevt_\d{8}_[a-f0-9]{8}$/);

    // 情境 A：完全相同重複送出 -> 攔截並回傳原 event_id
    const dup = api.createVirtualEvent(
      { title: 'AI 預約牙醫', start_iso: start, end_iso: end },
      'AI_Agent'
    );
    assert.equal(dup.ok, true);
    assert.equal(dup.deduped, true);
    assert.equal(dup.event.event_id, first.event.event_id);

    // 情境 B：同時段但不同標題 -> 允許並存
    const overlap = api.createVirtualEvent(
      { title: '備案：線上會議', start_iso: start, end_iso: end },
      'AI_Agent'
    );
    assert.equal(overlap.ok, true);
    assert.equal(overlap.deduped, false);
    assert.notEqual(overlap.event.event_id, first.event.event_id);

    const activeList = api.listActiveVirtualEvents(true);
    assert.equal(activeList.length, 2);
  });

  it('情境 C（原子改期）：舊事件應變 [CANCELLED]+灰色+關通知，新事件指向 parent_event_id', () => {
    api.updateSystemConfig({ mutation_mode: 'append_tombstone' }, 'Owner_Main');
    const orig = api.createVirtualEvent(
      {
        title: '專案檢討',
        start_iso: hoursFromNow(48),
        end_iso: hoursFromNow(49),
      },
      'AI_Agent'
    );

    const rescheduled = api.rescheduleVirtualEvent(
      {
        event_id: orig.event.event_id,
        title: '專案檢討（改期）',
        start_iso: hoursFromNow(72),
        end_iso: hoursFromNow(73),
      },
      'AI_Agent'
    );

    assert.equal(rescheduled.ok, true);
    assert.equal(rescheduled.superseded_event.status, 'superseded');
    assert.equal(rescheduled.superseded_event.title, '[CANCELLED] 專案檢討');
    assert.equal(rescheduled.superseded_event.color, '#9E9E9E');
    assert.equal(rescheduled.superseded_event.notify_enabled, false);

    assert.equal(rescheduled.event.status, 'active');
    assert.equal(rescheduled.event.parent_event_id, orig.event.event_id);
    assert.equal(rescheduled.event.title, '專案檢討（改期）');

    // 不可對已作廢舊事件再次改期
    const retryOld = api.rescheduleVirtualEvent(
      {
        event_id: orig.event.event_id,
        start_iso: hoursFromNow(96),
        end_iso: hoursFromNow(97),
      },
      'AI_Agent'
    );
    assert.equal(retryOld.ok, false);
    assert.equal(retryOld.status, 409);
    assert.equal(retryOld.error, 'EVENT_NOT_ACTIVE');
  });

  it('原始日曆隔離：禁止修改或刪除 src_* / ext_* 唯讀來源事件', () => {
    const res1 = api.rescheduleVirtualEvent(
      { event_id: 'src_google_evt_001', start_iso: hoursFromNow(10), end_iso: hoursFromNow(11) },
      'AI_Agent'
    );
    assert.equal(res1.ok, false);
    assert.equal(res1.status, 403);
    assert.equal(res1.error, 'READONLY_SOURCE_EVENT');

    const res2 = api.deleteVirtualEvent('ext_outlook_001', 'Owner_Main');
    assert.equal(res2.ok, false);
    assert.equal(res2.status, 403);
  });

  it('跨平台唯讀聚合：Google Calendar + 外部 HTTPS .ics 訂閱 + SSRF 阻擋', () => {
    // 阻擋內網 SSRF 網址與非 HTTPS 網址
    const ssrfTry = api.updateSystemConfig(
      { external_ics_urls: ['https://127.0.0.1/secret.ics'] },
      'Owner_Main'
    );
    assert.equal(ssrfTry.ok, false);
    assert.equal(ssrfTry.status, 400);

    const httpTry = api.updateSystemConfig(
      { external_ics_urls: ['http://calendar.example.com/feed.ics'] },
      'Owner_Main'
    );
    assert.equal(httpTry.ok, false);

    // 設定合法 Google 日曆與外部 HTTPS Outlook .ics 來源
    const extUrl = 'https://outlook.office365.com/owa/calendar/demo/calendar.ics';
    const cfgRes = api.updateSystemConfig(
      {
        selected_calendar_ids: ['work@gmail.com'],
        external_ics_urls: [extUrl],
      },
      'Owner_Main'
    );
    assert.equal(cfgRes.ok, true);

    const startG = new Date(Date.now() + 5 * 3600 * 1000);
    const endG = new Date(Date.now() + 6 * 3600 * 1000);
    env.calendars.set('work@gmail.com', {
      getName: () => 'Work Google Cal',
      getEvents: () => [
        {
          getId: () => 'g_evt_1',
          getTitle: () => 'Google 原生例會',
          getStartTime: () => startG,
          getEndTime: () => endG,
          isAllDayEvent: () => false,
        },
      ],
    });

    const dtStartIcs = api.formatIcsUtc_(new Date(Date.now() + 8 * 3600 * 1000));
    const dtEndIcs = api.formatIcsUtc_(new Date(Date.now() + 9 * 3600 * 1000));
    env.externalResponses.set(extUrl, {
      code: 200,
      body: [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:outlook-999',
        'DTSTART:' + dtStartIcs,
        'DTEND:' + dtEndIcs,
        'SUMMARY:Outlook 跨平台會議\\, 重要',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'),
    });

    const source = api.fetchReadOnlySourceEvents(true);
    assert.equal(source.errors.length, 0);
    assert.equal(source.events.length, 2);
    assert.equal(source.events[0].readonly, true);
    assert.equal(source.events[1].title, 'Outlook 跨平台會議, 重要');
    assert.equal(source.events[1].source_type, 'external_ics');
  });

  it('doGet ?format=ics 應輸出標準 RFC 5545 .ics 並正確標記 STATUS:CANCELLED', () => {
    api.updateSystemConfig({ mutation_mode: 'append_tombstone' }, 'Owner_Main');
    const orig = api.createVirtualEvent(
      {
        title: '測試行程, 含逗號',
        start_iso: hoursFromNow(12),
        end_iso: hoursFromNow(13),
      },
      'AI_Agent'
    );
    api.rescheduleVirtualEvent(
      {
        event_id: orig.event.event_id,
        title: '測試行程（新版）',
        start_iso: hoursFromNow(14),
        end_iso: hoursFromNow(15),
      },
      'AI_Agent'
    );

    const out = api.doGet({ parameter: { format: 'ics', key: readonlyKey } });
    assert.equal(out.getMimeType(), 'text/calendar');
    const ics = out.getContent();

    assert.ok(ics.includes('BEGIN:VCALENDAR'));
    assert.ok(ics.includes('PRODID:-//Aeonics//Controlled Virtual Calendar Gateway//EN'));
    assert.ok(ics.includes('SUMMARY:[CANCELLED] 測試行程\\, 含逗號'));
    assert.ok(ics.includes('STATUS:CANCELLED'));
    assert.ok(ics.includes('TRANSP:TRANSPARENT'));
    assert.ok(ics.includes('SEQUENCE:2'));
    assert.ok(ics.includes('SUMMARY:測試行程（新版）'));
    assert.ok(ics.includes('END:VCALENDAR'));
  });

  it('doPost JSON API 應嚴格執行 RBAC（readonly 拒寫、contributor 拒刪、owner 可刪）', () => {
    const postJson = (bodyObj) =>
      JSON.parse(
        api.doPost({ postData: { contents: JSON.stringify(bodyObj) } }).getContent()
      );

    // readonly 嘗試建事件 -> 403
    const roCreate = postJson({
      key: readonlyKey,
      action: 'create_event',
      payload: {
        title: '越權寫入',
        start_iso: hoursFromNow(6),
        end_iso: hoursFromNow(7),
      },
    });
    assert.equal(roCreate.ok, false);
    assert.equal(roCreate.status, 403);

    // contributor 建事件 -> 200
    const ctCreate = postJson({
      key: contribKey,
      action: 'create_event',
      payload: {
        title: 'AI 建立行程',
        start_iso: hoursFromNow(6),
        end_iso: hoursFromNow(7),
      },
    });
    assert.equal(ctCreate.ok, true);
    const createdId = ctCreate.event.event_id;

    // append_tombstone 下 contributor 嘗試刪除 -> 403
    api.updateSystemConfig({ mutation_mode: 'append_tombstone' }, 'Owner_Main');
    const ctDel = postJson({
      key: contribKey,
      action: 'delete_event',
      payload: { event_id: createdId },
    });
    assert.equal(ctDel.ok, false);
    assert.equal(ctDel.status, 403);

    // owner 刪除 -> 200
    const owDel = postJson({
      key: ownerKey,
      action: 'delete_event',
      payload: { event_id: createdId },
    });
    assert.equal(owDel.ok, true);
    assert.equal(owDel.deleted, true);
  });

  it('direct_write 模式應允許原地修改與協作者直刪，同時維持原始日曆絕對唯讀', () => {
    api.updateSystemConfig({ mutation_mode: 'direct_write' }, 'Owner_Main');

    const postJson = (bodyObj) =>
      JSON.parse(
        api.doPost({ postData: { contents: JSON.stringify(bodyObj) } }).getContent()
      );

    const created = postJson({
      key: contribKey,
      action: 'create_event',
      payload: {
        title: '直改測試會議',
        start_iso: hoursFromNow(10),
        end_iso: hoursFromNow(11),
      },
    });
    assert.equal(created.ok, true);
    const id = created.event.event_id;

    // 原地更新：不產生 [CANCELLED] 舊列
    const updated = postJson({
      key: contribKey,
      action: 'reschedule_event',
      payload: {
        event_id: id,
        title: '直改測試會議（已更新）',
        start_iso: hoursFromNow(12),
        end_iso: hoursFromNow(13),
      },
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.mode, 'direct_write');
    assert.equal(updated.event.event_id, id);
    assert.equal(updated.event.title, '直改測試會議（已更新）');
    assert.equal(api.listActiveVirtualEvents(true).length, 1);

    // direct_write 下 contributor 可直接刪除虛擬行程
    const ctDel = postJson({
      key: contribKey,
      action: 'delete_event',
      payload: { event_id: id },
    });
    assert.equal(ctDel.ok, true);
    assert.equal(ctDel.deleted, true);
    assert.equal(api.listActiveVirtualEvents(true).length, 0);

    // 但原始來源事件依然絕對唯讀（403）
    const srcDel = postJson({
      key: contribKey,
      action: 'delete_event',
      payload: { event_id: 'src_google_evt_001' },
    });
    assert.equal(srcDel.ok, false);
    assert.equal(srcDel.status, 403);
  });

  it('SetupHelper 應支援一鍵初始化、列出日曆 ID、產生三把金鑰與完整 .ics 訂閱網址', () => {
    const step1 = api.setupStep1_Init('mock-spreadsheet-id-001');
    assert.equal(step1.init.spreadsheetId, 'mock-spreadsheet-id-001');
    assert.equal(step1.trigger.alreadyExists, false);

    env.calendars.set('primary@gmail.com', {
      getName: () => '個人主日曆',
      isOwnedByMe: () => true,
      getEvents: () => [],
    });
    env.calendars.set('team@group.calendar.google.com', {
      getName: () => '團隊共用日曆',
      isOwnedByMe: () => false,
      getEvents: () => [],
    });

    const calList = api.setupStep2_ListMyCalendars();
    assert.equal(calList.length, 2);
    assert.equal(calList[0].id, 'primary@gmail.com');
    assert.equal(calList[1].is_owned, false);

    const step3 = api.setupStep3_MintInitialKeys(
      'https://script.google.com/macros/s/demo-deploy/exec'
    );
    assert.equal(
      step3.web_app_url,
      'https://script.google.com/macros/s/demo-deploy/exec'
    );
    assert.match(
      step3.ics_subscribe_url,
      /^https:\/\/script\.google\.com\/macros\/s\/demo-deploy\/exec\?format=ics&key=vcg_ro_[a-f0-9]{64}$/
    );
    assert.ok(step3.ai_agent_prompt.includes('list_events'));
    assert.ok(step3.ai_agent_prompt.includes('create_event'));
    assert.ok(step3.ai_agent_prompt.includes(step3.keys.contributor.raw_key));
    assert.equal(step3.keys.readonly.role, 'readonly');
    assert.equal(step3.keys.contributor.role, 'contributor');
    assert.equal(step3.keys.owner.role, 'owner');

    // 用剛產出的 readonly 金鑰直接打 doGet ?format=ics 應成功輸出 iCalendar
    const icsResp = api.doGet({
      parameter: { format: 'ics', key: step3.keys.readonly.raw_key },
    });
    assert.equal(icsResp.getMimeType(), 'text/calendar');
    assert.ok(icsResp.getContent().includes('BEGIN:VCALENDAR'));

    // setupShowSubscriptionInfo 絕不可洩漏雜湊或明文金鑰
    const info = api.setupShowSubscriptionInfo();
    assert.equal(info.web_app_url, 'https://script.google.com/macros/s/demo-deploy/exec');
    assert.ok(info.active_keys.length >= 6);
    const infoJson = JSON.stringify(info);
    assert.equal(infoJson.includes(step3.keys.readonly.raw_key), false);
    assert.equal(infoJson.includes(step3.keys.owner.raw_key), false);
    assert.equal(infoJson.includes('key_hash'), false);
  });
});
