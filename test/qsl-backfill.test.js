import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeInventoryTimestamp } from '../server/utils/qslBackfill.js';

test('inventory default remains year-end UTC but card creation time is the actual current UTC time', () => {
  const now = new Date('2027-01-02T12:34:56.000Z');
  assert.deepEqual(normalizeInventoryTimestamp(2024, null, now), {
    timestamp: '2024-12-31 08:00:00',
    date: '20241231',
    created_at: '2027-01-02 12:34:56',
  });
});

test('manual inventory timestamp is normalized to UTC and creation time stays current', () => {
  const now = new Date('2027-01-02T12:34:56.000Z');
  assert.deepEqual(normalizeInventoryTimestamp(2022, '2022-06-15T14:25:36+08:00', now), {
    timestamp: '2022-06-15 06:25:36',
    date: '20220615',
    created_at: '2027-01-02 12:34:56',
  });
});

test('invalid years and impossible dates are rejected', () => {
  assert.throws(() => normalizeInventoryTimestamp(1999), /2000 至 2099/);
  assert.throws(() => normalizeInventoryTimestamp(2026, '2026-02-30 08:00:00'), /有效的日期时间|格式无效/);
  assert.throws(() => normalizeInventoryTimestamp(2026, 'not-a-date'), /格式无效/);
});
