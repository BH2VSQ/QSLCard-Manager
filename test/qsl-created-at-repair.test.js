import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCreatedAtUpdatesFromUpdatedAt } from '../server/utils/qslCreatedAtRepair.js';

test('creation-time repair copies each card updated_at into created_at', () => {
  const cards = [
    { qsl_id: '03TC', updated_at: '2027-01-02 10:00:03' },
    { qsl_id: '01TC', updated_at: '2027-01-02 10:00:01' },
    { qsl_id: '02TC', updated_at: '2027-01-02T10:00:02.000Z' },
  ];
  assert.deepEqual(buildCreatedAtUpdatesFromUpdatedAt(cards), [
    { qsl_id: '03TC', created_at: '2027-01-02 10:00:03' },
    { qsl_id: '01TC', created_at: '2027-01-02 10:00:01' },
    { qsl_id: '02TC', created_at: '2027-01-02 10:00:02' },
  ]);
});

test('creation-time repair rejects a card with an invalid updated_at value', () => {
  assert.throws(
    () => buildCreatedAtUpdatesFromUpdatedAt([{ qsl_id: 'BADTC', updated_at: null }]),
    /更新时间无效/,
  );
});

test('empty selection yields no timestamp updates', () => {
  assert.deepEqual(buildCreatedAtUpdatesFromUpdatedAt([]), []);
});
