import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInventoryTimestamp } from '../server/utils/qslBackfill.js';

test('backfill timestamp defaults to December 31 at 08:00:00 of the selected year', () => {
  assert.deepEqual(normalizeInventoryTimestamp(2024), { timestamp: '2024-12-31 08:00:00', date: '20241231', created_at: '2024-12-31 08:00:00' });
});

test('manual backfill timestamp preserves the selected wall-clock value', () => {
  assert.deepEqual(normalizeInventoryTimestamp(2022, '2022-06-15 14:25:36'), { timestamp: '2022-06-15 14:25:36', date: '20220615', created_at: '2022-12-31 08:00:00' });
});

test('invalid years and impossible dates are rejected', () => {
  assert.throws(() => normalizeInventoryTimestamp(1999), /2000 至 2099/);
  assert.throws(() => normalizeInventoryTimestamp(2026, '2026-02-30 08:00:00'), /有效的日期时间/);
  assert.throws(() => normalizeInventoryTimestamp(2026, 'not-a-date'), /格式无效/);
});
