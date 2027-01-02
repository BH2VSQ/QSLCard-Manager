/**
 * Convert a user search expression to a safe SQLite LIKE pattern.
 *
 * `*` is the only supported wildcard and matches any number of characters.
 * SQL wildcard characters supplied by users (`%` and `_`) and the escape
 * character itself are treated literally. When no `*` is present, the caller
 * can preserve its historical contains or prefix behavior.
 *
 * Examples:
 *   B*CRA  -> B%CRA
 *   B2VSQ  -> %B2VSQ% (contains mode)
 *   B2VSQ  -> B2VSQ%  (prefix mode)
 */
export function toSqlLikePattern(value, { defaultMatch = 'contains' } = {}) {
  const input = String(value ?? '').trim().toUpperCase();
  if (!input) return null;

  const hasWildcard = input.includes('*');
  const escaped = input
    .replace(/[\\%_]/g, (character) => `\\${character}`)
    .replace(/\*/g, '%');

  if (hasWildcard) return escaped;
  return defaultMatch === 'prefix' ? `${escaped}%` : `%${escaped}%`;
}

export default toSqlLikePattern;
