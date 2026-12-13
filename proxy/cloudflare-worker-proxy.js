/**
 * Aeonics — 無狀態 Bearer 轉 Body 轉發代理（Cloudflare Worker 範本）
 *
 * 用途：
 * Google Apps Script 的 doPost() 無法讀取 HTTP Authorization Header。
 * 若外部 AI 平台（如 Muse、Make、Zapier、Custom GPT Actions）的安全密鑰區只支援
 * `Authorization: Bearer <key>`，且你不想開啟 `allow_post_query_key`，
 * 可將此檔案貼進免費 Cloudflare Worker 作為無狀態協議轉換層。
 *
 * 部署步驟：
 * 1. 於 Cloudflare Workers 建立新 Worker，貼上本檔案程式碼。
 * 2. 在 Worker「Settings -> Variables and Secrets」新增環境變數：
 *    AEONICS_GAS_URL = https://script.google.com/macros/s/<YOUR_DEPLOYMENT_ID>/exec
 * 3. AI 平台端點填寫此 Worker 網址，驗證方式選 Bearer Token 填入你的 contributor 金鑰即可。
 *    （本代理不儲存任何金鑰，亦不保留請求內容日誌）
 */

export default {
  async fetch(request, env) {
    const gasUrl = typeof env.AEONICS_GAS_URL === 'string' ? env.AEONICS_GAS_URL.trim() : '';
    if (!gasUrl.startsWith('https://script.google.com/macros/s/')) {
      return jsonResponse(
        {
          ok: false,
          status: 500,
          error: 'PROXY_MISCONFIGURED',
          message: 'AEONICS_GAS_URL is missing or invalid.',
        },
        500
      );
    }

    if (request.method !== 'POST') {
      return jsonResponse(
        {
          ok: false,
          status: 405,
          error: 'METHOD_NOT_ALLOWED',
          message: 'Only POST requests are supported.',
        },
        405
      );
    }

    const authHeader = request.headers.get('Authorization') || '';
    const match = authHeader.match(/^Bearer\s+(\S+)$/i);
    const token = match ? match[1].trim() : '';
    if (!token) {
      return jsonResponse(
        {
          ok: false,
          status: 401,
          error: 'MISSING_BEARER_TOKEN',
          message: 'Missing Authorization: Bearer <key> header.',
        },
        401
      );
    }

    let body = {};
    try {
      const rawText = await request.text();
      if (rawText && rawText.trim()) {
        const parsed = JSON.parse(rawText);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('JSON body must be an object.');
        }
        body = parsed;
      }
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          status: 400,
          error: 'INVALID_JSON',
          message: 'Invalid JSON request body.',
        },
        400
      );
    }

    const forwardedPayload = JSON.stringify(Object.assign({}, body, { key: token }));
    const gasResp = await fetch(gasUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: forwardedPayload,
      redirect: 'follow',
    });

    const respText = await gasResp.text();
    return new Response(respText, {
      status: gasResp.status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  },
};

function jsonResponse(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
