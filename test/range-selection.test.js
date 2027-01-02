import test from 'node:test';
import assert from 'node:assert/strict';
import { expandContiguousSelection } from '../src/utils/rangeSelection.js';

const rows = [{ id: 10 }, { id: 20 }, { id: 30 }, { id: 40 }, { id: 50 }];

test('range selection includes both endpoints and every row between them', () => {
  assert.deepEqual(expandContiguousSelection(rows, [20, 40], 'id'), {
    ok: true,
    keys: [20, 30, 40],
    count: 3,
  });
});

test('range selection works when endpoints are selected in reverse order', () => {
  assert.deepEqual(expandContiguousSelection(rows, [50, 20], 'id').keys, [20, 30, 40, 50]);
});

test('range selection requires exactly two visible, distinct endpoints', () => {
  assert.equal(expandContiguousSelection(rows, [20], 'id').ok, false);
  assert.equal(expandContiguousSelection(rows, [20, 40, 50], 'id').ok, false);
  assert.equal(expandContiguousSelection(rows, [20, 99], 'id').ok, false);
  assert.equal(expandContiguousSelection(rows, [20, 20], 'id').ok, false);
});
