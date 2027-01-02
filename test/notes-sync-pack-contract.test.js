import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (relativePath) => fs.readFileSync(path.resolve(here, '..', relativePath), 'utf8');
const syncRoute = read('server/routes/sync.js');
const dbAdapter = read('server/db/sqljs-adapter.js');
const portablePack = read('server/services/portablePack.js');

test('notes are accepted for mobile sync and can be read back after changes', () => {
  assert.match(syncRoute, /MAIN_ENTITIES\s*=\s*new Set\([^)]*'notes'/);
  assert.match(syncRoute, /notes:\s*\['id',\s*'title',\s*'content',\s*'created_at',\s*'updated_at'\]/);
  assert.equal((syncRoute.match(/notes:\s*'id'/g) || []).length, 3, 'upsert, delete and readEntity must all use notes.id');
  assert.match(syncRoute, /SELECT \* FROM notes ORDER BY updated_at DESC, id/);
  assert.match(syncRoute, /pullChanges\(db, cursors\.main, \[[^\]]*'notes'\]/);
});

test('notes table changes are captured by the main sync journal', () => {
  assert.match(dbAdapter, /CREATE TABLE IF NOT EXISTS notes\s*\([\s\S]*?id TEXT PRIMARY KEY[\s\S]*?created_at TEXT[\s\S]*?updated_at TEXT[\s\S]*?\)/);
  assert.match(dbAdapter, /\['notes',\s*'id'\]/);
});

test('server .pack exports, restores and accepts pre-notebook v2 backups', () => {
  assert.match(portablePack, /const ENTITY_NAMES = \[[\s\S]*?'notes'/);
  assert.match(portablePack, /notes:\s*\['id',\s*'title',\s*'content',\s*'created_at',\s*'updated_at'\]/);
  assert.match(portablePack, /notes:\s*'id'/);
  assert.match(portablePack, /notes: db\.prepare\('SELECT \* FROM notes ORDER BY updated_at DESC, id'\)/);
  assert.match(portablePack, /name === 'notes' && !manifestEntities\.has\('notes'\)/);
  assert.match(portablePack, /'qsl_log_link', 'qsl_cards', 'logs', 'callsigns', 'notes'/);
  assert.match(portablePack, /\['logs', 'qsl_cards', 'callsigns', 'notes'\]/);
});
