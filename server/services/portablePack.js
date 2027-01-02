import crypto from 'node:crypto';
import { db, addressDb } from '../db/database.js';
import { exportDatabaseFiles, importDatabaseFiles } from '../db/sqljs-adapter.js';
import { exportPortableConfig, loadConfig, restorePortableConfig, saveConfig } from '../routes/config.js';
import { normalizePortableWebSettings } from '../utils/portableSettings.js';

export const PACK_FORMAT = 'qsl-manager-pack';
export const PACK_VERSION = 2;
export const PACK_SCHEMA = 'qsl-manager-portable-database';

const MAX_ENTITY_BYTES = Number(process.env.QSL_PACK_MAX_ENTITY_BYTES || 192 * 1024 * 1024);
const ENTITY_NAMES = [
  'logs',
  'qsl_cards',
  'qsl_log_link',
  'callsigns',
  'notes',
  'addresses',
  'sender_default',
  'qsl_serial_counter',
  'print_queue',
];

const MAIN_COLUMNS = {
  logs: ['id', 'sort_id', 'my_callsign', 'station_callsign', 'qso_date', 'time_on', 'time_off', 'band', 'band_rx', 'freq', 'freq_rx', 'mode', 'submode', 'rst_sent', 'rst_rcvd', 'tx_pwr', 'comment', 'notes', 'adif_blob', 'qsl_sent', 'qsl_rcvd', 'qsl_sent_date', 'qsl_rcvd_date', 'sat_name', 'sat_mode', 'prop_mode', 'my_gridsquare', 'gridsquare', 'repeater_callsign', 'repeater_location', 'uplink_freq', 'downlink_freq', 'phone', 'address', 'postal_code', 'country', 'created_at', 'updated_at'],
  qsl_cards: ['qsl_id', 'direction', 'status', 'processed_at', 'created_at', 'updated_at'],
  qsl_log_link: ['qsl_id', 'log_id'],
  callsigns: ['callsign'],
  notes: ['id', 'title', 'content', 'created_at', 'updated_at'],
};
const ADDRESS_COLUMNS = {
  addresses: ['callsign', 'name', 'phone', 'address', 'postal_code', 'country', 'created_at', 'updated_at'],
  sender_default: ['id', 'name', 'phone', 'address', 'postal_code', 'country', 'updated_at'],
};
const KEYS = {
  logs: 'id', qsl_cards: 'qsl_id', callsigns: 'callsign', notes: 'id',
  addresses: 'callsign', sender_default: 'id',
};

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function encodeEntity(rows) {
  const bytes = Buffer.from(JSON.stringify(rows), 'utf8');
  if (bytes.length > MAX_ENTITY_BYTES) throw new Error('A database entity exceeds the configured .pack size limit');
  return {
    encoding: 'base64-json',
    byte_length: bytes.length,
    sha256: sha256(bytes),
    record_count: rows.length,
    data: bytes.toString('base64'),
  };
}

function decodeEntity(entry, name) {
  if (!entry || entry.encoding !== 'base64-json' || typeof entry.data !== 'string') {
    throw new Error(`The .pack file is missing a valid ${name} data section`);
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(entry.data)) {
    throw new Error(`${name} contains invalid Base64 data`);
  }
  const bytes = Buffer.from(entry.data, 'base64');
  if (!bytes.length) throw new Error(`${name} is empty or invalid`);
  if (bytes.length > MAX_ENTITY_BYTES || bytes.length !== Number(entry.byte_length)) {
    throw new Error(`${name} byte-length verification failed`);
  }
  if (sha256(bytes) !== String(entry.sha256 || '').toLowerCase()) {
    throw new Error(`${name} SHA-256 verification failed`);
  }
  let rows;
  try { rows = JSON.parse(bytes.toString('utf8')); } catch { throw new Error(`${name} is not valid JSON`); }
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error(`${name} must contain an array of records`);
  }
  if (Number(entry.record_count) !== rows.length) throw new Error(`${name} record count does not match its manifest`);
  return rows;
}

function normalizePrintQueueRow(row) {
  let payload = row?.payload;
  if (typeof payload === 'string') {
    try { payload = JSON.parse(payload); } catch { payload = null; }
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const clientJobId = row.client_job_id == null ? null : String(row.client_job_id);
  return {
    id: Number(row.id ?? payload.id) > 0 ? Number(row.id ?? payload.id) : null,
    client_job_id: clientJobId,
    payload,
    created_at: String(row.created_at || payload.created_at || new Date().toISOString()),
    delivery_state: String(row.delivery_state || 'server_pending'),
  };
}

export function createPortablePack({ sourcePlatform = 'web', data, mobileState = null, settings = null }) {
  const normalized = {};
  for (const name of ENTITY_NAMES) {
    const rows = Array.isArray(data?.[name]) ? data[name] : [];
    normalized[name] = rows;
  }
  const entities = Object.fromEntries(ENTITY_NAMES.map(name => [name, encodeEntity(normalized[name])]));
  const recordCounts = Object.fromEntries(ENTITY_NAMES.map(name => [name, normalized[name].length]));
  return {
    format: PACK_FORMAT,
    version: PACK_VERSION,
    schema: PACK_SCHEMA,
    created_at: new Date().toISOString(),
    source: {
      platform: sourcePlatform,
      product: sourcePlatform === 'web' ? 'QSLCard-Manager' : 'QSL_manager_mobile',
    },
    scope: sourcePlatform === 'web' ? 'complete' : 'cache',
    manifest: { entities: ENTITY_NAMES, record_counts: recordCounts },
    data: entities,
    settings: settings && typeof settings === 'object' ? settings : undefined,
    mobile_state: mobileState || undefined,
  };
}

export function decodePortablePack(buffer) {
  let document;
  try { document = JSON.parse(Buffer.from(buffer).toString('utf8')); }
  catch { throw new Error('The selected file is not a valid QSL Manager .pack document'); }
  if (document?.format !== PACK_FORMAT || document?.version !== PACK_VERSION || document?.schema !== PACK_SCHEMA) {
    throw new Error('Unsupported .pack format or schema version');
  }
  if (!['web', 'mobile'].includes(document?.source?.platform)) throw new Error('Unknown .pack source platform');
  if (!['complete', 'cache'].includes(document.scope)) throw new Error('Unknown .pack data scope');
  if (document.scope === 'complete' && document.source.platform !== 'web') {
    throw new Error('Only a web-server backup can declare a complete database snapshot');
  }
  const manifestEntities = new Set(Array.isArray(document.manifest?.entities) ? document.manifest.entities : []);
  const requiredEntities = ENTITY_NAMES.filter(name => name !== 'notes');
  if (requiredEntities.some(name => !manifestEntities.has(name)) ||
      !document.manifest?.record_counts || typeof document.manifest.record_counts !== 'object') {
    throw new Error('The .pack manifest is missing required entities or record counts');
  }
  const decoded = {};
  for (const name of ENTITY_NAMES) {
    if (name === 'notes' && !manifestEntities.has('notes')) {
      decoded[name] = []; // Backward-compatible import of v2 packs created before notes existed.
      continue;
    }
    decoded[name] = decodeEntity(document.data?.[name], name);
    if (Number(document.manifest.record_counts[name]) !== decoded[name].length) {
      throw new Error(`${name} record count does not match the .pack manifest`);
    }
  }
  const mobileState = document.mobile_state && typeof document.mobile_state === 'object'
    ? document.mobile_state
    : {};
  if (mobileState.pending_changes != null && !Array.isArray(mobileState.pending_changes)) {
    throw new Error('mobile_state.pending_changes must be an array');
  }
  if (mobileState.sync_meta != null && (typeof mobileState.sync_meta !== 'object' || Array.isArray(mobileState.sync_meta))) {
    throw new Error('mobile_state.sync_meta must be an object');
  }
  return { document, data: decoded, mobileState };
}

function cleanRow(entity, row) {
  const columns = MAIN_COLUMNS[entity] || ADDRESS_COLUMNS[entity];
  if (!columns || !row || typeof row !== 'object' || Array.isArray(row)) return null;
  return Object.fromEntries(Object.entries(row).filter(([key, value]) => columns.includes(key) && value !== undefined));
}

function parseTime(value) {
  if (value == null || value === '') return NaN;
  const raw = String(value);
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw;
  return Date.parse(normalized);
}

function sameValue(left, right) {
  if (left === right) return true;
  if (left == null || right == null) return left == null && right == null;
  return String(left) === String(right);
}

function upsertBusinessRow(entity, row, basePayload = null) {
  if (entity === 'qsl_log_link') {
    if (row?.qsl_id == null || row?.log_id == null) return;
    db.prepare('INSERT OR IGNORE INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)').run(row.qsl_id, Number(row.log_id));
    return;
  }
  const columns = MAIN_COLUMNS[entity] || ADDRESS_COLUMNS[entity];
  const key = KEYS[entity];
  const target = ADDRESS_COLUMNS[entity] ? addressDb : db;
  const clean = cleanRow(entity, row);
  if (!clean || !key || clean[key] == null) return;
  const existing = target.prepare(`SELECT * FROM ${entity} WHERE ${key} = ?`).get(clean[key]);
  let merged = clean;
  if (existing && basePayload && typeof basePayload === 'object' && !Array.isArray(basePayload)) {
    const incomingTime = parseTime(clean.updated_at);
    const existingTime = parseTime(existing.updated_at);
    const incomingWins = !Number.isFinite(existingTime) || (Number.isFinite(incomingTime) && incomingTime >= existingTime);
    merged = { ...existing, ...clean };
    for (const column of columns) {
      if ([key, 'created_at', 'updated_at'].includes(column) || !Object.hasOwn(clean, column)) continue;
      const hasBase = Object.hasOwn(basePayload, column);
      const localChanged = !hasBase || !sameValue(clean[column], basePayload[column]);
      const remoteChanged = hasBase && !sameValue(existing[column], basePayload[column]);
      if (localChanged && remoteChanged && !sameValue(clean[column], existing[column])) {
        merged[column] = incomingWins ? clean[column] : existing[column];
      } else if (localChanged) {
        merged[column] = clean[column];
      } else {
        merged[column] = existing[column];
      }
    }
    merged[key] = clean[key];
    merged.created_at = existing.created_at || clean.created_at;
    merged.updated_at = Number.isFinite(incomingTime) && Number.isFinite(existingTime)
      ? (incomingTime >= existingTime ? clean.updated_at : existing.updated_at)
      : (clean.updated_at || existing.updated_at);
  } else if (existing) {
    const incomingTime = parseTime(clean.updated_at);
    const existingTime = parseTime(existing.updated_at);
    if (Number.isFinite(incomingTime) && Number.isFinite(existingTime) && incomingTime < existingTime) return;
    merged = { ...existing, ...clean };
  }
  const selected = columns.filter(column => Object.hasOwn(merged, column));
  const placeholders = selected.map(() => '?').join(', ');
  const updates = selected.filter(column => column !== key);
  target.prepare(`INSERT INTO ${entity} (${selected.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${key}) DO UPDATE SET ${updates.map(column => `${column}=excluded.${column}`).join(', ') || `${key}=excluded.${key}`}`)
    .run(...selected.map(column => merged[column] ?? null));
}

function deleteBusinessRow(entity, payload) {
  if (!payload || typeof payload !== 'object') return;
  if (entity === 'qsl_log_link') {
    db.prepare('DELETE FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?').run(payload.qsl_id, Number(payload.log_id));
    return;
  }
  const key = KEYS[entity];
  const target = ADDRESS_COLUMNS[entity] ? addressDb : db;
  if (!key || !MAIN_COLUMNS[entity] && !ADDRESS_COLUMNS[entity]) return;
  const recordKey = payload[key] ?? payload.id ?? payload.record_id;
  if (recordKey == null) return;
  if (payload.deleted_at) {
    const existing = target.prepare(`SELECT updated_at FROM ${entity} WHERE ${key} = ?`).get(recordKey);
    const deletedAt = parseTime(payload.deleted_at);
    const updatedAt = parseTime(existing?.updated_at);
    if (Number.isFinite(deletedAt) && Number.isFinite(updatedAt) && deletedAt < updatedAt) return;
  }
  target.prepare(`DELETE FROM ${entity} WHERE ${key} = ?`).run(recordKey);
}

function mergeSerialCounters(rows, replace) {
  for (const row of rows) {
    if (row?.year == null || row?.direction == null) continue;
    const serial = Math.max(0, Number(row.last_serial) || 0);
    if (replace) {
      db.prepare('INSERT OR REPLACE INTO qsl_serial_counter (year, direction, last_serial) VALUES (?, ?, ?)')
        .run(String(row.year), String(row.direction), serial);
    } else {
      db.prepare(`INSERT INTO qsl_serial_counter (year, direction, last_serial) VALUES (?, ?, ?)
        ON CONFLICT(year, direction) DO UPDATE SET last_serial = MAX(last_serial, excluded.last_serial)`)
        .run(String(row.year), String(row.direction), serial);
    }
  }
}

function replacePrintQueue(rows) {
  db.prepare('DELETE FROM print_queue').run();
  insertPrintQueue(rows, false, true);
}

function insertPrintQueue(rows, fromMobile, preserveIds = false) {
  for (const source of rows) {
    const row = normalizePrintQueueRow(source);
    if (!row || (fromMobile && !['pending', 'server_pending'].includes(row.delivery_state))) continue;
    const payload = { ...row.payload, created_at: row.created_at };
    delete payload._qsl_pack_delivery_state;
    const clientJobId = row.client_job_id || null;
    const existing = clientJobId
      ? db.prepare('SELECT id FROM print_queue WHERE client_job_id = ?').get(clientJobId)
      : null;
    if (existing) continue;
    const insert = preserveIds && row.id
      ? db.prepare('INSERT INTO print_queue (id, client_job_id, payload, created_at) VALUES (?, ?, ?, ?)')
          .run(row.id, clientJobId, JSON.stringify(payload), row.created_at)
      : db.prepare('INSERT INTO print_queue (client_job_id, payload, created_at) VALUES (?, ?, ?)')
          .run(clientJobId, JSON.stringify(payload), row.created_at);
    const storedId = preserveIds && row.id ? row.id : Number(insert.lastInsertRowid);
    if (storedId > 0) {
      payload.id = storedId;
      db.prepare('UPDATE print_queue SET payload = ? WHERE id = ?').run(JSON.stringify(payload), storedId);
    }
  }
}

function applyPendingChange(change, allowedEntities) {
  const entity = String(change?.entity || '');
  const operation = String(change?.operation || 'upsert');
  const payload = change?.payload && typeof change.payload === 'object' ? change.payload : {};
  if (entity === 'scan') return; // The offline scan's resulting card/log rows are already present in the pack.
  if (allowedEntities && !allowedEntities.has(entity)) return;
  if (!MAIN_COLUMNS[entity] && !ADDRESS_COLUMNS[entity] && entity !== 'qsl_log_link') return;
  if (operation === 'delete') deleteBusinessRow(entity, payload);
  else upsertBusinessRow(entity, payload, change.base_payload);
}

function isPendingRecord(entity, row, changes = []) {
  const keyField = entity === 'qsl_log_link' ? null : KEYS[entity];
  const rowKey = entity === 'qsl_log_link'
    ? `${row?.qsl_id ?? ''}:${row?.log_id ?? ''}`
    : (keyField ? String(row?.[keyField] ?? '') : '');
  for (const change of changes) {
    const changedEntity = String(change?.entity || '');
    const payload = change?.payload && typeof change.payload === 'object' ? change.payload : {};
    if (changedEntity === entity) {
      const changeKey = entity === 'qsl_log_link'
        ? `${payload.qsl_id ?? ''}:${payload.log_id ?? ''}`
        : (keyField ? String(payload[keyField] ?? payload.id ?? payload.record_id ?? '') : '');
      if (rowKey && changeKey === rowKey) return true;
    }
    // A scan is represented by the changed card/log rows in the pack; let
    // those rows pass through the normal timestamp-aware cache merge.
  }
  return false;
}

export function exportPortableData({ theme = null } = {}) {
  const mainRows = {
    logs: db.prepare('SELECT * FROM logs ORDER BY id').all(),
    qsl_cards: db.prepare('SELECT * FROM qsl_cards ORDER BY qsl_id').all(),
    qsl_log_link: db.prepare('SELECT qsl_id, log_id FROM qsl_log_link ORDER BY qsl_id, log_id').all(),
    callsigns: db.prepare('SELECT * FROM callsigns ORDER BY callsign').all(),
    notes: db.prepare('SELECT * FROM notes ORDER BY updated_at DESC, id').all(),
    qsl_serial_counter: db.prepare('SELECT year, direction, last_serial FROM qsl_serial_counter ORDER BY year, direction').all(),
    print_queue: db.prepare('SELECT client_job_id, payload, created_at FROM print_queue ORDER BY id').all()
      .map(row => normalizePrintQueueRow({ ...row, delivery_state: 'server_pending' })).filter(Boolean),
  };
  const addressRows = {
    addresses: addressDb.prepare('SELECT * FROM addresses ORDER BY callsign').all(),
    sender_default: addressDb.prepare('SELECT * FROM sender_default ORDER BY id').all(),
  };
  const webSettings = exportPortableConfig();
  // Browser theme is local to the exporting browser. Include it only when the
  // browser explicitly supplies it; server-side mobile exports must not guess.
  delete webSettings.theme;
  Object.assign(webSettings, normalizePortableWebSettings({ theme }));

  return createPortablePack({
    sourcePlatform: 'web',
    data: { ...mainRows, ...addressRows },
    settings: { web: webSettings },
  });
}

export function importPortableData(decodedPack) {
  const { document, data, mobileState } = decodedPack;
  const completeRestore = document.scope === 'complete';
  const sourceIsMobile = document.source.platform === 'mobile';
  // Keep a rollback snapshot for both replacement and merge imports because
  // the main and address databases are separate SQLite files.
  const previous = exportDatabaseFiles();
  const previousConfig = loadConfig();
  const webSettings = document.settings?.web;
  const shouldRestoreWebSettings = completeRestore && webSettings && typeof webSettings === 'object' && !Array.isArray(webSettings);
  let restoredWebSettings = {};
  let configRestoreAttempted = false;

  const pendingChanges = sourceIsMobile && !completeRestore ? (mobileState.pending_changes || []) : [];
  const mainPendingEntities = new Set([...Object.keys(MAIN_COLUMNS), 'qsl_log_link']);
  const addressPendingEntities = new Set(Object.keys(ADDRESS_COLUMNS));
  const applyMain = () => {
    if (completeRestore) {
      for (const table of ['qsl_log_link', 'qsl_cards', 'logs', 'callsigns', 'notes', 'qsl_serial_counter', 'print_queue']) {
        db.prepare(`DELETE FROM ${table}`).run();
      }
    }
    for (const entity of ['logs', 'qsl_cards', 'callsigns', 'notes']) {
      for (const row of data[entity]) {
        if (sourceIsMobile && isPendingRecord(entity, row, pendingChanges)) continue;
        upsertBusinessRow(entity, row);
      }
    }
    for (const row of data.qsl_log_link) {
      if (sourceIsMobile && isPendingRecord('qsl_log_link', row, pendingChanges)) continue;
      upsertBusinessRow('qsl_log_link', row);
    }
    mergeSerialCounters(data.qsl_serial_counter, completeRestore);
    if (completeRestore) replacePrintQueue(data.print_queue);
    else insertPrintQueue(data.print_queue, sourceIsMobile);
    for (const change of pendingChanges) applyPendingChange(change, mainPendingEntities);
  };
  const applyAddress = () => {
    if (completeRestore) {
      addressDb.prepare('DELETE FROM sender_default').run();
      addressDb.prepare('DELETE FROM addresses').run();
    }
    for (const entity of ['addresses', 'sender_default']) {
      for (const row of data[entity]) {
        if (sourceIsMobile && isPendingRecord(entity, row, pendingChanges)) continue;
        upsertBusinessRow(entity, row);
      }
    }
    for (const change of pendingChanges) applyPendingChange(change, addressPendingEntities);
  };

  try {
    db.transaction(applyMain);
    addressDb.transaction(applyAddress);
    if (shouldRestoreWebSettings) {
      configRestoreAttempted = true;
      restoredWebSettings = restorePortableConfig(webSettings);
    }
  } catch (error) {
    try {
      importDatabaseFiles(previous.main, previous.address);
      if (configRestoreAttempted) saveConfig(previousConfig);
    } catch (rollbackError) {
      throw new Error(`Restore failed (${error.message}); rollback also failed (${rollbackError.message})`);
    }
    throw error;
  }
  return {
    mode: completeRestore ? 'replace' : 'merge',
    source: document.source.platform,
    counts: Object.fromEntries(ENTITY_NAMES.map(name => [name, data[name].length])),
    pendingChangesApplied: sourceIsMobile && !completeRestore ? (mobileState.pending_changes || []).length : 0,
    settingsRestored: Object.keys(restoredWebSettings).length > 0,
    restoredSettings: Object.keys(restoredWebSettings).length > 0 ? { web: restoredWebSettings } : {},
  };
}

export function decodeLegacyWebPack(buffer) {
  let document;
  try { document = JSON.parse(Buffer.from(buffer).toString('utf8')); }
  catch { throw new Error('The selected file is not a valid QSL Manager .pack document'); }
  if (document?.format !== PACK_FORMAT || document?.version !== 1 || document?.platform !== 'web') return null;
  const decode = (entry, name) => {
    if (!entry || entry.name !== name || entry.encoding !== 'base64' || typeof entry.data !== 'string') throw new Error(`Legacy pack is missing ${name}`);
    const bytes = Buffer.from(entry.data, 'base64');
    if (bytes.length !== Number(entry.byte_length) || sha256(bytes) !== String(entry.sha256 || '').toLowerCase()) throw new Error(`${name} checksum verification failed`);
    return bytes;
  };
  return {
    main: decode(document.databases?.main, 'qsl_manager.db'),
    address: decode(document.databases?.address, 'address.db'),
  };
}
