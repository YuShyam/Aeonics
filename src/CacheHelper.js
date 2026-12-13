/**
 * @fileoverview CacheService 安全封裝層。
 * 提供 JSON 自動序列化、100KB 容量防護、快取失效與容錯機制。
 * 快取僅作為加速層，任何快取異常皆應降級回 Sheet 讀取，不得中斷主流程。
 */

/**
 * 取得 Script 層級快取實例。
 * @returns {GoogleAppsScript.Cache.Cache} ScriptCache 實例
 */
function getScriptCache_() {
  return CacheService.getScriptCache();
}

/**
 * 從快取讀取並反序列化 JSON 資料。
 *
 * @param {string} key 快取鍵名
 * @returns {*|null} 反序列化後的物件；未命中或解析失敗時回傳 null
 */
function cacheGetJson_(key) {
  if (!key || typeof key !== 'string') {
    return null;
  }
  try {
    const raw = getScriptCache_().get(key);
    if (raw === null || raw === undefined) {
      return null;
    }
    return JSON.parse(raw);
  } catch (err) {
    Logger.log('[CacheHelper] cacheGetJson 失敗 (%s): %s', key, err.message);
    return null;
  }
}

/**
 * 將物件序列化為 JSON 並寫入快取。
 * 若超過安全容量上限（95KB），略過快取寫入而不拋錯，確保主流程不受影響。
 *
 * @param {string} key 快取鍵名
 * @param {*} value 待快取之資料
 * @param {number} ttlSeconds 存活時間（秒，GAS 上限 21600 秒）
 * @returns {boolean} 是否成功寫入快取
 */
function cachePutJson_(key, value, ttlSeconds) {
  if (!key || typeof key !== 'string') {
    return false;
  }
  try {
    const serialized = JSON.stringify(value);
    const byteLength = Utilities.newBlob(serialized).getBytes().length;
    if (byteLength > CACHE_LIMITS.MAX_VALUE_BYTES) {
      Logger.log(
        '[CacheHelper] 快取值超過安全上限 (%s bytes > %s)，略過寫入: %s',
        byteLength,
        CACHE_LIMITS.MAX_VALUE_BYTES,
        key
      );
      return false;
    }
    const safeTtl = Math.max(1, Math.min(21600, Math.floor(ttlSeconds || 60)));
    getScriptCache_().put(key, serialized, safeTtl);
    return true;
  } catch (err) {
    Logger.log('[CacheHelper] cachePutJson 失敗 (%s): %s', key, err.message);
    return false;
  }
}

/**
 * 移除單一快取鍵。
 *
 * @param {string} key 快取鍵名
 */
function cacheRemove_(key) {
  if (!key || typeof key !== 'string') {
    return;
  }
  try {
    getScriptCache_().remove(key);
  } catch (err) {
    Logger.log('[CacheHelper] cacheRemove 失敗 (%s): %s', key, err.message);
  }
}

/**
 * 批次移除多個快取鍵。
 *
 * @param {string[]} keys 快取鍵名陣列
 */
function cacheRemoveAll_(keys) {
  if (!Array.isArray(keys) || keys.length === 0) {
    return;
  }
  try {
    getScriptCache_().removeAll(keys);
  } catch (err) {
    Logger.log('[CacheHelper] cacheRemoveAll 失敗: %s', err.message);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    cacheGetJson: cacheGetJson_,
    cacheGetJson_,
    cachePutJson: cachePutJson_,
    cachePutJson_,
    cacheRemove: cacheRemove_,
    cacheRemove_,
    cacheRemoveAll: cacheRemoveAll_,
    cacheRemoveAll_,
  };
}
