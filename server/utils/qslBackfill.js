/**
 * Normalize a historical inventory timestamp for a year-based QSL backfill.
 * The database stores local wall-clock time in YYYY-MM-DD HH:mm:ss format.
 */
export function normalizeInventoryTimestamp(year, value = null) {
  const numericYear = Number(year);
  if (!Number.isInteger(numericYear) || numericYear < 2000 || numericYear > 2099) {
    throw new Error('QSL 编号年份必须在 2000 至 2099 之间');
  }

  const timestamp = value == null || String(value).trim() === ''
    ? `${numericYear}-12-31 08:00:00`
    : String(value).trim().replace('T', ' ').replace(/Z$/i, '');
  const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(timestamp);
  if (!match) throw new Error('出入库时间格式无效，应为 YYYY-MM-DD HH:mm:ss');

  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const parts = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
  const [actualYear, month, day, hour, minute, second] = parts;
  const parsed = new Date(Date.UTC(actualYear, month - 1, day, hour, minute, second));
  if (parsed.getUTCFullYear() !== actualYear || parsed.getUTCMonth() + 1 !== month ||
      parsed.getUTCDate() !== day || parsed.getUTCHours() !== hour ||
      parsed.getUTCMinutes() !== minute || parsed.getUTCSeconds() !== second) {
    throw new Error('出入库时间不是有效的日期时间');
  }

  return { timestamp, date: `${yearText}${monthText}${dayText}`, created_at: `${numericYear}-12-31 08:00:00` };
}
