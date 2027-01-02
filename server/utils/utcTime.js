/**
 * System timestamps are stored as UTC wall-clock values in SQLite's
 * YYYY-MM-DD HH:mm:ss format. This keeps the existing schema compatible
 * while making the timezone convention explicit at every write boundary.
 */
export function formatUtcSqlTimestamp(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error('无效的 UTC 日期时间');
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function parseUtcTimestamp(value) {
  if (value == null || value === '') return NaN;
  const raw = String(value).trim();
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(' ', 'T')}Z`
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(raw)
      ? `${raw}Z`
      : raw;
  return Date.parse(normalized);
}

/** Normalize ADIF UTC time to HHmmss. Four digits mean HHmm, not mmss. */
export function normalizeAdifUtcTime(value) {
  if (value == null) return value;
  const raw = String(value).trim();
  if (/^\d{4}$/.test(raw)) return `${raw}00`;
  if (/^\d{6}$/.test(raw)) return raw;
  return raw;
}
