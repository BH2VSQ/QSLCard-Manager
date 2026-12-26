import { db } from '../db/database.js';

// Queue entries are persisted in SQLite. The in-memory array is retained for
// compatibility with the existing HTML generation routes, while all writes
// are mirrored to disk so a restart cannot silently discard pending labels.
db.prepare(`
  CREATE TABLE IF NOT EXISTS print_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_job_id TEXT UNIQUE,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`).run();

const loadQueue = () => db.prepare('SELECT payload FROM print_queue ORDER BY id').all()
  .map(row => {
    try { return JSON.parse(row.payload); } catch { return null; }
  })
  .filter(Boolean);

export const printQueue = loadQueue();
export const queueIdCounter = {
  value: printQueue.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1,
};

export function enqueuePrintQueueItem(item, clientJobId = null) {
  if (clientJobId) {
    const existing = db.prepare('SELECT payload FROM print_queue WHERE client_job_id = ?').get(clientJobId);
    if (existing?.payload) {
      try { return JSON.parse(existing.payload); } catch { /* replace corrupt legacy row below */ }
    }
  }

  const queueItem = { ...item, id: queueIdCounter.value++ };
  const createdAt = queueItem.created_at || new Date().toISOString();
  queueItem.created_at = createdAt;
  const result = db.prepare(`
    INSERT INTO print_queue (client_job_id, payload, created_at)
    VALUES (?, ?, ?)
  `).run(clientJobId, JSON.stringify(queueItem), createdAt);
  queueItem.id = result.lastInsertRowid || queueItem.id;
  db.prepare('UPDATE print_queue SET payload = ? WHERE id = ?').run(JSON.stringify(queueItem), queueItem.id);
  printQueue.push(queueItem);
  queueIdCounter.value = Math.max(queueIdCounter.value, queueItem.id + 1);
  return queueItem;
}

export function persistPrintQueueItem(item) {
  const existing = db.prepare('SELECT id FROM print_queue WHERE id = ?').get(item.id);
  if (existing) {
    db.prepare('UPDATE print_queue SET payload = ?, created_at = ? WHERE id = ?')
      .run(JSON.stringify(item), item.created_at || new Date().toISOString(), item.id);
  } else {
    db.prepare('INSERT INTO print_queue (id, payload, created_at) VALUES (?, ?, ?)')
      .run(item.id, JSON.stringify(item), item.created_at || new Date().toISOString());
  }
}

export function removePrintQueueItem(queueId) {
  const index = printQueue.findIndex(item => Number(item.id) === Number(queueId));
  if (index < 0) return false;
  printQueue.splice(index, 1);
  db.prepare('DELETE FROM print_queue WHERE id = ?').run(queueId);
  return true;
}

export function clearPrintQueue() {
  printQueue.length = 0;
  db.prepare('DELETE FROM print_queue').run();
  // Keep monotonically increasing IDs. Reusing IDs could let stale clients
  // accidentally refer to a different queue item after a clear operation.
  const current = db.prepare("SELECT COALESCE(MAX(id), 0) AS max_id FROM sqlite_sequence WHERE name = 'print_queue'").get();
  queueIdCounter.value = Math.max(queueIdCounter.value, Number(current?.max_id || 0) + 1);
}

export function findPrintQueueItem(queueId) {
  return printQueue.find(item => Number(item.id) === Number(queueId)) || null;
}

export function findPrintQueueItemByClientId(clientJobId) {
  const row = db.prepare('SELECT payload FROM print_queue WHERE client_job_id = ?').get(clientJobId);
  if (!row?.payload) return null;
  try { return JSON.parse(row.payload); } catch { return null; }
}


/** Refresh the in-memory compatibility list after a full database restore. */
export function reloadPrintQueueFromDatabase() {
  db.prepare(`
    CREATE TABLE IF NOT EXISTS print_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_job_id TEXT UNIQUE,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `).run();
  const restored = loadQueue();
  printQueue.splice(0, printQueue.length, ...restored);
  const maximumId = restored.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0);
  const sequence = db.prepare("SELECT COALESCE(MAX(seq), 0) AS max_id FROM sqlite_sequence WHERE name = 'print_queue'").get();
  queueIdCounter.value = Math.max(maximumId, Number(sequence?.max_id || 0)) + 1;
}
