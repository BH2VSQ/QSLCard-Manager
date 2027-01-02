import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeQslYear } from '../server/utils/qslYear.js';

test('normalizes a selected four-digit year to the existing two-digit QSL prefix', () => {
  assert.deepEqual(normalizeQslYear(2026), { fullYear: 2026, yearCode: '26' });
  assert.deepEqual(normalizeQslYear('2027'), { fullYear: 2027, yearCode: '27' });
});

test('uses the current-year fallback when no year is supplied', () => {
  assert.deepEqual(normalizeQslYear(undefined, 2027), { fullYear: 2027, yearCode: '27' });
});

test('rejects values that cannot be represented safely by the QSL year prefix', () => {
  for (const year of [1999, 2100, 27, 'not-a-year', 2027.5]) {
    assert.throws(() => normalizeQslYear(year), /2000 至 2099/);
  }
});
