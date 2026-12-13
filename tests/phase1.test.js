/**
 * @fileoverview Phase 1 核心功能與資安防護單元測試（使用 Node.js 內建 node:test）。
 */

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { installGasMocks, loadPhase1Modules } = require('./gasMock.js');

describe('Phase 1: 資料層、設定、稽核與高強度金鑰驗證', () => {
  let env;
  let api;

  beforeEach(() => {
    env = installGasMocks();
    api = loadPhase1Modules();
  });

  it('initializeGateway 應冪等建立 5 張工作表、預設設定與 256-bit Pepper', () => {
    const first = api.initializeGateway('mock-spreadsheet-id-001');
    assert.equal(first.createdSheets.length, 5);
    assert.equal(first.seededConfigCount, Object.keys(api.DEFAULT_CONFIG).length);
    assert.equal(first.pepperCreated, true);

    const pepper = env.propsStore.get(api.SCRIPT_PROP_KEYS.KEY_PEPPER);
    assert.equal(pepper.length, 64);

    // 二次執行應為冪等：不重複建表、不覆蓋 Pepper
    const second = api.initializeGateway('mock-spreadsheet-id-001');
    assert.equal(second.createdSheets.length, 0);
    assert.equal(second.seededConfigCount, 0);
    assert.equal(second.pepperCreated, false);
    assert.equal(env.propsStore.get(api.SCRIPT_PROP_KEYS.KEY_PEPPER), pepper);
  });

  it('ConfigService 應強制白名單驗證、四象限窗口（含 "all"）、修改模式與警示訊息', () => {
    api.initializeGateway('mock-spreadsheet-id-001');

    // 非法設定鍵應被拒
    const badKey = api.updateSystemConfig({ unknown_key: 123 }, 'Owner_Test');
    assert.equal(badKey.ok, false);
    assert.equal(badKey.status, 400);

    // 超過 365 天（且非 -1/all）應被拒
    const overLimit = api.updateSystemConfig({ write_future_days: 366 }, 'Owner_Test');
    assert.equal(overLimit.ok, false);
    assert.equal(overLimit.status, 400);

    // 未來天數不得為 0
    const zeroFuture = api.updateSystemConfig({ read_future_days: 0 }, 'Owner_Test');
    assert.equal(zeroFuture.ok, false);

    // 非法 mutation_mode 應被拒
    const badMode = api.updateSystemConfig({ mutation_mode: 'invalid_mode' }, 'Owner_Test');
    assert.equal(badMode.ok, false);

    // audit_keep_rows >= audit_max_rows 應被拒
    const badAudit = api.updateSystemConfig(
      { audit_max_rows: 2000, audit_keep_rows: 2000 },
      'Owner_Test'
    );
    assert.equal(badAudit.ok, false);

    // 合法更新：盲約（讀 7 天、寫 30 天）、補登過去 7 天、讀取全部過去（all -> -1）
    const okRes = api.updateSystemConfig(
      {
        selected_calendar_ids: ['cal_a@group.calendar.google.com', 'cal_b@gmail.com'],
        read_past_days: 'all',
        read_future_days: 7,
        write_past_days: 7,
        write_future_days: 30,
        mutation_mode: 'direct_write',
      },
      'Owner_Test'
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.config.read_past_days, -1);
    assert.equal(okRes.config.read_future_days, 7);
    assert.equal(okRes.config.write_past_days, 7);
    assert.equal(okRes.config.write_future_days, 30);
    assert.equal(okRes.config.mutation_mode, 'direct_write');
    assert.deepEqual(okRes.config.selected_calendar_ids, [
      'cal_a@group.calendar.google.com',
      'cal_b@gmail.com',
    ]);
    // 應同時觸發長天數/all 警告與盲約警告
    assert.equal(okRes.warnings.length, 2);

    const reloaded = api.getSystemConfig(true);
    assert.equal(reloaded.read_past_days, -1);
    assert.equal(reloaded.write_future_days, 30);
    assert.equal(reloaded.mutation_mode, 'direct_write');

    // 容錯解析：模擬試算表手動輸入未加雙引號的 [id1, id2]
    const cfgSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.SYSTEM_CONFIG);
    cfgSheet.getRange(2, 2).setValue('[unquoted_a@gmail.com, unquoted_b@group.calendar.google.com]');
    const forgiving = api.getSystemConfig(true);
    assert.deepEqual(forgiving.selected_calendar_ids, [
      'unquoted_a@gmail.com',
      'unquoted_b@group.calendar.google.com',
    ]);

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    assert.equal(auditSheet.getLastRow(), 2); // 表頭 + 1 筆 CONFIG_UPDATED
  });

  it('AuthService 應以 HMAC-SHA-512 + Pepper 雜湊儲存金鑰，Sheet 絕不出現明文', () => {
    api.initializeGateway('mock-spreadsheet-id-001');

    const created = api.createAccessKey('AI_Agent_Main', 'contributor', '', 'Owner_Init');
    assert.equal(created.ok, true);
    assert.match(created.key.raw_key, /^vcg_ct_[a-f0-9]{64}$/);

    // 確認 Sheet 內完全不含明文金鑰
    const keySheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.ACCESS_KEYS);
    const storedRow = keySheet.getRange(2, 1, 1, 7).getValues()[0];
    assert.equal(storedRow[0], 'AI_Agent_Main');
    assert.equal(storedRow[1].length, 128); // HMAC-SHA-512 = 128 hex
    assert.notEqual(storedRow[1], created.key.raw_key);
    assert.equal(storedRow[2], created.key.raw_key.slice(0, 11));

    // 確認 Audit_Log 內也不含明文金鑰
    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const auditRowStr = JSON.stringify(auditSheet.getRange(2, 1, 1, 9).getValues()[0]);
    assert.equal(auditRowStr.includes(created.key.raw_key), false);
  });

  it('AuthService 應正確執行角色權限邊界、立即撤銷與到期失效', () => {
    api.initializeGateway('mock-spreadsheet-id-001');

    const ro = api.createAccessKey('Rainlendar', 'readonly', '', 'Owner');
    const ct = api.createAccessKey('AI_Agent', 'contributor', '', 'Owner');
    const expired = api.createAccessKey('Old_Key', 'owner', '2020-01-01T00:00:00Z', 'Owner');

    // readonly 讀 OK，寫入應被拒（403）
    const roRead = api.verifyAccessKey(ro.key.raw_key, api.ROLES.READONLY, 'ICS');
    assert.equal(roRead.ok, true);
    assert.equal(roRead.role, 'readonly');

    const roWrite = api.verifyAccessKey(ro.key.raw_key, api.ROLES.CONTRIBUTOR, 'API');
    assert.equal(roWrite.ok, false);
    assert.equal(roWrite.status, 403);
    assert.equal(roWrite.error, 'FORBIDDEN');

    // contributor 可寫，不可執行 owner 管理
    assert.equal(api.verifyAccessKey(ct.key.raw_key, api.ROLES.CONTRIBUTOR, 'API').ok, true);
    assert.equal(api.verifyAccessKey(ct.key.raw_key, api.ROLES.OWNER, 'WEB').status, 403);

    // 過期金鑰應被拒（401 KEY_EXPIRED）
    const expRes = api.verifyAccessKey(expired.key.raw_key, api.ROLES.READONLY, 'WEB');
    assert.equal(expRes.ok, false);
    assert.equal(expRes.error, 'KEY_EXPIRED');

    // 立即撤銷後應馬上失效（無須等待 4 分鐘快取過期）
    const revRes = api.revokeAccessKey('AI_Agent', 'Owner');
    assert.equal(revRes.ok, true);
    const afterRevoke = api.verifyAccessKey(ct.key.raw_key, api.ROLES.CONTRIBUTOR, 'API');
    assert.equal(afterRevoke.ok, false);
    assert.equal(afterRevoke.error, 'KEY_REVOKED');
  });

  it('onGatewaySheetEdit 應在手動編輯 Access_Keys 時立即清除快取', () => {
    api.initializeGateway('mock-spreadsheet-id-001');
    const ro = api.createAccessKey('Sub_1', 'readonly', '', 'Owner');

    // 先讀取以預熱快取
    assert.equal(api.verifyAccessKey(ro.key.raw_key, api.ROLES.READONLY, 'ICS').ok, true);
    assert.notEqual(api.cacheGetJson(api.CACHE_KEYS.KEYS), null);

    // 模擬管理者在 Sheet 手動將 is_active 改為 FALSE 並觸發 onEdit
    const keySheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.ACCESS_KEYS);
    keySheet.getRange(2, 5).setValue(false);
    api.onGatewaySheetEdit({ range: keySheet.getRange(2, 5) });

    // 快取應已被清空，立即驗證失敗
    assert.equal(api.cacheGetJson(api.CACHE_KEYS.KEYS), null);
    const verifyAfterManualEdit = api.verifyAccessKey(ro.key.raw_key, api.ROLES.READONLY, 'ICS');
    assert.equal(verifyAfterManualEdit.ok, false);
    assert.equal(verifyAfterManualEdit.error, 'KEY_REVOKED');
  });

  it('Fail-Closed：缺失 Pepper 時必須拒絕驗證，絕不使用預設密鑰', () => {
    api.initializeGateway('mock-spreadsheet-id-001');
    env.propsStore.delete(api.SCRIPT_PROP_KEYS.KEY_PEPPER);

    assert.throws(() => {
      api.verifyAccessKey('vcg_ow_' + 'a'.repeat(64), api.ROLES.OWNER, 'WEB');
    }, /VCG_KEY_PEPPER/);
  });

  it('AuditService 去敏保護與公式注入消毒應正常運作', () => {
    api.initializeGateway('mock-spreadsheet-id-001');
    const fakeKey = 'vcg_ow_' + 'f'.repeat(64);

    api.writeAuditLog({
      actor_key_name: '=CMD()',
      action_type: api.AUDIT_ACTIONS.AUTH_FAILED,
      before_snapshot: { raw_key: fakeKey, note: 'leak ' + fakeKey },
      result_status: api.AUDIT_STATUS.BLOCKED,
      remark: '+malicious ' + fakeKey,
    });

    const auditSheet = env.spreadsheet.getSheetByName(api.SHEET_NAMES.AUDIT_LOG);
    const row = auditSheet.getRange(2, 1, 1, 9).getValues()[0];
    assert.equal(row[2], "'=CMD()"); // 公式注入被消毒
    assert.equal(row[5].includes(fakeKey), false); // 快照內金鑰被遮罩
    assert.equal(row[5].includes('[REDACTED]'), true);
    assert.equal(row[8].startsWith("'+malicious"), true);
    assert.equal(row[8].includes(fakeKey), false);
  });

  it('AuthService 應在連續驗證失敗超過上限時觸發 429 RATE_LIMITED', () => {
    api.initializeGateway('mock-spreadsheet-id-001');
    const badKey = 'vcg_ro_' + '0'.repeat(64);

    for (let i = 0; i < api.CACHE_LIMITS.AUTH_FAIL_MAX_PER_MIN; i++) {
      const r = api.verifyAccessKey(badKey, api.ROLES.READONLY, 'API');
      assert.equal(r.status, 401);
    }

    const blocked = api.verifyAccessKey(badKey, api.ROLES.READONLY, 'API');
    assert.equal(blocked.ok, false);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.error, 'RATE_LIMITED');
  });

  it('installOnEditTrigger 應為冪等安裝，不重複建立觸發器', () => {
    api.initializeGateway('mock-spreadsheet-id-001');
    const r1 = api.installOnEditTrigger();
    const r2 = api.installOnEditTrigger();
    assert.equal(r1.installed, true);
    assert.equal(r2.installed, false);
    assert.equal(r2.alreadyExists, true);
    assert.equal(env.triggers.length, 1);
  });
});
