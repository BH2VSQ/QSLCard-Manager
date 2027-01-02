import express from 'express';
import { db, addressDb } from '../db/database.js';
import { enqueuePrintQueueItem } from '../services/printQueueStore.js';
import { formatUtcSqlTimestamp, parseUtcTimestamp } from '../utils/utcTime.js';

const router = express.Router();

function parseTimestamp(value) {
  return parseUtcTimestamp(value);
}

function normalizeRowTimestamps(row) {
  if (!row) return row;
  const normalized = { ...row };
  for (const field of ['created_at', 'updated_at', 'processed_at']) {
    const timestamp = parseTimestamp(normalized[field]);
    if (Number.isFinite(timestamp)) normalized[field] = new Date(timestamp).toISOString();
  }
  return normalized;
}
const MAIN_ENTITIES = new Set(['logs', 'qsl_cards', 'qsl_log_link', 'callsigns', 'notes']);
const ADDRESS_ENTITIES = new Set(['addresses', 'sender_default']);
const COLUMNS = {
  logs: ['id', 'sort_id', 'my_callsign', 'station_callsign', 'qso_date', 'time_on', 'time_off', 'band', 'band_rx', 'freq', 'freq_rx', 'mode', 'submode', 'rst_sent', 'rst_rcvd', 'tx_pwr', 'comment', 'notes', 'adif_blob', 'qsl_sent', 'qsl_rcvd', 'qsl_sent_date', 'qsl_rcvd_date', 'sat_name', 'sat_mode', 'prop_mode', 'my_gridsquare', 'gridsquare', 'repeater_callsign', 'repeater_location', 'uplink_freq', 'downlink_freq', 'created_at', 'updated_at'],
  qsl_cards: ['qsl_id', 'direction', 'status', 'processed_at', 'created_at', 'updated_at'],
  qsl_log_link: ['qsl_id', 'log_id'],
  callsigns: ['callsign'],
  notes: ['id', 'title', 'content', 'created_at', 'updated_at'],
  addresses: ['callsign', 'name', 'phone', 'postal_code', 'country', 'address', 'created_at', 'updated_at'],
  sender_default: ['id', 'name', 'phone', 'address', 'postal_code', 'country', 'updated_at'],
};

function cleanPayload(entity, payload) {
  const allowed = COLUMNS[entity];
  if (!allowed || !payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  return Object.fromEntries(Object.entries(payload).filter(([key, value]) => allowed.includes(key) && value !== undefined));
}

function sameValue(left, right) {
  if (left === right) return true;
  if (left == null || right == null) return left == null && right == null;
  return String(left) === String(right);
}

function upsert(entity, payload, basePayload = null) {
  let clean = cleanPayload(entity, payload);
  for (const field of ['created_at', 'updated_at', 'processed_at']) {
    if (Object.hasOwn(clean, field) && clean[field] != null && clean[field] !== '') {
      const timestamp = parseUtcTimestamp(clean[field]);
      if (Number.isFinite(timestamp)) clean[field] = formatUtcSqlTimestamp(new Date(timestamp));
    }
  }
  if (entity === 'qsl_log_link') {
    if (!clean.qsl_id || !clean.log_id) throw new Error('qsl_log_link requires qsl_id and log_id');
    db.prepare('INSERT OR REPLACE INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)').run(clean.qsl_id, clean.log_id);
    return;
  }

  const keys = { logs: 'id', qsl_cards: 'qsl_id', callsigns: 'callsign', notes: 'id', addresses: 'callsign', sender_default: 'id' };
  const key = keys[entity];
  const target = ADDRESS_ENTITIES.has(entity) ? addressDb : db;
  if (!key || clean[key] == null) throw new Error(`Missing key for ${entity}`);
  const existing = target.prepare(`SELECT * FROM ${entity} WHERE ${key} = ?`).get(clean[key]);

  if (existing && basePayload && typeof basePayload === 'object' && !Array.isArray(basePayload)) {
    const incomingTime = parseTimestamp(clean.updated_at);
    const existingTime = parseTimestamp(existing.updated_at);
    const incomingWins = !Number.isFinite(existingTime) || (Number.isFinite(incomingTime) && incomingTime >= existingTime);
    const merged = { ...existing, ...clean };
    for (const column of COLUMNS[entity]) {
      if ([key, 'created_at', 'updated_at'].includes(column) || !Object.hasOwn(clean, column)) continue;
      const hasBase = Object.hasOwn(basePayload, column);
      const localChanged = !hasBase || !sameValue(clean[column], basePayload[column]);
      const remoteChanged = hasBase && !sameValue(existing[column], basePayload[column]);
      if (localChanged && remoteChanged && !sameValue(clean[column], existing[column])) {
        merged[column] = incomingWins ? clean[column] : existing[column];
      } else if (localChanged) {
        merged[column] = clean[column];
      } else {
        // The phone did not edit this field, so retain the current server value.
        merged[column] = existing[column];
      }
    }
    merged[key] = clean[key];
    merged.created_at = existing.created_at || clean.created_at;
    if (Number.isFinite(incomingTime) && Number.isFinite(existingTime)) {
      merged.updated_at = incomingTime >= existingTime ? clean.updated_at : existing.updated_at;
    } else {
      merged.updated_at = clean.updated_at || existing.updated_at;
    }
    clean = cleanPayload(entity, merged);
  } else if (existing) {
    const incomingTime = parseTimestamp(clean.updated_at);
    const existingTime = parseTimestamp(existing.updated_at);
    if (Number.isFinite(incomingTime) && Number.isFinite(existingTime) && incomingTime < existingTime) return;
  }

  const columns = COLUMNS[entity].filter(column => Object.hasOwn(clean, column));
  if (!columns.length) throw new Error(`No valid fields for ${entity}`);
  const placeholders = columns.map(() => '?').join(', ');
  const updates = columns.filter(column => column !== key);
  const sql = `INSERT INTO ${entity} (${columns.join(', ')}) VALUES (${placeholders}) ON CONFLICT(${key}) DO UPDATE SET ${updates.map(column => `${column}=excluded.${column}`).join(', ') || `${key}=excluded.${key}`}`;
  target.prepare(sql).run(...columns.map(column => clean[column] ?? null));

  // An offline phone may create a QSL number using its cached serial watermark.
  // Advance the server watermark when that card is accepted so later server-side
  // allocations never move the counter backwards or reuse a lower serial.
  if (entity === 'qsl_cards') {
    const match = /^(\d{2})(\d{6})(RC|TC)[0-9A-F]{16}$/i.exec(String(clean.qsl_id || ''));
    if (match) {
      const year = match[1];
      const serial = Number(match[2]);
      const direction = match[3].toUpperCase();
      const current = db.prepare('SELECT last_serial FROM qsl_serial_counter WHERE year = ? AND direction = ?').get(year, direction);
      if (!current || Number(current.last_serial || 0) < serial) {
        db.prepare('INSERT OR REPLACE INTO qsl_serial_counter (year, direction, last_serial) VALUES (?, ?, ?)')
          .run(year, direction, serial);
      }
    }
  }
}

function remove(entity, payload) {
  if (entity === 'qsl_log_link') {
    db.prepare('DELETE FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?').run(payload.qsl_id, payload.log_id);
    return;
  }
  const keys = { logs: 'id', qsl_cards: 'qsl_id', callsigns: 'callsign', notes: 'id', addresses: 'callsign', sender_default: 'id' };
  const key = keys[entity];
  if (!key) throw new Error(`Unsupported delete entity: ${entity}`);
  const target = ADDRESS_ENTITIES.has(entity) ? addressDb : db;
  const recordKey = payload[key] ?? payload.id ?? payload.record_id;
  if (entity === 'logs') {
    db.prepare('DELETE FROM qsl_log_link WHERE log_id = ?').run(Number(recordKey));
  }
  if (entity !== 'qsl_log_link' && payload.deleted_at) {
    const existing = target.prepare(`SELECT updated_at FROM ${entity} WHERE ${key} = ?`).get(recordKey);
    const deletedAt = parseTimestamp(payload.deleted_at);
    const updatedAt = parseTimestamp(existing?.updated_at);
    if (Number.isFinite(deletedAt) && Number.isFinite(updatedAt) && deletedAt < updatedAt) return;
  }
  target.prepare(`DELETE FROM ${entity} WHERE ${key} = ?`).run(recordKey);
}

function applyScan(payload) {
  const qslId = String(payload.qsl_id || '');
  const card = db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(qslId);
  if (!card) throw new Error(`QSL card not found: ${qslId}`);
  const direction = card.direction;
  if (direction !== 'TC' && direction !== 'RC') throw new Error(`Invalid QSL direction: ${direction}`);
  const date = String(payload.date || new Date().toISOString().slice(0, 10).replaceAll('-', ''));
  if (!/^\d{8}$/.test(date)) throw new Error('Invalid scan date; expected YYYYMMDD');
  const dateField = direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
  const status = direction === 'TC' ? 'out_stock' : 'in_stock';
  const processedAt = String(payload.processed_at || `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)} 08:00:00`);
  const logs = db.prepare('SELECT log_id FROM qsl_log_link WHERE qsl_id = ?').all(qslId);
  const logIds = logs.map(row => Number(row.log_id));
  if (!logIds.length) throw new Error(`No associated logs found for ${qslId}`);
  const placeholders = logIds.map(() => '?').join(',');
  const latest = db.prepare(`SELECT MAX(${dateField}) AS latest_date FROM logs WHERE id IN (${placeholders})`).get(...logIds)?.latest_date;
  // An old offline operation may arrive after a newer scan from another client.
  // Do not move inventory dates or state backwards when merging that delayed write.
  if (!latest || String(latest) <= date) {
    db.prepare(`UPDATE logs SET ${dateField} = ?, updated_at = CURRENT_TIMESTAMP WHERE id IN (${placeholders})`)
      .run(date, ...logIds);
    db.prepare('UPDATE qsl_cards SET status = ?, processed_at = ?, updated_at = CURRENT_TIMESTAMP WHERE qsl_id = ?')
      .run(status, processedAt, qslId);
  }
}

function applyChange(change) {
  const entity = String(change.entity || '');
  const operation = String(change.operation || 'upsert');
  const payload = change.payload && typeof change.payload === 'object' ? change.payload : {};
  if (entity === 'scan') {
    applyScan(payload);
    return;
  }
  if (!MAIN_ENTITIES.has(entity) && !ADDRESS_ENTITIES.has(entity)) {
    throw new Error(`Unsupported sync entity: ${entity}`);
  }
  if (operation === 'delete') remove(entity, payload);
  else upsert(entity, payload, change.base_payload);
}

function readEntity(entity, recordId) {
  if (entity === 'qsl_log_link') {
    const [qslId, logId] = String(recordId).split(':');
    return db.prepare('SELECT qsl_id, log_id FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?').get(qslId, Number(logId)) || null;
  }
  const keys = { logs: 'id', qsl_cards: 'qsl_id', callsigns: 'callsign', notes: 'id', addresses: 'callsign', sender_default: 'id' };
  const key = keys[entity];
  if (!key) return null;
  const target = ADDRESS_ENTITIES.has(entity) ? addressDb : db;
  const data = target.prepare(`SELECT * FROM ${entity} WHERE ${key} = ?`).get(entity === 'logs' ? Number(recordId) : recordId) || null;
  return normalizeRowTimestamps(data);
}

function snapshot() {
  const cards = db.prepare('SELECT * FROM qsl_cards ORDER BY created_at DESC').all().map(card => ({
    ...card,
    log_ids: db.prepare('SELECT log_id FROM qsl_log_link WHERE qsl_id = ?').all(card.qsl_id).map(row => Number(row.log_id)),
  }));
  const data = {
    logs: db.prepare('SELECT * FROM logs ORDER BY id').all().map(normalizeRowTimestamps),
    qsl_cards: cards.map(normalizeRowTimestamps),
    qsl_log_link: db.prepare('SELECT qsl_id, log_id FROM qsl_log_link').all(),
    callsigns: db.prepare('SELECT * FROM callsigns ORDER BY callsign').all(),
    notes: db.prepare('SELECT * FROM notes ORDER BY updated_at DESC, id').all().map(normalizeRowTimestamps),
    addresses: addressDb.prepare('SELECT * FROM addresses ORDER BY callsign').all().map(normalizeRowTimestamps),
    sender_default: normalizeRowTimestamps(addressDb.prepare('SELECT * FROM sender_default WHERE id = 1').get() || null),
    // These two entities are part of the portable database format too. They
    // were previously exported by .pack but omitted from the mobile bootstrap.
    qsl_serial_counter: db.prepare('SELECT year, direction, last_serial FROM qsl_serial_counter ORDER BY year, direction').all(),
    print_queue: db.prepare('SELECT id, client_job_id, payload, created_at FROM print_queue ORDER BY id').all(),
  };
  const recordCounts = Object.fromEntries(
    ['logs', 'qsl_cards', 'qsl_log_link', 'callsigns', 'notes', 'addresses', 'qsl_serial_counter', 'print_queue']
      .map(entity => [entity, data[entity].length]),
  );
  recordCounts.sender_default = data.sender_default ? 1 : 0;
  return {
    ...data,
    snapshot_meta: {
      version: 2,
      complete: true,
      generated_at: new Date().toISOString(),
      record_counts: recordCounts,
    },
  };
}

function pullChanges(target, cursor, entities, limit = 500) {
  const safeCursor = Math.max(0, Number(cursor) || 0);
  const placeholders = entities.map(() => '?').join(',');
  const rows = target.prepare(`
    SELECT MAX(seq) AS seq, entity, entity_id, MAX(changed_at) AS changed_at
    FROM sync_events
    WHERE seq > ? AND entity IN (${placeholders})
    GROUP BY entity, entity_id
    ORDER BY seq ASC
    LIMIT ?
  `).all(safeCursor, ...entities, limit);
  const changes = rows.map(row => {
    const data = readEntity(row.entity, row.entity_id);
    return {
      seq: Number(row.seq),
      entity: row.entity,
      record_id: row.entity_id,
      operation: data ? 'upsert' : 'delete',
      changed_at: row.changed_at,
      data,
    };
  });
  const nextCursor = changes.length ? Math.max(...changes.map(change => change.seq)) : safeCursor;
  return { changes, nextCursor, hasMore: rows.length === limit };
}

router.post('/', (req, res) => {
  try {
    const body = req.body || {};
    const cursors = body.cursors || {};
    const acknowledged = [];
    const errors = [];

    for (const change of Array.isArray(body.changes) ? body.changes : []) {
      const changeId = String(change.change_id || '');
      if (!changeId) {
        errors.push({ change_id: null, error: 'change_id is required' });
        continue;
      }
      const processed = db.prepare('SELECT change_id FROM sync_processed WHERE change_id = ?').get(changeId);
      if (processed) {
        acknowledged.push(changeId);
        continue;
      }
      try {
        applyChange(change);
        db.prepare('INSERT INTO sync_processed (change_id) VALUES (?)').run(changeId);
        acknowledged.push(changeId);
      } catch (error) {
        errors.push({ change_id: changeId, error: error.message });
      }
    }

    const printJobsAcknowledged = [];
    for (const job of Array.isArray(body.print_jobs) ? body.print_jobs : []) {
      const clientJobId = String(job.client_job_id || '');
      if (!clientJobId || !job.payload || typeof job.payload !== 'object') continue;
      try {
        const payload = { ...job.payload, status: job.payload.status || 'ready' };
        if (payload.type === 'qsl_label' && payload.qsl_id && !Array.isArray(payload.logs)) {
          payload.logs = db.prepare(`
            SELECT l.* FROM logs l JOIN qsl_log_link ll ON l.id = ll.log_id
            WHERE ll.qsl_id = ? ORDER BY l.qso_date, l.time_on
          `).all(payload.qsl_id);
        }
        enqueuePrintQueueItem({ ...payload, created_at: payload.created_at || new Date().toISOString() }, clientJobId);
        printJobsAcknowledged.push(clientJobId);
      } catch (error) {
        errors.push({ client_job_id: clientJobId, error: error.message });
      }
    }

    const mainPull = pullChanges(db, cursors.main, ['logs', 'qsl_cards', 'qsl_log_link', 'callsigns', 'notes']);
    const addressPull = pullChanges(addressDb, cursors.address, ['addresses', 'sender_default']);
    const response = {
      success: true,
      acknowledged,
      print_jobs_acknowledged: printJobsAcknowledged,
      cursors: { main: mainPull.nextCursor, address: addressPull.nextCursor },
      has_more: { main: mainPull.hasMore, address: addressPull.hasMore },
      changes: [...mainPull.changes, ...addressPull.changes].sort((a, b) => a.seq - b.seq),
      errors,
    };
    if (body.bootstrap === true) response.snapshot = snapshot();
    res.json(response);
  } catch (error) {
    console.error('Sync error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

export default router;
