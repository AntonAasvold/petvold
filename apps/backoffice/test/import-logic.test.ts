import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lineStatus, loadBlock, reconciliationCsv, reconciliationFileName, reconciliationRows, uploadMarkets, uploadProblems } from '../src/import-logic.ts';
import type { Me } from '../src/permissions.ts';

const me = (subject: string, permissions = ['imports:read', 'imports:run'], markets: '*' | string[] = ['SE']): Me => ({ subject, roles: ['migration'], permissions, scope: { markets } });
const run = (status: string, createdBy = 'a@example.test') => ({ id: 'imp_1', market: 'SE', status, createdBy, reconciliation: [] });

test('a run is loaded by someone else than the one who tried it, with the right, and only when validated', () => {
  assert.equal(loadBlock(me('b@example.test'), run('validated')), null);
  assert.equal(loadBlock(me('a@example.test'), run('validated')), 'four-eyes');
  assert.equal(loadBlock(me('b@example.test'), run('invalid')), 'status');
  assert.equal(loadBlock(me('b@example.test', ['imports:read']), run('validated')), 'right');
  assert.equal(loadBlock(null, run('validated')), 'right');
});

test('a market and at least one file are needed before sending', () => {
  assert.deepEqual(uploadProblems('', {}), ['market', 'files']);
  assert.deepEqual(uploadProblems('se', { parties: {} }), ['market']);
  assert.deepEqual(uploadProblems('SE', { claims: {} }), []);
  assert.deepEqual(uploadMarkets(me('a', [], ['SE', 'NO'])), ['SE', 'NO']);
  assert.equal(uploadMarkets(me('a', [], '*')), 'any');
});

test('the reconciliation is in load order, and a line differs when the header or what is stored disagrees with the rows', () => {
  assert.equal(lineStatus({ part: 'limits', measure: 'consumed', currency: 'SEK', inFile: 5 }), 'open');
  assert.equal(lineStatus({ part: 'limits', measure: 'consumed', currency: 'SEK', declared: 5, inFile: 5 }), 'match');
  assert.equal(lineStatus({ part: 'limits', measure: 'consumed', currency: 'SEK', declared: 5, inFile: 5, stored: 4 }), 'differs');
  assert.equal(lineStatus({ part: 'limits', measure: 'consumed', currency: 'SEK', inFile: 5, stored: 5 }), 'match');
  assert.equal(lineStatus({ part: 'limits', measure: 'consumed', currency: 'SEK', declared: 6, inFile: 5 }), 'differs');
  const rows = reconciliationRows([
    { part: 'claims', measure: 'reserve', currency: 'SEK', inFile: 1 },
    { part: 'policies', measure: 'premium', currency: 'SEK', inFile: 2 },
    { part: 'policies', measure: 'premium', currency: 'EUR', inFile: 3 },
  ]);
  assert.deepEqual(rows.map((r) => [r.part, r.currency]), [['policies', 'EUR'], ['policies', 'SEK'], ['claims', 'SEK']]);
});

test('the reconciliation as a file: amounts in minor units, empty where there is none, separated by semicolons', () => {
  const csv = reconciliationCsv(
    { ...run('loaded'), reconciliation: [{ part: 'payers', measure: 'openInvoices', currency: 'SEK', declared: 35_000, inFile: 35_000, stored: 35_000 }, { part: 'claims', measure: 'reserve', currency: 'SEK', inFile: 150_000, stored: 100_000 }] },
    ['Part', 'Measure', 'Currency', 'Header', 'Rows', 'Petvold', 'State'],
  );
  assert.equal(csv, 'Part;Measure;Currency;Header;Rows;Petvold;State\r\npayers;openInvoices;SEK;35000;35000;35000;match\r\nclaims;reserve;SEK;;150000;100000;differs\r\n');
  assert.equal(reconciliationFileName(run('loaded')), 'reconciliation-SE-imp_1.csv');
});
