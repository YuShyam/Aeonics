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
  lines.push('- 建立前先呼叫 `list_events` 查重（檢查空檔與衝突時僅以 `status === "active"` 為準，忽略 `status === "superseded"` 的 `[已取消]` 留痕紀錄）。');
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
 * 【步驟 3】一次建立三種起始金鑰（readonly / contributor / owner），
 * 並在執行記錄印出可直接貼進 Rainlendar 或其他日曆軟體的完整 .ics 訂閱網址。
 *
 * @param {string} [webAppUrl] 已部署的 /exec 網址（選填；若提供且合法會一併存進 Script Properties）
 * @returns {{web_app_url: string, ics_subscribe_url: string, keys: Object}} 建立結果與唯一一次明文金鑰
 */
function setupStep3_MintInitialKeys(webAppUrl) {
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
    throw new Error('建立起始金鑰失敗，請確認已先執行 setupStep1_Init() 初始化試算表。');
  }

  const icsUrl = execUrl + '?format=ics&key=' + roRes.key.raw_key;
  const aiAgentPrompt = buildAiAgentPrompt_(execUrl, ctRes.key.raw_key);

  // TODO(security): GAS 編輯器沒有 CLI stdout，此處僅在 Owner 手動執行初始化時透過 Logger.log 顯示唯一一次明文金鑰與 .ics 訂閱網址，絕不寫入 Audit_Log 或試算表。
  Logger.log('=== Aeonics 步驟 3：起始金鑰已建立（明文僅顯示這一次，請立刻複製保存）===');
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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    resolveWebAppExecUrl_,
    saveWebAppExecUrlIfValid: saveWebAppExecUrlIfValid_,
    saveWebAppExecUrlIfValid_,
    buildAiAgentPrompt: buildAiAgentPrompt_,
    buildAiAgentPrompt_,
    init,
    setupStep1_Init: setupStep1_Init_,
    setupStep1_Init_,
    setupStep2_ListMyCalendars: setupStep2_ListMyCalendars_,
    setupStep2_ListMyCalendars_,
    setupStep3_MintInitialKeys,
    setupShowSubscriptionInfo: setupShowSubscriptionInfo_,
    setupShowSubscriptionInfo_,
    showAiPromptTemplate,
  };
}
