import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('QSL API provides transactional card-number reallocation', () => {
  const route = read('server/routes/qsl.js');
  assert.match(route, /router\.post\('\/reassign'/);
  assert.match(route, /db\.transaction\(\(\) => \{/);
  assert.match(route, /QSLIDGenerator\.generate\(direction, year\)/);
  assert.match(route, /DELETE FROM qsl_log_link WHERE qsl_id = \? AND log_id = \?/);
  assert.match(route, /INSERT INTO qsl_log_link \(qsl_id, log_id\) VALUES \(\?, \?\)/);
  assert.match(route, /UPDATE logs SET \$\{statusField\} = 'Y'/);
});

test('QSL API provides transactional batch inventory processing', () => {
  const route = read('server/routes/qsl.js');
  assert.match(route, /router\.post\('\/batch-process'/);
  assert.match(route, /批量出入库只能选择同一方向的卡片/);
  assert.match(route, /UPDATE qsl_cards SET status = \?, processed_at = \?, updated_at = \? WHERE qsl_id = \?/);
  assert.match(route, /UPDATE logs SET \$\{statusField\} = 'Y', \$\{dateField\} = \?/);
});

test('web card and log management expose reallocation and batch inventory actions', () => {
  const api = read('src/api/qsl.js');
  const cards = read('src/pages/CardManagement.jsx');
  const logs = read('src/pages/LogManagement.jsx');
  assert.match(api, /reassign: \(data\) => apiClient\.post\('\/qsl\/reassign', data\)/);
  assert.match(api, /batchProcess: \(qslIds\) => apiClient\.post\('\/qsl\/batch-process'/);
  assert.match(cards, /handleReassign/);
  assert.match(cards, /handleBatchInventory/);
  assert.match(cards, /Modal\.confirm\(\{/);
  assert.match(cards, /rowSelection=\{rowSelection\}/);
  assert.match(logs, /handleReassignQsl/);
});

test('web card management enables multi-select print for completed outbound and inbound cards', () => {
  const cards = read('src/pages/CardManagement.jsx');
  assert.match(cards, /const canBatchPrint = \['pending_out', 'pending_in', 'out_stock', 'in_stock'\]\.includes\(activeTab\)/);
  assert.match(cards, /const selected = filteredCards\.filter\(\(card\) => selectedCardKeys\.includes\(card\.qsl_id\)\)/);
  assert.match(cards, /加入打印队列 \({selectedCardKeys\.length}\)/);
});
