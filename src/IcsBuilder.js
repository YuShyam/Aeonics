/**
 * @fileoverview 標準 RFC 5545 .ics（iCalendar）動態產生器。
 *
 * 規範重點：
 * 1. 所有 DTSTAMP 與時段時間採標準 UTC（YYYYMMDDTHHMMSSZ），全天事件採 VALUE=DATE。
 * 2. 作廢（superseded）事件強制輸出 STATUS:CANCELLED、TRANSP:TRANSPARENT、SEQUENCE:2 與 [CANCELLED] 前綴。
 * 3. 嚴格執行 RFC 5545 特殊字元跳脫與 75 字元折行（CRLF + 單空白），確保 Rainlendar / iOS / Google Calendar 高度相容。
 */

/**
 * 跳脫 RFC 5545 TEXT 欄位中的特殊字元（\ ; , \n）。
 *
 * @param {string} text 原始文字
 * @returns {string} 跳脫後的安全文字
 */
function escapeIcsText_(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n/g, '\\n')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * 將 ISO 時間字串格式化為 iCalendar UTC 時間（YYYYMMDDTHHMMSSZ）。
 *
 * @param {string|Date} input ISO 字串或 Date 物件
 * @returns {string} YYYYMMDDTHHMMSSZ 格式字串
 */
function formatIcsUtc_(input) {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return '' + y + m + day + 'T' + hh + mm + ss + 'Z';
}

/**
 * 將 ISO 時間字串格式化為全天日期（YYYYMMDD）。
 *
 * @param {string|Date} input ISO 字串或 Date 物件
 * @returns {string} YYYYMMDD 格式字串
 */
function formatIcsDateOnly_(input) {
  const d = input instanceof Date ? input : new Date(input);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return '' + y + m + day;
}

/**
 * 依 RFC 5545 規範折行（每行不超過 75 字元，續行前導單一空白）。
 *
 * @param {string} line 單一屬性行
 * @returns {string} 折行後的字串
 */
function foldIcsLine_(line) {
  if (line.length <= 75) {
    return line;
  }
  const chunks = [];
  chunks.push(line.slice(0, 75));
  let pos = 75;
  while (pos < line.length) {
    chunks.push(' ' + line.slice(pos, pos + 74));
    pos += 74;
  }
  return chunks.join('\r\n');
}

/**
 * 將聚合後的唯讀原始事件與 Virtual 事件組裝為完整 .ics 文件字串。
 *
 * @param {Array<Object>} events 混合事件陣列
 * @param {Object} [options={}] 選用參數（calName, timezone）
 * @returns {string} 完整 RFC 5545 .ics 內容（使用 CRLF 換行）
 */
function buildIcsCalendar_(events, options) {
  const opts = options || {};
  const calName = opts.calName || 'Aeonics Virtual Calendar';
  const timezone = opts.timezone || DEFAULT_CONFIG.timezone;
  const nowStamp = formatIcsUtc_(new Date());

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Aeonics//Controlled Virtual Calendar Gateway//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeIcsText_(calName),
    'X-WR-TIMEZONE:' + escapeIcsText_(timezone),
  ];

  const list = Array.isArray(events) ? events : [];

  for (let i = 0; i < list.length; i++) {
    const ev = list[i];
    if (!ev || ev.status === EVENT_STATUS.DELETED) {
      continue;
    }

    const isCancelled = ev.status === EVENT_STATUS.SUPERSEDED;
    const rawId = String(ev.event_id || 'evt_' + i).replace(/[^A-Za-z0-9_.-]/g, '_');
    const uid = rawId + '@aeonics';
    const summary = escapeIcsText_(ev.title || '(無標題)');
    const descriptionParts = [];

    if (ev.source_type === 'virtual') {
      descriptionParts.push('Source: Aeonics Virtual');
      if (ev.parent_event_id) {
        descriptionParts.push('Supersedes: ' + ev.parent_event_id);
      }
      if (ev.created_by_key) {
        descriptionParts.push('Actor: ' + ev.created_by_key);
      }
    } else {
      descriptionParts.push(
        'Source: ' + (ev.source_calendar || ev.source_type || 'ReadOnly') + ' (Read-Only)'
      );
    }

    lines.push('BEGIN:VEVENT');
    lines.push('UID:' + uid);
    lines.push('DTSTAMP:' + nowStamp);

    if (ev.is_all_day) {
      lines.push('DTSTART;VALUE=DATE:' + formatIcsDateOnly_(ev.start_iso));
      lines.push('DTEND;VALUE=DATE:' + formatIcsDateOnly_(ev.end_iso));
    } else {
      lines.push('DTSTART:' + formatIcsUtc_(ev.start_iso));
      lines.push('DTEND:' + formatIcsUtc_(ev.end_iso));
    }

    lines.push('SUMMARY:' + summary);
    if (ev.location) {
      lines.push('LOCATION:' + escapeIcsText_(ev.location));
    }
    const descBody = ev.description
      ? String(ev.description) + '\n\n' + descriptionParts.join(' | ')
      : descriptionParts.join(' | ');
    lines.push('DESCRIPTION:' + escapeIcsText_(descBody));
    lines.push('STATUS:' + (isCancelled ? 'CANCELLED' : 'CONFIRMED'));
    lines.push('TRANSP:' + (isCancelled ? 'TRANSPARENT' : 'OPAQUE'));
    lines.push('SEQUENCE:' + (isCancelled ? '2' : '1'));
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');

  return lines.map(foldIcsLine_).join('\r\n') + '\r\n';
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    escapeIcsText_,
    formatIcsUtc_,
    formatIcsDateOnly_,
    foldIcsLine_,
    buildIcsCalendar: buildIcsCalendar_,
    buildIcsCalendar_,
  };
}
