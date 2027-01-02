/**
 * Normalize a four-digit allocation year for the YY prefix used by QSL IDs.
 * The ID format intentionally retains its existing two-digit year field.
 */
export function normalizeQslYear(value, fallbackYear = new Date().getUTCFullYear()) {
  const candidate = value === undefined || value === null || value === ''
    ? fallbackYear
    : Number(value);

  if (!Number.isInteger(candidate) || candidate < 2000 || candidate > 2099) {
    throw new Error('QSL 编号年份必须在 2000 至 2099 之间');
  }

  return {
    fullYear: candidate,
    yearCode: String(candidate).slice(-2),
  };
}
