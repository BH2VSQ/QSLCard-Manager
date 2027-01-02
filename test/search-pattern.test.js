import test from 'node:test';
import assert from 'node:assert/strict';
import { toSqlLikePattern } from '../server/utils/sqlLikePattern.js';
import { matchesWildcard } from '../src/utils/wildcardSearch.js';

test('SQL search wildcard matches the requested prefix and suffix', () => {
  assert.equal(toSqlLikePattern('B*CRA'), 'B%CRA');
});

test('SQL search without wildcard preserves contains behavior', () => {
  assert.equal(toSqlLikePattern('BH2VSQ'), '%BH2VSQ%');
});

test('QSL prefix search without wildcard preserves prefix behavior', () => {
  assert.equal(toSqlLikePattern('2027TC', { defaultMatch: 'prefix' }), '2027TC%');
});

test('SQL LIKE metacharacters from user input are escaped literally', () => {
  assert.equal(toSqlLikePattern('B%_\\CRA'), '%B\\%\\_\\\\CRA%');
});

test('local filtering supports anchored wildcard patterns', () => {
  assert.equal(matchesWildcard('B2CRA', 'B*CRA'), true);
  assert.equal(matchesWildcard('B0CRA', 'B*CRA'), true);
  assert.equal(matchesWildcard('AB2CRA', 'B*CRA'), false);
  assert.equal(matchesWildcard('B2CRAX', 'B*CRA'), false);
});

test('local filtering without wildcard preserves substring behavior', () => {
  assert.equal(matchesWildcard('BH2VSQ', 'H2V'), true);
  assert.equal(matchesWildcard('BH2VSQ', 'B+V'), false);
});

test('QSL comment and satellite labels use the archived 6pt size without field prefixes', async () => {
  const { readFile } = await import('node:fs/promises');
  const printService = await readFile(new URL('../server/services/printService.js', import.meta.url), 'utf8');
  assert.equal(printService.includes('fitLabelTextFontSize'), false);

  const start = printService.indexOf('    .comment,\n    .info {');
  const end = printService.indexOf('    /* 行分隔线', start);
  assert.ok(start >= 0 && end > start, 'comment/info CSS block exists');
  const metadataCss = printService.slice(start, end);
  assert.match(metadataCss, /font-size:\s*6pt/);
  assert.match(metadataCss, /white-space:\s*nowrap/);
  assert.match(metadataCss, /text-align:\s*left\s*!important/);
  assert.match(metadataCss, /text-overflow:\s*clip/);
  assert.match(metadataCss, /overflow:\s*hidden/);
  assert.doesNotMatch(metadataCss, /white-space:\s*normal|overflow-wrap:\s*anywhere|word-break:\s*break-word|text-overflow:\s*ellipsis/);
  assert.match(printService, /commentText = escapePrintText\(log\.comment\.toString\(\)\)/);
  assert.match(printService, /infoText = `via \$\{escapePrintText\(log\.sat_name\)\}`/);
  assert.doesNotMatch(printService, /commentText = `备注:/);
  assert.doesNotMatch(printService, /infoText = `Satellite:/);
});
