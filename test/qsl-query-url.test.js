import test from 'node:test';
import assert from 'node:assert/strict';
import { buildQslQueryUrl, normalizeQslQueryBaseUrl } from '../server/utils/qslQueryUrl.js';
import { readFile } from 'node:fs/promises';

 test('normalizes query base URL like the mobile client', () => {
  assert.equal(normalizeQslQueryBaseUrl('  https://qsl.example.com///  '), 'https://qsl.example.com');
  assert.equal(normalizeQslQueryBaseUrl(''), '');
});

test('builds encoded lookup links for printed label QR codes', () => {
  assert.equal(buildQslQueryUrl('https://qsl.example.com/', '26000001TC/ABC'), 'https://qsl.example.com/?q=26000001TC%2FABC');
});

test('keeps legacy plain-text payload when no lookup address is configured', () => {
  assert.equal(buildQslQueryUrl('', '26000001TC'), '26000001TC');
});

test('QSO information-page QR keeps the plain QSL text payload', async () => {
  const source = await readFile(new URL('../server/services/printService.js', import.meta.url), 'utf8');
  assert.match(source, /const qrDataUrl = await QRCode\.toDataURL\(qslId,/);
  assert.match(source, /const finalQrDataUrl = await QRCode\.toDataURL\(labelQrContent,/);
  assert.match(source, /qrDataUrl = await QRCode\.toDataURL\(labelQrContent,/);
});

test('all print HTML endpoints pass the configured query address', async () => {
  const source = await readFile(new URL('../server/routes/print.js', import.meta.url), 'utf8');
  assert.equal((source.match(/loadConfig\(\)\.qsl_query_base_url/g) || []).length, 3);
});
