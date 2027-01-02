import test from 'node:test';
import assert from 'node:assert/strict';
import { formatUtcSqlTimestamp, parseUtcTimestamp } from '../server/utils/utcTime.js';

test('SQL timestamp format is UTC and uses a 24-hour clock', () => {
  assert.equal(formatUtcSqlTimestamp(new Date('2027-01-02T20:26:45.000Z')), '2027-01-02 20:26:45');
});

test('timezone-less legacy SQL timestamps are interpreted as UTC', () => {
  assert.equal(parseUtcTimestamp('2027-01-02 20:26:45'), Date.parse('2027-01-02T20:26:45Z'));
});

test('timestamps with offsets are converted to UTC', () => {
  assert.equal(formatUtcSqlTimestamp(new Date(parseUtcTimestamp('2027-01-02T08:00:00+08:00'))), '2027-01-02 00:00:00');
});
