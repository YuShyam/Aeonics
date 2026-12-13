/**
 * @fileoverview Phase 3 Web UI 後端 RPC 橋接層（google.script.run.webAppDispatch）。
 *
 * 安全原則：
 * 1. 所有操作一律重新驗證傳入的 key（不信任前端隱藏狀態或角色聲明）。
 * 2. 嚴禁回傳 key_hash 或明文金鑰（僅於 create_key 當下回傳唯一一次 raw_key）。
 */

/**
 * 取得目前帳號所有可用的 Google 日曆清單（供 Owner 管理面板勾選）。
 *
 * @returns {Array<{id: string, name: string, is_owned: boolean}>}
 */
function listAvailableGoogleCalendars_() {
  try {
    const allCals = CalendarApp.getAllCalendars();
    const list = [];
    for (let i = 0; i < allCals.length; i++) {
      const cal = allCals[i];
      const id = cal.getId();
      list.push({
        id: id,
        name: cal.getName() || id,
        is_owned: Boolean(cal.isOwnedByMe && cal.isOwnedByMe()),
      });
    }
    return list;
  } catch (err) {
    Logger.log('[WebAppController] 取得 Google 日曆清單失敗: %s', err.message);
    return [];
  }
}

/**
 * 取得不含雜湊與明文的安全金鑰摘要清單（供 Owner 管理面板檢視與撤銷）。
 *
 * @returns {Array<{key_name: string, key_prefix: string, role: string, is_active: boolean, expires_at: string}>}
 */
function listSafeKeys_() {
  const keys = loadKeyIndex_(true);
  const safeList = [];
  for (let i = 0; i < keys.length; i++) {
    safeList.push({
      key_name: keys[i].key_name,
      key_prefix: keys[i].key_prefix,
      role: keys[i].role,
      is_active: Boolean(keys[i].is_active),
      expires_at: keys[i].expires_at || '',
    });
  }
  return safeList;
}

/**
 * 檢查是否仍處於首次開通狀態（Access_Keys 無任何金鑰且尚未鎖定首次精靈）。
 *
 * @returns {boolean} 是否允許顯示首次開通精靈
 */
function isFirstRunSetupAllowed_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED)) {
    return false;
  }
  const keys = loadKeyIndex_(true);
  return keys.length === 0;
}

/**
 * Web UI 統一 RPC 派發器（由前端 google.script.run 呼叫）。
 *
 * @param {Object} request 前端請求物件 { key, action, payload }
 * @returns {Object} 統一 JSON 回應信封
 */
function webAppDispatch(request) {
  try {
    if (!request || typeof request !== 'object' || Array.isArray(request)) {
      return buildApiEnvelope(false, 400, {
        error: 'INVALID_REQUEST',
        message: '請求格式錯誤。',
      });
    }

    const rawKey = typeof request.key === 'string' ? request.key : '';
    const action =
      typeof request.action === 'string' ? request.action.trim().toLowerCase() : '';
    const payload =
      request.payload && typeof request.payload === 'object' ? request.payload : {};

    switch (action) {
      case 'check_setup_status': {
        if (!isFirstRunSetupAllowed_()) {
          return buildApiEnvelope(true, 200, { setup_required: false });
        }
        return buildApiEnvelope(true, 200, {
          setup_required: true,
          calendars: listAvailableGoogleCalendars_(),
          web_app_url: resolveWebAppExecUrl_(),
          defaults: getSystemConfig(false),
        });
      }

      case 'complete_first_run_setup': {
        const props = PropertiesService.getScriptProperties();
        const claimLock = withScriptLock(function () {
          if (props.getProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED) || loadKeyIndex_(true).length > 0) {
            return { alreadyInitialized: true };
          }
          props.setProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED, new Date().toISOString());
          return { claimed: true };
        });

        if (!claimLock.acquired) {
          return buildApiEnvelope(false, 503, {
            error: 'LOCK_TIMEOUT',
            message: '系統忙碌中，請稍後再試。',
          });
        }
        if (claimLock.result.alreadyInitialized) {
          return buildApiEnvelope(false, 403, {
            error: 'ALREADY_INITIALIZED',
            message: '系統已完成開通，請使用 Owner 金鑰登入管理。',
          });
        }

        let keysMinted = false;
        try {
          saveWebAppExecUrlIfValid(payload.web_app_url);

          const configPatch = {};
          const allowedSetupFields = [
            'selected_calendar_ids',
            'external_ics_urls',
            'mirror_calendar_id',
            'read_past_days',
            'read_future_days',
            'write_past_days',
            'write_future_days',
            'mutation_mode',
          ];
          for (let i = 0; i < allowedSetupFields.length; i++) {
            const f = allowedSetupFields[i];
            if (payload[f] !== undefined) {
              configPatch[f] = payload[f];
            }
          }

          let cfgRes = null;
          if (Object.keys(configPatch).length > 0) {
            cfgRes = updateSystemConfig(configPatch, 'FIRST_RUN_WIZARD');
            if (!cfgRes.ok) {
              props.deleteProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED);
              return cfgRes;
            }
          }

          const roRes = createAccessKey('Rainlendar_ICS', ROLES.READONLY, '', 'FIRST_RUN_WIZARD');
          const ctRes = createAccessKey('AI_Agent_Main', ROLES.CONTRIBUTOR, '', 'FIRST_RUN_WIZARD');
          const owRes = createAccessKey('Owner_Admin', ROLES.OWNER, '', 'FIRST_RUN_WIZARD');
          if (!roRes.ok || !ctRes.ok || !owRes.ok) {
            throw new Error('建立起始金鑰失敗');
          }
          keysMinted = true;

          const execUrl = resolveWebAppExecUrl_(payload.web_app_url);
          const icsUrl = execUrl + '?format=ics&key=' + roRes.key.raw_key;
          const aiAgentPrompt = buildAiAgentPrompt(execUrl, ctRes.key.raw_key);

          return buildApiEnvelope(true, 200, {
            web_app_url: execUrl,
            ics_subscribe_url: icsUrl,
            ai_agent_prompt: aiAgentPrompt,
            owner_key: owRes.key.raw_key,
            warnings: (cfgRes && cfgRes.warnings) || [],
          });
        } catch (setupErr) {
          if (!keysMinted) {
            props.deleteProperty(SCRIPT_PROP_KEYS.FIRST_RUN_LOCKED);
          }
          throw setupErr;
        }
      }

      case 'bootstrap': {
        const auth = verifyAccessKey(rawKey, ROLES.READONLY, 'WEB');
        if (!auth.ok) return auth;

        const view = getAggregatedCalendarView(Boolean(payload.force_refresh));
        return buildApiEnvelope(true, 200, {
          role: auth.role,
          key_name: auth.key_name,
          key_prefix: auth.key_prefix,
          web_app_url: resolveWebAppExecUrl_(),
          view: view,
          config: auth.role === ROLES.OWNER ? getSystemConfig(false) : null,
        });
      }

      case 'list_events': {
        const auth = verifyAccessKey(rawKey, ROLES.READONLY, 'WEB');
        if (!auth.ok) return auth;
        return buildApiEnvelope(true, 200, {
          view: getAggregatedCalendarView(Boolean(payload.force_refresh)),
        });
      }

      case 'create_event': {
        const auth = verifyAccessKey(rawKey, ROLES.CONTRIBUTOR, 'WEB');
        if (!auth.ok) return auth;
        return createVirtualEvent(payload, auth.key_name);
      }

      case 'reschedule_event': {
        const auth = verifyAccessKey(rawKey, ROLES.CONTRIBUTOR, 'WEB');
        if (!auth.ok) return auth;
        return rescheduleVirtualEvent(payload, auth.key_name);
      }

      case 'delete_event': {
        const config = getSystemConfig(false);
        const requiredRole =
          config.mutation_mode === MUTATION_MODES.DIRECT_WRITE
            ? ROLES.CONTRIBUTOR
            : ROLES.OWNER;
        const auth = verifyAccessKey(rawKey, requiredRole, 'WEB');
        if (!auth.ok) return auth;
        return deleteVirtualEvent(payload.event_id, auth.key_name, auth.role);
      }

      case 'owner_get_admin_data': {
        const auth = verifyAccessKey(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const cfg = getSystemConfig(true);
        const execUrl = resolveWebAppExecUrl_();
        return buildApiEnvelope(true, 200, {
          config: cfg,
          calendars: listAvailableGoogleCalendars_(),
          keys: listSafeKeys_(),
          web_app_url: execUrl,
          ics_url_template: execUrl + '?format=ics&key=<貼上你的_readonly_金鑰>',
          ai_agent_prompt_template: buildAiAgentPrompt(execUrl, '<貼上你的_contributor_金鑰>', cfg),
        });
      }

      case 'update_config': {
        const auth = verifyAccessKey(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const res = updateSystemConfig(payload, auth.key_name);
        if (res.ok && res.config) {
          const execUrl = resolveWebAppExecUrl_();
          res.ics_url_template = execUrl + '?format=ics&key=<貼上你的_readonly_金鑰>';
          res.ai_agent_prompt_template = buildAiAgentPrompt(
            execUrl,
            '<貼上你的_contributor_金鑰>',
            res.config
          );
        }
        return res;
      }

      case 'create_key': {
        const auth = verifyAccessKey(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        const res = createAccessKey(
          payload.key_name,
          payload.role,
          payload.expires_at,
          auth.key_name
        );
        if (res.ok && res.key) {
          if (res.key.role === ROLES.READONLY) {
            res.ics_subscribe_url =
              resolveWebAppExecUrl_() + '?format=ics&key=' + res.key.raw_key;
          } else if (res.key.role === ROLES.CONTRIBUTOR) {
            res.ai_agent_prompt = buildAiAgentPrompt(null, res.key.raw_key);
          }
        }
        return res;
      }

      case 'revoke_key': {
        const auth = verifyAccessKey(rawKey, ROLES.OWNER, 'WEB');
        if (!auth.ok) return auth;
        return revokeAccessKey(payload.target, auth.key_name);
      }

      default:
        return buildApiEnvelope(false, 400, {
          error: 'UNKNOWN_ACTION',
          message: '不支援的 Web UI 操作：' + (action || '(空)'),
        });
    }
  } catch (err) {
    Logger.log('[WebAppController] webAppDispatch 未預期錯誤: %s', err.message);
    return buildApiEnvelope(false, 500, {
      error: 'INTERNAL_ERROR',
      message: '伺服器發生錯誤，請稍後再試。',
    });
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    listAvailableGoogleCalendars_,
    listSafeKeys_,
    isFirstRunSetupAllowed_,
    webAppDispatch,
  };
}
