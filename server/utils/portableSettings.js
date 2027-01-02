/**
 * Whitelist preferences that are safe and meaningful to move between web
 * server installations. Deployment credentials and local paths are excluded.
 */
const PORTABLE_WEB_SETTING_TYPES = Object.freeze({
  primary_callsign: 'string',
  theme: 'theme',
  continuous_log: 'boolean',
  nfc_port: 'string',
  nfc_baudrate: 'number',
  update_repo: 'string',
  qsl_query_base_url: 'string',
});

export function normalizePortableWebSettings(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return {};

  const normalized = {};
  for (const [key, type] of Object.entries(PORTABLE_WEB_SETTING_TYPES)) {
    if (!Object.hasOwn(snapshot, key)) continue;
    const value = snapshot[key];

    if (type === 'theme') {
      if (value === 'light' || value === 'dark') normalized[key] = value;
      continue;
    }
    if (type === 'number') {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) normalized[key] = value;
      continue;
    }
    if (typeof value !== type) continue;

    normalized[key] = key === 'qsl_query_base_url'
      ? value.trim().replace(/\/+$/, '')
      : value;
  }
  return normalized;
}

export function mergePortableWebSettings(current, snapshot) {
  const existing = current && typeof current === 'object' && !Array.isArray(current)
    ? current
    : {};
  return { ...existing, ...normalizePortableWebSettings(snapshot) };
}
