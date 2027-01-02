/**
 * Normalize the base URL used for public QSL lookup links.
 * Matches the mobile client's query URL behavior: trim whitespace and trailing slashes.
 */
export function normalizeQslQueryBaseUrl(value) {
  return String(value ?? '').trim().replace(/\/+$/, '');
}

/**
 * Build the public lookup URL for printed QSL labels.
 * An empty base URL intentionally keeps the legacy plain-text QSL ID payload.
 */
export function buildQslQueryUrl(queryBaseUrl, qslId) {
  const base = normalizeQslQueryBaseUrl(queryBaseUrl);
  const id = String(qslId ?? '');
  return base ? `${base}/?q=${encodeURIComponent(id)}` : id;
}
