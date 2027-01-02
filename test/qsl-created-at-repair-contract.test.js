import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');

test('QSL creation-time repair endpoint validates same direction and updates transactionally', () => {
  const route = read('server/routes/qsl.js');
  assert.match(route, /router\.post\('\/repair-created-at'/);
  assert.match(route, /创建时间修正只能选择同一方向的发卡或收卡编号/);
  assert.match(route, /SELECT qsl_id, direction, updated_at FROM qsl_cards/);
  assert.match(route, /buildCreatedAtUpdatesFromUpdatedAt\(cards\)/);
  assert.match(
    route,
    /db\.transaction\(\(\) => \{\s*for \(const item of updates\) update\.run\(item\.created_at, item\.qsl_id\);\s*\}\);/
  );
  assert.doesNotMatch(
    route,
    /for \(const item of updates\) update\.run\(item\.created_at, item\.qsl_id\);\s*\}\)\(\);/
  );
  assert.match(route, /UPDATE qsl_cards SET created_at = \? WHERE qsl_id = \?/);
  assert.doesNotMatch(route, /UPDATE qsl_cards SET created_at = \?, updated_at = \?/);
  const helper = read('server/utils/qslCreatedAtRepair.js');
  assert.match(helper, /parseUtcTimestamp\(card\.updated_at\)/);
});

test('web card management exposes a direction-restricted bulk creation-time repair action', () => {
  const api = read('src/api/qsl.js');
  const page = read('src/pages/CardManagement.jsx');
  assert.match(api, /repairCreatedAt: \(qslIds\) => apiClient\.post\('\/qsl\/repair-created-at'/);
  assert.match(page, /handleRepairCreatedAt/);
  assert.match(page, /修正创建时间/);
  assert.match(page, /该卡片当前记录的更新时间/);
  assert.match(page, /disabled: selectedCardsForBulk\.length > 0/);
  assert.match(page, /不能同时选择/);
});

test('QSL backfill separates the real creation timestamp from inventory processing time', () => {
  const backfill = read('server/utils/qslBackfill.js');
  assert.match(backfill, /created_at: formatUtcSqlTimestamp\(now\)/);
  assert.doesNotMatch(backfill, /created_at: `\$\{numericYear\}-12-31/);
});


test('card and log management expose inclusive cross-page range selection', () => {
  const helper = read('src/utils/rangeSelection.js');
  const cards = read('src/pages/CardManagement.jsx');
  const logs = read('src/pages/LogManagement.jsx');
  assert.match(helper, /rows\.slice\(start, end \+ 1\)/);
  assert.match(cards, /expandContiguousSelection\(filteredCards, selectedCardKeys, 'qsl_id'\)/);
  assert.match(cards, /preserveSelectedRowKeys: true/);
  assert.match(cards, /范围选择（首尾两条）/);
  assert.match(cards, /同时包含发卡和收卡编号/);
  assert.match(logs, /expandContiguousSelection\(orderedLogs, selectedRowKeys, 'id'\)/);
  assert.match(logs, /preserveSelectedRowKeys: true/);
  assert.match(logs, /limit: Math\.max\(1, Number\(pagination\.total\)/);
  assert.match(logs, /范围选择（首尾两条）/);
});
