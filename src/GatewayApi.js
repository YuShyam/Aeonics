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

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getAggregatedCalendarView: getAggregatedCalendarView_,
    getAggregatedCalendarView_,
    doGet,
    doPost,
  };
}
