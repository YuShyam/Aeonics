/**
 * @fileoverview Phase 3 FullCalendar Web UI、WebAppController RPC 橋接與前端資安靜態檢查測試。
 */

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { installGasMocks, loadPhase1Modules } = require('./gasMock.js');

function hoursFromNow(offsetHours) {
  return new Date(Date.now() + offsetHours * 3600 * 1000).toISOString();
}

describe('Phase 3: FullCalendar Web UI 與後端 RPC 橋接', () => {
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

  it('doGet 預設應回傳 WebUI HtmlService 頁面並設定 XFrameOptionsMode.DEFAULT；health 應回 JSON', () => {
    const htmlOut = api.doGet({});
    assert.equal(htmlOut.getFilename(), 'WebUI');
    assert.equal(htmlOut.getXFrameOptionsMode(), 'DEFAULT');

    const healthOut = api.doGet({ parameter: { format: 'health' } });
    assert.equal(healthOut.getMimeType(), 'application/json');
    const parsed = JSON.parse(healthOut.getContent());
    assert.equal(parsed.ok, true);
    assert.match(parsed.phase, /Phase 3/);
  });

  it('webAppDispatch bootstrap 應依金鑰角色回傳對應資料且不外洩設定給非 Owner', () => {
    const roBoot = api.webAppDispatch({ key: readonlyKey, action: 'bootstrap' });
    assert.equal(roBoot.ok, true);
    assert.equal(roBoot.role, 'readonly');
    assert.equal(roBoot.config, null);

    const owBoot = api.webAppDispatch({ key: ownerKey, action: 'bootstrap' });
    assert.equal(owBoot.ok, true);
    assert.equal(owBoot.role, 'owner');
    assert.equal(owBoot.config.read_future_days, 14);
  });

  it('webAppDispatch owner_get_admin_data 應擋掉非 Owner 且絕不回傳 key_hash', () => {
    const ctTry = api.webAppDispatch({ key: contribKey, action: 'owner_get_admin_data' });
    assert.equal(ctTry.ok, false);
    assert.equal(ctTry.status, 403);

    env.calendars.set('work@gmail.com', {
      getName: () => 'Work Calendar',
      isOwnedByMe: () => true,
      getEvents: () => [],
    });

    const owRes = api.webAppDispatch({ key: ownerKey, action: 'owner_get_admin_data' });
    assert.equal(owRes.ok, true);
    assert.equal(owRes.calendars.length, 1);
    assert.equal(owRes.keys.length, 3);
    const jsonStr = JSON.stringify(owRes);
    assert.equal(jsonStr.includes('key_hash'), false);
    assert.equal(jsonStr.includes(ownerKey), false);
  });

  it('webAppDispatch 應完整執行 Web UI 建立、拖曳改期、刪除與建立 readonly .ics 訂閱網址', () => {
    api.updateSystemConfig({ mutation_mode: 'append_tombstone' }, 'Owner_UI');
    const created = api.webAppDispatch({
      key: contribKey,
      action: 'create_event',
      payload: {
        title: 'Web UI 建立測試',
        start_iso: hoursFromNow(12),
        end_iso: hoursFromNow(13),
      },
    });
    assert.equal(created.ok, true);
    const evId = created.event.event_id;

    const moved = api.webAppDispatch({
      key: contribKey,
      action: 'reschedule_event',
      payload: {
        event_id: evId,
        start_iso: hoursFromNow(24),
        end_iso: hoursFromNow(25),
      },
    });
    assert.equal(moved.ok, true);
    assert.equal(moved.superseded_event.status, 'superseded');
    assert.equal(moved.event.parent_event_id, evId);

    // append_tombstone 下 contributor 刪除被拒，owner 可刪
    const ctDel = api.webAppDispatch({
      key: contribKey,
      action: 'delete_event',
      payload: { event_id: moved.event.event_id },
    });
    assert.equal(ctDel.ok, false);
    assert.equal(ctDel.status, 403);

    const owDel = api.webAppDispatch({
      key: ownerKey,
      action: 'delete_event',
      payload: { event_id: moved.event.event_id },
    });
    assert.equal(owDel.ok, true);

    // Owner 透過 Web UI 建立 readonly 金鑰時應自動附上可訂閱 .ics 網址
    const mintRo = api.webAppDispatch({
      key: ownerKey,
      action: 'create_key',
      payload: { key_name: 'Phone_Cal', role: 'readonly' },
    });
    assert.equal(mintRo.ok, true);
    assert.match(mintRo.ics_subscribe_url, /\?format=ics&key=vcg_ro_[a-f0-9]{64}$/);

    // Owner 透過 Web UI 建立 contributor 金鑰時應自動附上 AI Agent 一鍵接入指令
    const mintCt = api.webAppDispatch({
      key: ownerKey,
      action: 'create_key',
      payload: { key_name: 'Claude_MCP', role: 'contributor' },
    });
    assert.equal(mintCt.ok, true);
    assert.ok(mintCt.ai_agent_prompt.includes('list_events'));
    assert.ok(mintCt.ai_agent_prompt.includes('create_event'));
    assert.ok(mintCt.ai_agent_prompt.includes('reschedule_event'));
    assert.ok(mintCt.ai_agent_prompt.includes('status === "active"'));
    assert.ok(mintCt.ai_agent_prompt.includes('superseded'));
    assert.ok(mintCt.ai_agent_prompt.includes(mintCt.key.raw_key));
  });

  it('WebUI.html 資安與現代 Web 規範靜態檢核：零 XSS 危險屬性、零本地金鑰儲存、含 SRI 與 color-scheme', () => {
    const htmlPath = path.resolve(__dirname, '../src/WebUI.html');
    const html = fs.readFileSync(htmlPath, 'utf8');

    const forbiddenPatterns = [
      'innerHTML',
      'outerHTML',
      'insertAdjacentHTML',
      'document.write',
      'localStorage',
      'sessionStorage',
      'alert(',
      'confirm(',
      'prompt(',
    ];
    for (const pat of forbiddenPatterns) {
      assert.equal(html.includes(pat), false, 'WebUI.html 不可包含不安全寫法：' + pat);
    }

    assert.equal(html.includes('<meta name="color-scheme" content="light dark">'), true);
    assert.equal(html.includes('integrity="sha384-'), true);
    assert.equal(html.includes('overscroll-behavior: contain'), true);
  });

  it('首次開通精靈：init() + check_setup_status + complete_first_run_setup 完成後應永久鎖定並可直接登入', () => {
    // 獨立乾淨環境（尚未建立任何金鑰）
    const freshEnv = installGasMocks();
    const freshApi = loadPhase1Modules();
    freshApi.init('mock-spreadsheet-id-001');

    freshEnv.calendars.set('cal1@gmail.com', {
      getName: () => '主要日曆',
      isOwnedByMe: () => true,
      getEvents: () => [],
    });

    // 1. 首次檢查應回傳 setup_required: true 與日曆清單
    const statusBefore = freshApi.webAppDispatch({ action: 'check_setup_status' });
    assert.equal(statusBefore.ok, true);
    assert.equal(statusBefore.setup_required, true);
    assert.equal(statusBefore.calendars.length, 1);

    // 2. 一鍵完成開通：寫入勾選日曆、自動建立 3 把金鑰並產出 .ics 與 AI 指令
    const setupRes = freshApi.webAppDispatch({
      action: 'complete_first_run_setup',
      payload: {
        selected_calendar_ids: ['cal1@gmail.com'],
        read_future_days: 30,
        write_future_days: 14,
        mutation_mode: 'append_tombstone',
        web_app_url: 'https://script.google.com/macros/s/fresh-deploy/exec',
      },
    });
    assert.equal(setupRes.ok, true);
    assert.match(setupRes.ics_subscribe_url, /\?format=ics&key=vcg_ro_[a-f0-9]{64}$/);
    assert.ok(setupRes.ai_agent_prompt.includes('list_events'));
    assert.match(setupRes.owner_key, /^vcg_ow_[a-f0-9]{64}$/);

    // 3. 開通完成後精靈應立即鎖定：不再暴露日曆、不可重複執行
    const statusAfter = freshApi.webAppDispatch({ action: 'check_setup_status' });
    assert.equal(statusAfter.ok, true);
    assert.equal(statusAfter.setup_required, false);
    assert.equal(statusAfter.calendars, undefined);

    const retrySetup = freshApi.webAppDispatch({
      action: 'complete_first_run_setup',
      payload: { selected_calendar_ids: [] },
    });
    assert.equal(retrySetup.ok, false);
    assert.equal(retrySetup.status, 403);
    assert.equal(retrySetup.error, 'ALREADY_INITIALIZED');

    // 4. 回傳的 owner_key 應可直接通過 bootstrap 進入日曆
    const boot = freshApi.webAppDispatch({ key: setupRes.owner_key, action: 'bootstrap' });
    assert.equal(boot.ok, true);
    assert.equal(boot.role, 'owner');
    assert.deepEqual(boot.config.selected_calendar_ids, ['cal1@gmail.com']);
    assert.equal(boot.config.read_future_days, 30);
  });
});
