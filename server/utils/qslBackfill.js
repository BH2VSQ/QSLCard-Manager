import { formatUtcSqlTimestamp, parseUtcTimestamp } from './utcTime.js';

/**
 * Normalize a manually selected inventory timestamp as UTC. A missing value
 * retains the historical end-of-year inventory-date convention, but the QSL
 * card's created_at is always the real creation time (now), never that date.
 */
export function normalizeInventoryTimestamp(year, value = null, now = new Date()) {
  const numericYear = Number(year);
  if (!Number.isInteger(numericYear) || numericYear < 2000 || numericYear > 2099) {
    throw new Error('QSL 编号年份必须在 2000 至 2099 之间');
  }

  const raw = value == null || String(value).trim() === ''
    ? `${numericYear}-12-31 08:00:00`
    : String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(raw);
  if (!match) throw new Error('出入库时间格式无效，应为 YYYY-MM-DD HH:mm:ss UTC');
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const [actualYear, month, day, hour, minute, second] = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const calendarCheck = new Date(Date.UTC(actualYear, month - 1, day, hour, minute, second));
  if (calendarCheck.getUTCFullYear() !== actualYear || calendarCheck.getUTCMonth() + 1 !== month ||
      calendarCheck.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) {
    throw new Error('出入库时间不是有效的日期时间');
  }

  const timestampMs = parseUtcTimestamp(raw);
  if (!Number.isFinite(timestampMs)) throw new Error('出入库时间不是有效的日期时间');
  const timestamp = formatUtcSqlTimestamp(new Date(timestampMs));
  return {
    timestamp,
    date: timestamp.slice(0, 10).replaceAll('-', ''),
    created_at: formatUtcSqlTimestamp(now),
  };
}
