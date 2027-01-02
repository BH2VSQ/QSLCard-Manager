import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAdifUtcTime } from '../server/utils/utcTime.js';
import { parseADIF } from '../server/utils/adifParser.js';

test('four-digit UTC time means HHmm and receives zero seconds', () => {
  assert.equal(normalizeAdifUtcTime('1234'), '123400');
  assert.equal(normalizeAdifUtcTime('0000'), '000000');
});

test('six-digit UTC time is preserved', () => {
  assert.equal(normalizeAdifUtcTime('123456'), '123456');
});

test('ADIF parser normalizes TIME_ON and TIME_OFF', () => {
  const [record] = parseADIF('<CALL:5>BH2VS<QSO_DATE:8>20270102<TIME_ON:4>1234<TIME_OFF:6>123456<EOR>');
  assert.equal(record.time_on, '123400');
  assert.equal(record.time_off, '123456');
});
