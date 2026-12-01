import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelMandateBody, cancelMandateProblems, emptyMandate, mandateBody, mandateProblems, payerNumberText } from '../src/mandate-logic.ts';

const now = '2026-12-01T10:00';

test('a mandate from paper: payer account, Swedish account, signed not in the future (ADR 0042)', () => {
  const f = { ...emptyMandate(now), payerAccountId: 'bac_1', clearing: '8327-9', account: '941 762 8', signedAt: '2026-11-30T15:00' };
  assert.deepEqual(mandateProblems(f, now), []);
  const body = mandateBody(f, 'pty_anna');
  assert.deepEqual([body.account, body.scheme, body.market, 'documentId' in body], [{ clearing: '83279', account: '9417628' }, 'autogiro', 'SE', false]);
  assert.deepEqual(mandateProblems({ ...emptyMandate(now), signedAt: '2026-12-02T10:00', documentId: 'x' }, now), ['payerAccount', 'clearing', 'account', 'signedAt', 'document']);
});

test("a cancellation: the insurer's own needs a note and 30 days; the others apply today", () => {
  assert.deepEqual(cancelMandateProblems({ reason: '', effectiveDate: '', note: '' }, '2026-12-01'), ['reason']);
  assert.deepEqual(cancelMandateProblems({ reason: 'insurer-other', effectiveDate: '2026-12-20', note: '' }, '2026-12-01'), ['note', 'date']);
  assert.deepEqual(cancelMandateProblems({ reason: 'insurer-other', effectiveDate: '2026-12-31', note: 'Moving to invoices' }, '2026-12-01'), []);
  assert.deepEqual(cancelMandateBody({ reason: 'payer-request', effectiveDate: '2027-01-15', note: '' }), { reason: 'payer-request' });
  assert.equal(payerNumberText('0000000000000018'), '0000 0000 0000 0018');
});
