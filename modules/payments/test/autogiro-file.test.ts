/** Bankgirot's Autogiro files, checked against the positions in the technical manual (November 2021). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutogiroFileError, autogiroClearing, autogiroFile, readAutogiroFile, readAutogiroReport, writeAutogiroReport } from '../src/autogiro-file.ts';

const PAYEE = { customerNumber: '123456', bankgiro: '9912346' };

/** A record from its fields at their 1-based positions, the rest blank. */
function rec(fields: [number, string][]): string {
  const r = Array(80).fill(' ');
  for (const [pos, v] of fields) for (let i = 0; i < v.length; i++) r[pos - 1 + i] = v[i]!;
  return r.join('');
}
const at = (line: string, from: number, to: number) => line.slice(from - 1, to);

test('the file to Bankgirot: a section each for mandates, draws and cancelled draws, 80 characters and CRLF', () => {
  const file = autogiroFile(PAYEE, {
    writtenOn: '2026-12-01',
    mandates: [{ payerNumber: '0000000000000018', clearing: '83279', account: '9417628', personalNumber: '198001011234' }],
    mandateCancellations: [{ payerNumber: '0000000000000026' }],
    collections: [{ payerNumber: '0000000000000018', paymentDate: '2026-12-28', amount: 41_200, reference: '202600000121' }],
    collectionCancellations: [{ payerNumber: '0000000000000034', paymentDate: '2026-12-28', amount: 30_000, reference: '202600000139' }],
  });
  assert.ok(file.endsWith('\r\n'));
  const lines = file.split('\r\n').slice(0, -1);
  assert.ok(lines.every((l) => l.length === 80));
  assert.deepEqual(lines.map((l) => at(l, 1, 2)), ['01', '04', '03', '01', '82', '01', '25']);
  const [open, tk04, tk03, , tk82, , tk25] = lines as [string, string, string, string, string, string, string];
  assert.deepEqual([at(open, 3, 10), at(open, 11, 18), at(open, 63, 68), at(open, 69, 78)], ['20261201', 'AUTOGIRO', '123456', '0009912346']);
  // TK04: the Swedbank clearing number without its fifth digit, the account zero-filled, the personal number.
  assert.deepEqual([at(tk04, 3, 12), at(tk04, 13, 28), at(tk04, 29, 32), at(tk04, 33, 44), at(tk04, 45, 56), at(tk04, 77, 78)], ['0009912346', '0000000000000018', '8327', '000009417628', '198001011234', '  ']);
  assert.equal(at(tk03, 13, 28), '0000000000000026');
  // TK82: once (period code 0), the amount in minor units (1/100 SEK), the OCR as reference.
  assert.deepEqual([at(tk82, 3, 10), at(tk82, 11, 11), at(tk82, 12, 14), at(tk82, 16, 31), at(tk82, 32, 43), at(tk82, 44, 53), at(tk82, 54, 69)], ['20261228', '0', '   ', '0000000000000018', '000000041200', '0009912346', '202600000121    ']);
  // TK25: one draw by its day, amount and reference, as sent.
  assert.deepEqual([at(tk25, 13, 28), at(tk25, 29, 36), at(tk25, 37, 48), at(tk25, 49, 50), at(tk25, 59, 74)], ['0000000000000034', '20261228', '000000030000', '82', '202600000139    ']);
});

test('the writer refuses what does not fit', () => {
  const empty = { writtenOn: '2026-12-01', mandates: [], mandateCancellations: [], collections: [], collectionCancellations: [] };
  assert.throws(() => autogiroFile(PAYEE, empty), /Nothing to send/);
  assert.throws(() => autogiroFile(PAYEE, { ...empty, collections: [{ payerNumber: '18', paymentDate: '2026-12-28', amount: 0, reference: 'X' }] }), AutogiroFileError);
  assert.throws(() => autogiroFile(PAYEE, { ...empty, collections: [{ payerNumber: '18', paymentDate: '2026-12-28', amount: 100, reference: '\u00c5' }] }), AutogiroFileError);
  assert.throws(() => autogiroFile(PAYEE, { ...empty, mandates: [{ payerNumber: '18', clearing: '8327', account: '1234567', personalNumber: '8001011234' }] }), /12 digits/);
  assert.equal(autogiroClearing('8327'), '8327');
  assert.throws(() => autogiroClearing('832'), AutogiroFileError);
});

const opening = (content: string) => rec([[1, '01'], [3, 'AUTOGIRO'], [25, '20261202'], [45, content], [65, '123456'], [71, '0009912346']]);

test('the mandate notification: new, rejected and cancelled by the payer, counted by the closing record', () => {
  const tk73 = (payer: string, info: string, comment: string) => rec([[1, '73'], [3, '0009912346'], [13, payer], [62, info], [64, comment], [66, '20261202']]);
  const file = [opening('AG-MEDAVI'), tk73('0000000000000018', '04', '32'), tk73('0000000000000026', '04', '23'), tk73('0000000000000034', '46', '02'), rec([[1, '09'], [3, '20261202'], [11, '9900'], [15, '0000003']])].join('\r\n');
  const r = readAutogiroReport(file);
  assert.equal(r.kind, 'mandate-notice');
  assert.deepEqual(r.kind === 'mandate-notice' && r.notices.map((n) => [n.payerNumber, n.infoCode, n.commentCode, n.actionDate]), [
    ['0000000000000018', '04', '32', '2026-12-02'],
    ['0000000000000026', '04', '23', '2026-12-02'],
    ['0000000000000034', '46', '02', '2026-12-02'],
  ]);
  assert.throws(() => readAutogiroReport(file.replace(/0000003(\s*)$/, '0000002$1')), /counts 2, the section has 3/);
});

test('the payment specification: done, no funds and renewed check, and a refund', () => {
  const tk82 = (payer: string, amount: string, ref: string, status: string) => rec([[1, '82'], [3, '20261228'], [11, '0'], [16, payer], [32, amount], [44, '0009912346'], [54, ref], [80, status]]);
  const file = [
    opening('BET. SPEC & STOPP TK'),
    rec([[1, '15'], [3, '00000000000000000000000000083279417628'.slice(-35)], [38, '20261228'], [46, '00001'], [51, '000000000000041200'], [72, '00000001']]),
    tk82('0000000000000018', '000000041200', '202600000121', '0'),
    tk82('0000000000000026', '000000030000', '202600000139', '1'),
    tk82('0000000000000034', '000000020000', '202600000147', '9'),
    rec([[1, '77'], [3, '20261128'], [11, '0'], [16, '0000000000000042'], [32, '000000010000'], [44, '0009912346'], [54, '202600000105'], [70, '20261215'], [78, '02']]),
    rec([[1, '09'], [3, '20261228'], [11, '9900'], [15, '000001'], [21, '000000000001']]),
  ].join('\r\n');
  const r = readAutogiroReport(file);
  assert.equal(r.kind, 'payment-specification');
  if (r.kind !== 'payment-specification') return;
  assert.deepEqual(r.collections.map((c) => [c.payerNumber, c.amount, c.reference, c.status]), [
    ['0000000000000018', 41_200, '202600000121', '0'],
    ['0000000000000026', 30_000, '202600000139', '1'],
    ['0000000000000034', 20_000, '202600000147', '9'],
  ]);
  assert.deepEqual(r.refunds, [{ payerNumber: '0000000000000042', originalPaymentDate: '2026-11-28', amount: 10_000, reference: '202600000105', refundedOn: '2026-12-15', reasonCode: '02' }]);
});

test('rejected payments: the draw and why', () => {
  const file = [opening('AVVISADE BET UPPDR'), rec([[1, '82'], [3, '20261228'], [11, '0'], [15, '0000000000000018'], [31, '000000041200'], [43, '202600000121'], [59, '01']]), rec([[1, '09'], [3, '20261202'], [11, '9900'], [15, '000000'], [33, '000001']])].join('\r\n');
  const r = readAutogiroReport(file);
  assert.deepEqual(r.kind === 'rejected-payments' && r.collections, [{ payerNumber: '0000000000000018', paymentDate: '2026-12-28', amount: 41_200, reference: '202600000121', commentCode: '01' }]);
});

test('anything else is refused', () => {
  assert.throws(() => readAutogiroReport(''), /empty/);
  assert.throws(() => readAutogiroReport('short line'), /80/);
  assert.throws(() => readAutogiroReport(opening('MEDGIVANDEREGISTER')), /Unknown report/);
  assert.throws(() => readAutogiroReport([opening('AG-MEDAVI'), rec([[1, '82']])].join('\r\n')), /unexpected record TK82/);
});

test('the report writer for tests and the demo writes what the reader reads, all three kinds', () => {
  const reports = [
    { kind: 'mandate-notice' as const, writtenOn: '2026-12-02', bankgiro: '9912346', notices: [{ payerNumber: '0000000000000018', infoCode: '04', commentCode: '32', actionDate: '2026-12-02' }] },
    {
      kind: 'payment-specification' as const,
      writtenOn: '2026-12-28',
      bankgiro: '9912346',
      collections: [
        { payerNumber: '0000000000000018', paymentDate: '2026-12-28', amount: 41_200, reference: '202600000121', status: '0' as const },
        { payerNumber: '0000000000000026', paymentDate: '2026-12-28', amount: 30_000, reference: '202600000139', status: '1' as const },
      ],
      refunds: [{ payerNumber: '0000000000000042', originalPaymentDate: '2026-11-28', amount: 10_000, reference: '202600000105', refundedOn: '2026-12-15', reasonCode: '02' }],
    },
    { kind: 'rejected-payments' as const, writtenOn: '2026-12-02', bankgiro: '9912346', collections: [{ payerNumber: '0000000000000018', paymentDate: '2026-12-28', amount: 41_200, reference: '202600000121', commentCode: '01' }] },
  ];
  for (const r of reports) assert.deepEqual(readAutogiroReport(writeAutogiroReport(PAYEE, r)), r);
});

test("the demo's Bankgirot reads Petvold's file back: what was written, the clearing number as four digits", () => {
  const out = {
    writtenOn: '2026-12-01',
    mandates: [{ payerNumber: '0000000000000018', clearing: '83279', account: '9417628', personalNumber: '198001011231' }],
    mandateCancellations: [{ payerNumber: '0000000000000026' }],
    collections: [{ payerNumber: '0000000000000018', paymentDate: '2026-12-28', amount: 41_200, reference: '202600000121' }],
    collectionCancellations: [{ payerNumber: '0000000000000034', paymentDate: '2026-12-28', amount: 30_000, reference: '202600000139' }],
  };
  assert.deepEqual(readAutogiroFile(autogiroFile(PAYEE, out)), { ...out, bankgiro: '9912346', mandates: [{ ...out.mandates[0]!, clearing: '8327' }] });
  assert.throws(() => readAutogiroFile('77'.padEnd(80, ' ')), /TK77/);
});
