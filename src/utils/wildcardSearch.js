/**
 * Case-insensitive local search with `*` matching any sequence of characters.
 * Without `*`, it preserves the existing substring-search behavior.
 */
export function matchesWildcard(value, query) {
  const search = String(query ?? '').trim();
  if (!search) return true;

  const escapedParts = search
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const hasWildcard = search.includes('*');
  const expression = hasWildcard
    ? `^${escapedParts.join('.*')}$`
    : escapedParts[0];

  return new RegExp(expression, 'i').test(String(value ?? ''));
}

export default matchesWildcard;
