/**
 * @fileoverview 原始日曆群唯讀聚合服務（Read-Only Source Aggregation）。
 * 支援兩類唯讀來源：
 * 1. Google Calendar（透過 CalendarApp，平台層鎖定 calendar.readonly 權限）。
 * 2. 跨平台外部 HTTPS .ics 訂閱源（Outlook / iCloud / Fastmail / CalDAV 等）。
 *
 * 所有來源聚合結果統一快取於 CacheService（60~180 秒），且具備單源容錯能力。
 */

/**
 * 解析標準 .ics 時間欄位（支援 YYYYMMDD、YYYYMMDDTHHMMSSZ 與 YYYYMMDDTHHMMSS）。
 *
 * @param {string} rawVal .ics DTSTART/DTEND 數值
 * @returns {{iso: string, isAllDay: boolean}|null} 解析結果
 */
function parseIcsDateValue_(rawVal) {
  if (!rawVal || typeof rawVal !== 'string') {
    return null;
  }
  const clean = rawVal.trim();

  // 全天格式：YYYYMMDD
  const dateOnly = clean.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dateOnly) {
    return {
      iso: dateOnly[1] + '-' + dateOnly[2] + '-' + dateOnly[3] + 'T00:00:00.000Z',
      isAllDay: true,
    };
  }

  // 日期時間格式：YYYYMMDDTHHMMSS(Z)?
  const dateTime = clean.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i);
  if (dateTime) {
    const isoStr =
      dateTime[1] +
      '-' +
      dateTime[2] +
      '-' +
      dateTime[3] +
      'T' +
      dateTime[4] +
      ':' +
      dateTime[5] +
      ':' +
      dateTime[6] +
      'Z';
    const d = new Date(isoStr);
    if (!isNaN(d.getTime())) {
      return { iso: d.toISOString(), isAllDay: false };
    }
  }

  return null;
}

/**
 * 輕量解析外部 .ics 文字並篩選落於指定時間窗口內的事件。
 *
 * @param {string} icsText 原始 .ics 內容
 * @param {Date} windowStart 窗口起始時間
 * @param {Date} windowEnd 窗口結束時間
 * @param {string} sourceLabel 來源標籤
 * @returns {Array<Object>} 標準化唯讀事件陣列
 */
function parseExternalIcsEvents_(icsText, windowStart, windowEnd, sourceLabel) {
  if (typeof icsText !== 'string' || icsText.indexOf('BEGIN:VEVENT') === -1) {
    return [];
  }

  // RFC 5545 折行還原（CRLF/LF + 空白或 Tab）
  const unfolded = icsText.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const blocks = unfolded.split('BEGIN:VEVENT');
  const results = [];

  for (let i = 1; i < blocks.length; i++) {
    const endIdx = blocks[i].indexOf('END:VEVENT');
    if (endIdx === -1) {
      continue;
    }
    const body = blocks[i].slice(0, endIdx);
    const lines = body.split(/\r?\n/);

    let uid = '';
    let summary = '';
    let location = '';
    let description = '';
    let dtStartRaw = '';
    let dtEndRaw = '';
    let status = '';

    const unescapeIcsField = (s) =>
      String(s || '')
        .replace(/\\n/gi, '\n')
        .replace(/\\,/g, ',')
        .replace(/\\;/g, ';')
        .replace(/\\\\/g, '\\');

    for (let j = 0; j < lines.length; j++) {
      const line = lines[j];
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) {
        continue;
      }
      const keyPart = line.slice(0, colonIdx).toUpperCase();
      const valPart = line.slice(colonIdx + 1).trim();

      if (keyPart === 'UID') {
        uid = valPart;
      } else if (keyPart === 'SUMMARY' || keyPart.indexOf('SUMMARY;') === 0) {
        summary = unescapeIcsField(valPart).replace(/\n/g, ' ');
      } else if (keyPart === 'LOCATION' || keyPart.indexOf('LOCATION;') === 0) {
        location = unescapeIcsField(valPart).replace(/\n/g, ' ');
      } else if (keyPart === 'DESCRIPTION' || keyPart.indexOf('DESCRIPTION;') === 0) {
        description = unescapeIcsField(valPart);
      } else if (keyPart === 'DTSTART' || keyPart.indexOf('DTSTART;') === 0) {
        dtStartRaw = valPart;
      } else if (keyPart === 'DTEND' || keyPart.indexOf('DTEND;') === 0) {
        dtEndRaw = valPart;
      } else if (keyPart === 'STATUS') {
        status = valPart.toUpperCase();
      }
    }

    if (status === 'CANCELLED') {
      continue;
    }

    const startParsed = parseIcsDateValue_(dtStartRaw);
    if (!startParsed) {
      continue;
    }
    const endParsed = parseIcsDateValue_(dtEndRaw) || startParsed;
    const startMs = new Date(startParsed.iso).getTime();
    const endMs = new Date(endParsed.iso).getTime();

    // 僅保留與 [windowStart, windowEnd] 有交集的事件
    if (endMs < windowStart.getTime() || startMs > windowEnd.getTime()) {
      continue;
    }

    results.push({
      event_id: 'ext_' + (uid || 'item_' + i),
      source_type: 'external_ics',
      source_calendar: sourceLabel || 'External_ICS',
      readonly: true,
      status: EVENT_STATUS.ACTIVE,
      title: summary || '(無標題)',
      location: location,
      description: description,
      start_iso: startParsed.iso,
      end_iso: endParsed.iso,
      is_all_day: startParsed.isAllDay,
      color: '#5F6368',
    });
  }

  return results;
}

/**
 * 唯讀抓取所有已設定之原始日曆事件（Google Calendar + 外部 HTTPS .ics 訂閱）。
 * 採用 CacheService 短效快取（120 秒），單一來源失敗時自動容錯不中斷其餘來源。
 *
 * @param {boolean} [forceRefresh=false] 是否忽略快取重抓
 * @returns {{events: Array<Object>, window_start: string, window_end: string, errors: Array<string>}} 聚合結果
 */
function fetchReadOnlySourceEvents_(forceRefresh) {
  const config = getSystemConfig_(false);
  const nowMs = Date.now();
  const pastMs = resolveEffectiveDays_(config.read_past_days) * 24 * 60 * 60 * 1000;
  const futureMs = resolveEffectiveDays_(config.read_future_days) * 24 * 60 * 60 * 1000;
  const windowStart = new Date(nowMs - pastMs);
  const windowEnd = new Date(nowMs + futureMs);

  if (!forceRefresh) {
    const cached = cacheGetJson_(CACHE_KEYS.CAL_SOURCE);
    if (cached && Array.isArray(cached.events)) {
      return cached;
    }
  }

  const aggregated = [];
  const errors = [];

  // 1. 聚合 Google Calendar（唯讀，若與鏡像目標日曆 Z 相同則自動跳過防重複）
  const calIds = Array.isArray(config.selected_calendar_ids)
    ? config.selected_calendar_ids
    : [];
  const mirrorCalId = typeof config.mirror_calendar_id === 'string'
    ? config.mirror_calendar_id.trim()
    : '';

  for (let i = 0; i < calIds.length; i++) {
    const calId = calIds[i];
    if (mirrorCalId && calId === mirrorCalId) {
      continue;
    }
    try {
      const cal = CalendarApp.getCalendarById(calId);
      if (!cal) {
        errors.push('找不到或無權讀取日曆: ' + calId);
        continue;
      }
      const calName = cal.getName() || calId;
      const gEvents = cal.getEvents(windowStart, windowEnd);

      for (let j = 0; j < gEvents.length; j++) {
        const ev = gEvents[j];
        aggregated.push({
          event_id: 'src_' + ev.getId(),
          source_type: 'google_calendar',
          source_calendar: calName,
          readonly: true,
          status: EVENT_STATUS.ACTIVE,
          title: ev.getTitle() || '(無標題)',
          location: typeof ev.getLocation === 'function' ? String(ev.getLocation() || '') : '',
          description: typeof ev.getDescription === 'function' ? String(ev.getDescription() || '') : '',
          start_iso: ev.getStartTime().toISOString(),
          end_iso: ev.getEndTime().toISOString(),
          is_all_day: Boolean(ev.isAllDayEvent()),
          color: '#5F6368',
        });
      }
    } catch (err) {
      errors.push('讀取 Google 日曆失敗 (' + calId + '): ' + err.message);
      Logger.log('[CalendarSourceService] %s', err.message);
    }
  }

  // 1B. 若有設定雙向同步日曆，只將其中的週期性重複活動以唯讀身份顯示（防止撞期且禁止改刪）
  if (mirrorCalId) {
    try {
      const mirrorCal = CalendarApp.getCalendarById(mirrorCalId);
      if (mirrorCal) {
        const mirrorName = mirrorCal.getName() || mirrorCalId;
        const mEvents = mirrorCal.getEvents(windowStart, windowEnd) || [];
        for (let j = 0; j < mEvents.length; j++) {
          const ev = mEvents[j];
          if (typeof ev.isRecurringEvent === 'function' && ev.isRecurringEvent()) {
            aggregated.push({
              event_id: 'src_' + ev.getId() + '_' + ev.getStartTime().getTime(),
              source_type: 'google_calendar',
              source_calendar: mirrorName,
              readonly: true,
              is_recurring: true,
              status: EVENT_STATUS.ACTIVE,
              title: ev.getTitle() || '(無標題)',
              location: typeof ev.getLocation === 'function' ? String(ev.getLocation() || '') : '',
              description: typeof ev.getDescription === 'function' ? String(ev.getDescription() || '') : '',
              start_iso: ev.getStartTime().toISOString(),
              end_iso: ev.getEndTime().toISOString(),
              is_all_day: Boolean(ev.isAllDayEvent()),
              color: '#5F6368',
            });
          }
        }
      }
    } catch (err) {
      Logger.log('[CalendarSourceService] 讀取同步日曆週期活動失敗: %s', err.message);
    }
  }

  // 2. 聚合外部跨平台 HTTPS .ics 訂閱源（Outlook / iCloud / Fastmail 等）
  const extUrls = Array.isArray(config.external_ics_urls)
    ? config.external_ics_urls
    : [];

  for (let i = 0; i < extUrls.length; i++) {
    const url = extUrls[i];
    try {
      if (!isSafeExternalIcsUrl_(url)) {
        errors.push('略過不安全的外部 ICS 網址');
        continue;
      }
      const resp = UrlFetchApp.fetch(url, {
        muteHttpExceptions: true,
        followRedirects: true,
      });
      if (resp.getResponseCode() !== 200) {
        errors.push('外部 ICS 抓取失敗 (HTTP ' + resp.getResponseCode() + ')');
        continue;
      }
      const parsed = parseExternalIcsEvents_(
        resp.getContentText('UTF-8'),
        windowStart,
        windowEnd,
        'External_' + (i + 1)
      );
      for (let k = 0; k < parsed.length; k++) {
        aggregated.push(parsed[k]);
      }
    } catch (err) {
      errors.push('外部 ICS 來源例外: ' + err.message);
      Logger.log('[CalendarSourceService] 外部 ICS 失敗: %s', err.message);
    }
  }

  const payload = {
    events: aggregated,
    window_start: windowStart.toISOString(),
    window_end: windowEnd.toISOString(),
    errors: errors,
  };

  cachePutJson_(CACHE_KEYS.CAL_SOURCE, payload, CACHE_LIMITS.CAL_SOURCE_TTL_SEC);
  return payload;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseIcsDateValue_,
    parseExternalIcsEvents: parseExternalIcsEvents_,
    parseExternalIcsEvents_,
    fetchReadOnlySourceEvents: fetchReadOnlySourceEvents_,
    fetchReadOnlySourceEvents_,
  };
}
