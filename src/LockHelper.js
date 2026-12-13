/**
 * @fileoverview LockService 併發控制封裝。
 * 所有寫入與狀態異動皆須透過 withScriptLock 執行，防止併發寫入競態與覆蓋。
 */

/**
 * 在 ScriptLock 保護下執行回呼函式。
 * 確保不論回呼成功或拋出例外，鎖定皆會於 finally 區塊釋放。
 *
 * @template T
 * @param {function(): T} fn 需原子化執行的作業
 * @param {number} [timeoutMs=CONFIG_BOUNDS.LOCK_TIMEOUT_MS] 等待鎖定逾時毫秒數
 * @returns {{acquired: boolean, result?: T, error?: string}} 執行結果物件
 */
function withScriptLock_(fn, timeoutMs) {
  if (typeof fn !== 'function') {
    throw new Error('withScriptLock 需要傳入有效的回呼函式');
  }

  const waitMs = typeof timeoutMs === 'number' && timeoutMs > 0
    ? timeoutMs
    : CONFIG_BOUNDS.LOCK_TIMEOUT_MS;

  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(waitMs);

  if (!acquired) {
    return {
      acquired: false,
      error: 'LOCK_TIMEOUT',
    };
  }

  try {
    const result = fn();
    return {
      acquired: true,
      result: result,
    };
  } finally {
    try {
      lock.releaseLock();
    } catch (releaseErr) {
      Logger.log('[LockHelper] 釋放鎖定異常: %s', releaseErr.message);
    }
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    withScriptLock: withScriptLock_,
    withScriptLock_,
  };
}
