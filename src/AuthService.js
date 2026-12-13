/**
 * @fileoverview 金鑰生成、HMAC-SHA-512 + Pepper 雜湊驗證、即時撤銷與速率保護服務。
 *
 * 安全設計原則：
 * 1. 金鑰採 >=256-bit 高熵隨機產生，明文僅於建立當下回傳一次，Sheet 只存 HMAC-SHA-512。
 * 2. Pepper 僅存於 Script Properties，缺失時 Fail-Closed 拒絕驗證（絕不使用硬編碼預設值）。
 * 3. 雜湊比對全程採固定時間（Constant-Time）比較，且掃描全部啟用索引不提前中斷。
 * 4. 驗證失敗一律記錄 AUTH_FAILED（不含明文金鑰）並套用每分鐘失敗速率保護。
 */

/**
 * 取得 Script Properties 中的 KEY_PEPPER（Fail-Closed）。
 *
 * @returns {string} 64-hex Pepper 秘密值
 * @throws {Error} Pepper 缺失或長度不足時拒絕運作
 */
function getRequiredPepper_() {
  const pepper = PropertiesService.getScriptProperties().getProperty(
    SCRIPT_PROP_KEYS.KEY_PEPPER
  );
  if (!pepper || pepper.length < 64) {
    throw new Error(
      '系統未完成金鑰 Pepper 初始化（VCG_KEY_PEPPER 缺失），拒絕驗證請求。請先執行 initializeGateway()。'
    );
  }
  return pepper;
}

/**
 * 產生 256-bit（64 hex 字元）高熵隨機字串。
 * 結合多組 UUIDv4 與 SHA-512 混洗後取前 64 hex，避免使用不安全的 Math.random()。
 *
 * @returns {string} 64 字元小寫十六進位隨機字串
 */
function generateHighEntropyTokenHex_() {
  const entropyInput = [
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    Utilities.getUuid(),
    String(Date.now()),
  ].join('|');

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_512,
    entropyInput,
    Utilities.Charset.UTF_8
  );
  return bytesToHex_(digest).slice(0, 64);
}

/**
 * 使用 HMAC-SHA-512(pepper, rawKey) 計算金鑰雜湊值（128 hex 字元）。
 *
 * @param {string} rawKey 原始明文金鑰
 * @returns {string} 小寫十六進位 HMAC-SHA-512 雜湊值
 */
function computeKeyHmac_(rawKey) {
  if (typeof rawKey !== 'string' || rawKey.length === 0) {
    throw new Error('無效的金鑰輸入');
  }
  const pepper = getRequiredPepper_();
  const sigBytes = Utilities.computeHmacSignature(
    Utilities.MacAlgorithm.HMAC_SHA_512,
    rawKey,
    pepper,
    Utilities.Charset.UTF_8
  );
  return bytesToHex_(sigBytes);
}

/**
 * 固定時間字串比對（Constant-Time Comparison），防止時序側信道攻擊。
 *
 * @param {string} a 字串 A
 * @param {string} b 字串 B
 * @returns {boolean} 兩字串是否完全相等
 */
function constantTimeEqual_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const lenA = a.length;
  const lenB = b.length;
  const maxLen = Math.max(lenA, lenB);
  let diff = lenA ^ lenB;

  for (let i = 0; i < maxLen; i++) {
    const codeA = i < lenA ? a.charCodeAt(i) : 0;
    const codeB = i < lenB ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }

  return diff === 0;
}

/**
 * 檢查並遞增認證失敗速率計數器（依來源通道分桶，每分鐘滑動視窗）。
 *
 * @param {string} bucketKey 來源通道識別（如 API / WEB / ICS）
 * @returns {{blocked: boolean, count: number}} 速率檢查結果
 */
function checkAuthRateLimit_(bucketKey) {
  const safeBucket = String(bucketKey || 'GLOBAL').replace(/[^A-Za-z0-9_]/g, '').slice(0, 16);
  const minuteSlice = Math.floor(Date.now() / 60000);
  const cacheKey = CACHE_KEYS.AUTH_FAIL_PREFIX + safeBucket + '_' + minuteSlice;
  const current = cacheGetJson_(cacheKey);
  const count = typeof current === 'number' ? current : 0;
  return {
    blocked: count >= CACHE_LIMITS.AUTH_FAIL_MAX_PER_MIN,
    count: count,
    cacheKey: cacheKey,
  };
}

/**
 * 遞增認證失敗次數。
 *
 * @param {string} cacheKey 速率計數快取鍵
 * @param {number} currentCount 目前計數
 */
function incrementAuthFailCount_(cacheKey, currentCount) {
  cachePutJson_(cacheKey, currentCount + 1, CACHE_LIMITS.AUTH_FAIL_WINDOW_SEC + 10);
}

/**
 * 讀取 Access_Keys 雜湊索引表（優先命中 CacheService，TTL 4 分鐘）。
 *
 * @param {boolean} [forceRefresh=false] 是否強制重讀 Sheet
 * @returns {Array<{key_name: string, key_hash: string, key_prefix: string, role: string, is_active: boolean, expires_at: string}>} 金鑰記錄陣列
 */
function loadKeyIndex_(forceRefresh) {
  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.KEYS);
    if (Array.isArray(cached)) {
      return cached;
    }
  }

  const ss = getGatewaySpreadsheet_();
  const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
  if (!sheet) {
    throw new Error('找不到 Access_Keys 工作表，請先執行 initializeGateway()。');
  }

  const records = [];
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
    for (let i = 0; i < rows.length; i++) {
      const keyHash = String(rows[i][1] || '').trim().toLowerCase();
      if (!keyHash) {
        continue;
      }
      const rawActive = rows[i][4];
      const isActive = rawActive === true || String(rawActive).toUpperCase() === 'TRUE';
      records.push({
        key_name: String(rows[i][0] || '').trim(),
        key_hash: keyHash,
        key_prefix: String(rows[i][2] || '').trim(),
        role: String(rows[i][3] || '').trim().toLowerCase(),
        is_active: isActive,
        expires_at: String(rows[i][5] || '').trim(),
      });
    }
  }

  cachePutJson_(CACHE_KEYS.KEYS, records, CACHE_LIMITS.KEYS_TTL_SEC);
  return records;
}

/**
 * 建立一組新的高強度存取金鑰並寫入 Access_Keys（僅存雜湊，明文僅回傳一次）。
 *
 * @param {string} keyName 金鑰用途名稱（例：AI_Agent_Main）
 * @param {string} role 角色權限（readonly / contributor / owner）
 * @param {string} [expiresAtIso=''] 到期日 ISO 字串（選填）
 * @param {string} [actorKeyName='OWNER_SETUP'] 建立者名稱
 * @returns {{ok: boolean, status: number, key?: Object, error?: string}} 建立結果（含唯一一次明文 raw_key）
 */
function createAccessKey_(keyName, role, expiresAtIso, actorKeyName) {
  const cleanName = typeof keyName === 'string' ? keyName.trim() : '';
  const cleanRole = typeof role === 'string' ? role.trim().toLowerCase() : '';

  if (!cleanName || cleanName.length > 64) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_KEY_NAME',
      message: 'key_name 必須為 1~64 字元的非空字串。',
    });
  }

  if (!ROLE_PREFIX_MAP[cleanRole]) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_ROLE',
      message: 'role 必須為 readonly、contributor 或 owner。',
    });
  }

  let cleanExpires = '';
  if (expiresAtIso && String(expiresAtIso).trim().length > 0) {
    const parsedDate = new Date(expiresAtIso);
    if (isNaN(parsedDate.getTime())) {
      return buildApiEnvelope_(false, 400, {
        error: 'INVALID_EXPIRES_AT',
        message: 'expires_at 必須為合法的 ISO-8601 時間格式。',
      });
    }
    cleanExpires = parsedDate.toISOString();
  }

  const rawKey = 'vcg_' + ROLE_PREFIX_MAP[cleanRole] + '_' + generateHighEntropyTokenHex_();
  const keyHash = computeKeyHmac_(rawKey);
  const keyPrefix = rawKey.slice(0, 11); // 例：vcg_ro_a1b2
  const nowIso = new Date().toISOString();
  const actor = actorKeyName || 'OWNER_SETUP';

  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
    if (!sheet) {
      throw new Error('找不到 Access_Keys 工作表，請先執行 initializeGateway()。');
    }

    const row = [
      sanitizeSheetText_(cleanName),
      keyHash,
      keyPrefix,
      cleanRole,
      true,
      cleanExpires,
      nowIso,
    ];
    sheet.getRange(sheet.getLastRow() + 1, 1, 1, 7).setValues([row]);
    if (typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    cacheRemove_(CACHE_KEYS.KEYS);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.KEY_CREATED,
      after_snapshot: {
        key_name: cleanName,
        key_prefix: keyPrefix,
        role: cleanRole,
        expires_at: cleanExpires,
      },
      result_status: AUDIT_STATUS.SUCCESS,
      remark: '已建立新金鑰（明文僅於建立當下回傳一次）',
    });

    return {
      key_name: cleanName,
      raw_key: rawKey,
      key_prefix: keyPrefix,
      role: cleanRole,
      expires_at: cleanExpires,
      created_at: nowIso,
    };
  });

  if (!lockOutcome.acquired) {
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  return buildApiEnvelope_(true, 200, { key: lockOutcome.result });
}

/**
 * 立即撤銷指定金鑰（將 is_active 設為 FALSE 並立刻清除快取）。
 *
 * @param {string} keyNameOrPrefix 金鑰名稱或 key_prefix
 * @param {string} [actorKeyName='OWNER'] 執行撤銷之操作者
 * @returns {{ok: boolean, status: number, revoked_count?: number, error?: string}} 撤銷結果
 */
function revokeAccessKey_(keyNameOrPrefix, actorKeyName) {
  const target = typeof keyNameOrPrefix === 'string' ? keyNameOrPrefix.trim() : '';
  if (!target) {
    return buildApiEnvelope_(false, 400, {
      error: 'INVALID_TARGET',
      message: '請提供欲撤銷的 key_name 或 key_prefix。',
    });
  }

  const actor = actorKeyName || 'OWNER';
  const lockOutcome = withScriptLock_(function () {
    const ss = getGatewaySpreadsheet_();
    const sheet = ss.getSheetByName(SHEET_NAMES.ACCESS_KEYS);
    const lastRow = sheet.getLastRow();
    let revokedCount = 0;

    if (lastRow > 1) {
      const rows = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
      for (let i = 0; i < rows.length; i++) {
        const name = String(rows[i][0] || '').trim();
        const prefix = String(rows[i][2] || '').trim();
        const isActive = rows[i][4] === true || String(rows[i][4]).toUpperCase() === 'TRUE';

        if (isActive && (name === target || prefix === target)) {
          sheet.getRange(i + 2, 5).setValue(false);
          revokedCount++;
        }
      }
    }

    if (revokedCount > 0 && typeof SpreadsheetApp.flush === 'function') {
      SpreadsheetApp.flush();
    }
    cacheRemove_(CACHE_KEYS.KEYS);

    writeAuditLog_({
      actor_key_name: actor,
      action_type: AUDIT_ACTIONS.KEY_REVOKED,
      after_snapshot: { target: target, revoked_count: revokedCount },
      result_status: revokedCount > 0 ? AUDIT_STATUS.SUCCESS : AUDIT_STATUS.BLOCKED,
      remark: revokedCount > 0 ? '已立即撤銷金鑰並清除快取' : '查無符合的啟用中金鑰',
    });

    return revokedCount;
  });

  if (!lockOutcome.acquired) {
    return buildApiEnvelope_(false, 503, {
      error: 'LOCK_TIMEOUT',
      message: '系統忙碌中，請稍後再試。',
    });
  }

  if (lockOutcome.result === 0) {
    return buildApiEnvelope_(false, 404, {
      error: 'KEY_NOT_FOUND',
      message: '找不到符合條件的啟用中金鑰。',
    });
  }

  return buildApiEnvelope_(true, 200, { revoked_count: lockOutcome.result });
}

/**
 * 驗證請求金鑰與最低角色權限（含速率限制、固定時間比對、到期與撤銷檢查）。
 *
 * @param {string} rawKey 外部傳入的明文金鑰
 * @param {string} [requiredRole=ROLES.READONLY] 所需最低角色（readonly / contributor / owner）
 * @param {string} [sourceChannel='API'] 來源通道（ICS / API / WEB）
 * @returns {{ok: boolean, status: number, key_name?: string, role?: string, key_prefix?: string, error?: string, message?: string}} 驗證結果信封
 */
function verifyAccessKey_(rawKey, requiredRole, sourceChannel) {
  const channel = sourceChannel || 'API';
  const minRole = requiredRole || ROLES.READONLY;
  const minRank = ROLE_RANK[minRole] || ROLE_RANK[ROLES.OWNER];

  const rateState = checkAuthRateLimit_(channel);
  if (rateState.blocked) {
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '認證失敗次數過多，已觸發每分鐘速率限制',
    });
    return buildApiEnvelope_(false, 429, {
      error: 'RATE_LIMITED',
      message: '驗證失敗次數過多，請稍後再試。',
    });
  }

  if (typeof rawKey !== 'string' || rawKey.trim().length < 20) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '缺少金鑰或格式不符',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'UNAUTHORIZED',
      message: '金鑰無效。',
    });
  }

  const computedHash = computeKeyHmac_(rawKey.trim());
  const keyIndex = loadKeyIndex_(false);

  // 全掃描固定時間比對，不因提早命中而中斷
  let matched = null;
  for (let i = 0; i < keyIndex.length; i++) {
    if (constantTimeEqual_(computedHash, keyIndex[i].key_hash)) {
      matched = keyIndex[i];
    }
  }

  if (!matched) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '金鑰比對失敗',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'UNAUTHORIZED',
      message: '金鑰無效。',
    });
  }

  if (!matched.is_active) {
    incrementAuthFailCount_(rateState.cacheKey, rateState.count);
    writeAuditLog_({
      actor_key_name: matched.key_name || channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark: '金鑰已被撤銷（prefix: ' + matched.key_prefix + '）',
    });
    return buildApiEnvelope_(false, 401, {
      error: 'KEY_REVOKED',
      message: '此金鑰已停用。',
    });
  }

  if (matched.expires_at) {
    const expTime = new Date(matched.expires_at).getTime();
    if (!isNaN(expTime) && Date.now() > expTime) {
      incrementAuthFailCount_(rateState.cacheKey, rateState.count);
      writeAuditLog_({
        actor_key_name: matched.key_name || channel,
        action_type: AUDIT_ACTIONS.AUTH_FAILED,
        result_status: AUDIT_STATUS.BLOCKED,
        remark: '金鑰已過期（prefix: ' + matched.key_prefix + '）',
      });
      return buildApiEnvelope_(false, 401, {
        error: 'KEY_EXPIRED',
        message: '此金鑰已過期。',
      });
    }
  }

  const actualRank = ROLE_RANK[matched.role] || 0;
  if (actualRank < minRank) {
    writeAuditLog_({
      actor_key_name: matched.key_name || channel,
      action_type: AUDIT_ACTIONS.AUTH_FAILED,
      result_status: AUDIT_STATUS.BLOCKED,
      remark:
        '權限不足（實際: ' + matched.role + '，需要: ' + minRole + '）',
    });
    return buildApiEnvelope_(false, 403, {
      error: 'FORBIDDEN',
      message: '權限不足，無法執行此操作。',
    });
  }

  return buildApiEnvelope_(true, 200, {
    key_name: matched.key_name,
    role: matched.role,
    key_prefix: matched.key_prefix,
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    getRequiredPepper_,
    generateHighEntropyTokenHex_,
    computeKeyHmac: computeKeyHmac_,
    computeKeyHmac_,
    constantTimeEqual: constantTimeEqual_,
    constantTimeEqual_,
    loadKeyIndex_,
    createAccessKey: createAccessKey_,
    createAccessKey_,
    revokeAccessKey: revokeAccessKey_,
    revokeAccessKey_,
    verifyAccessKey: verifyAccessKey_,
    verifyAccessKey_,
  };
}
