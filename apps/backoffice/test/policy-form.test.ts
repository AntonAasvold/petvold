import { emptyProspect, salesQuoteBody } from '../src/sales-logic.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cancelBody,
  cancelProblems,
  changeBody,
  currentLifeSum,
  changeProblems,
  emptyIssue,
  issueBody,
  issueProblems,
  latestStart,
  ageOn,
  lifeOpen,
  lifePremiumOf,
  lifeSharesText,
  needsApplication,
  reversibleCancellation,
  withProductDefaults,
  type ProductLike,
} from '../src/policy-form.ts';

const today = '2026-11-19';
const now = '2026-11-19T10:00';
const priced: ProductLike = {
  id: 'SE-HUND-BAS@2026.1',
  content: {
    market: 'SE',
    currency: 'SEK',
    species: ['dog'],
    tariffSeries: 'SE-HUND-TARIFF',
    vetCare: { annualLimits: [3_000_000, 6_000_000], defaultAnnualLimit: 6_000_000, deductibles: [{ code: 'standard' }, { code: 'high' }], defaultDeductible: 'standard' },
  },
};
const manual: ProductLike = { ...priced, id: 'SE-HUND-VV-LIV@2026.2', content: { ...priced.content, tariffSeries: undefined } };
const withDocs: ProductLike = {
  ...priced,
  id: 'SE-HUND-PLUS@2026.1',
  content: { ...priced.content, underwritingSeries: 'SE-HUND-UW', documents: [{ type: 'terms', language: 'sv', sha256: 'a' }, { type: 'pre-contract', language: 'sv', sha256: 'b' }] },
};

test('issuing needs animal, policyholder, product and acceptance; a product without a tariff needs a premium', () => {
  const f = withProductDefaults(emptyIssue(today, now, { animalId: 'ani_bosse', holder: 'pty_owner001' }), priced);
  assert.deepEqual([f.annualLimit, f.deductible], [6_000_000, 'standard']);
  assert.deepEqual(issueProblems(f, priced, today, now), []);
  assert.deepEqual(issueProblems({ ...f, productVersion: manual.id }, manual, today, now), ['policy.needPremium']);
  assert.deepEqual(issueProblems({ ...emptyIssue(today, now), startDate: '2026-11-01', channel: ' ' }, null, today, now), [
    'policy.needAnimal',
    'policy.needHolder',
    'policy.needProduct',
    'application.startInPast',
    'policy.needChannel',
  ]);
});

test('a product with underwriting takes an application, and one with documents needs terms and pre-contract shown', () => {
  assert.equal(needsApplication(withDocs), true);
  const f = withProductDefaults(emptyIssue(today, now, { animalId: 'ani_bosse', holder: 'pty_owner001' }), withDocs);
  assert.deepEqual(issueProblems(f, withDocs, today, now), ['policy.needDocuments']);
  assert.deepEqual(issueProblems({ ...f, documents: ['terms:sv', 'pre-contract:sv'] }, withDocs, today, now), []);
});

test('the issue body has the choices, the premium without a tariff and the documents shown', () => {
  const f = { ...withProductDefaults(emptyIssue(today, now, { animalId: 'ani_bosse', holder: 'pty_owner001' }), manual), premium: '3 600', campaignCode: ' puppy2026 ' };
  const body = issueBody(f, manual);
  assert.equal(body.paymentInterval, 'year', "the product's default (ADR 0040)");
  assert.equal(issueBody({ ...f, paymentInterval: 'month' }, manual).paymentInterval, 'month');
  assert.deepEqual(
    { premium: body.premium, vetCare: body.vetCare, campaignCode: body.campaignCode, channel: body.acceptance.channel },
    { premium: { amount: 360_000, currency: 'SEK' }, vetCare: { annualLimit: 6_000_000, deductible: 'standard' }, campaignCode: 'PUPPY2026', channel: 'phone' },
  );
  const docs = issueBody({ ...withProductDefaults(f, withDocs), documents: ['terms:sv'] }, withDocs).acceptance.documents;
  assert.deepEqual(docs, [{ type: 'terms', language: 'sv', sha256: 'a' }]);
});

test('cancelling: need-ceased needs the day and a note; the body keeps only what the reason uses', () => {
  assert.deepEqual(cancelProblems({ reason: 'need-ceased', receivedOn: '', effectiveDate: '', note: '' }, today), ['policy.needEffective', 'policy.needNote']);
  assert.deepEqual(cancelProblems({ reason: '', receivedOn: '2026-12-01', effectiveDate: '', note: '' }, today), ['policy.needCancelReason', 'policy.futureReceived']);
  assert.deepEqual(cancelBody({ reason: 'customer-term-end', receivedOn: today, effectiveDate: '2026-12-01', note: '' }), { reason: 'customer-term-end', receivedOn: today });
});

test('a change starts today or later with a reason; only the latest cancellation may be reversed', () => {
  const f = { from: '2026-11-01', annualLimit: 3_000_000, deductible: 'high', premium: '', reason: '' };
  assert.deepEqual(changeProblems(f, today, false, 'SEK'), ['policy.changeFrom', 'policy.needPremium', 'settings.needReason']);
  assert.deepEqual(changeBody({ ...f, from: today, reason: ' Higher deductible ' }, true, 'SEK'), { from: today, vetCare: { annualLimit: 3_000_000, deductible: 'high' }, reason: 'Higher deductible' });
  const t = [
    { id: 'ptx_1', type: 'issue', requestedAt: '2026-01-01T00:00:00Z' },
    { id: 'ptx_2', type: 'cancel', requestedAt: '2026-11-01T00:00:00Z' },
  ];
  assert.equal(reversibleCancellation(t)?.id, 'ptx_2');
  assert.equal(reversibleCancellation([...t, { id: 'ptx_3', type: 'change', requestedAt: '2026-11-02T00:00:00Z' }]), undefined);
});

test('an application answers every question, names declared diagnoses, and sends them with the policy', async () => {
  const { answersFor, answerProblems, applicationBody } = await import('../src/policy-form.ts');
  const a = answersFor([
    { id: 'treated-last-12-months', type: 'boolean' },
    { id: 'known-diagnoses', type: 'diagnoses' },
  ]);
  assert.deepEqual(answerProblems(a), ['policy.needAnswers']);
  const answered = [{ ...a[0]!, value: false }, { ...a[1]!, value: true }];
  assert.deepEqual(answerProblems(answered), ['policy.needDiagnoses']);
  answered[1]!.diagnoses = 'ora-otit, hud-allergi';
  assert.deepEqual(answerProblems(answered), []);
  const f = { ...withProductDefaults(emptyIssue(today, now, { animalId: 'ani_rocky', holder: 'pty_owner004' }), withDocs), documents: ['terms:sv', 'pre-contract:sv'] };
  assert.deepEqual(applicationBody(f, withDocs, answered).answers, [
    { question: 'treated-last-12-months', value: false },
    { question: 'known-diagnoses', value: true, diagnosisCodes: ['ORA-OTIT', 'HUD-ALLERGI'] },
  ]);
});

test("a start date beyond the product's maxStartAheadDays is stopped, 90 days by default", () => {
  const f = withProductDefaults(emptyIssue(today, now, { animalId: 'ani_bosse', holder: 'pty_owner001' }), priced);
  const last = latestStart(priced, today);
  assert.deepEqual(issueProblems({ ...f, startDate: last }, priced, today, now), []);
  const next = latestStart({ ...priced, content: { ...priced.content, policy: { maxStartAheadDays: 91 } } }, today);
  assert.deepEqual(issueProblems({ ...f, startDate: next }, priced, today, now), ['policy.startTooFar']);
  assert.equal(latestStart({ ...priced, content: { ...priced.content, policy: { maxStartAheadDays: 0 } } }, today), today);
});

test('an animal insured on the start date: the policy, and the first day a new one may start', async () => {
  const { insuredFrom } = await import('../src/policy-form.ts');
  const policy = (id: string, validFrom: string, validTo: string, status = 'active', sysTo?: string) => ({ id, versions: [{ validFrom, validTo, status, ...(sysTo ? { sysTo } : {}) }] });
  assert.equal(insuredFrom([], '2026-11-20'), null);
  assert.deepEqual(insuredFrom([policy('pol_a', '2026-03-03', '2027-03-03')], '2026-11-20'), { policyId: 'pol_a', freeFrom: '2027-03-03' });
  assert.equal(insuredFrom([policy('pol_a', '2026-03-03', '2027-03-03')], '2027-03-03'), null, 'free from the day it ends');
  assert.equal(insuredFrom([policy('pol_a', '2026-03-03', '2027-03-03', 'cancelled')], '2026-11-20'), null);
  assert.equal(insuredFrom([policy('pol_a', '2026-03-03', '2027-03-03', 'active', '2026-05-01T00:00:00Z')], '2026-11-20'), null, 'a superseded version does not count');
});

test('life cover is chosen up to the entry age and goes with the quote and the policy (ADR 0043)', () => {
  const life: ProductLike = { ...priced, content: { ...priced.content, life: { sums: [1_000_000, 2_000_000], maxEntryAgeYears: 6 } } };
  assert.deepEqual([ageOn('2020-11-20', '2026-11-19'), ageOn('2020-11-19', '2026-11-19')], [5, 6]);
  assert.deepEqual([lifeOpen(life, '2020-11-19', today), lifeOpen(life, '2019-11-19', today), lifeOpen(life, undefined, today), lifeOpen(priced, undefined, today)], [true, false, true, false]);
  const f = { ...withProductDefaults(emptyIssue(today, now, { animalId: 'ani_bosse', holder: 'pty_owner001' }), life), lifeSum: 2_000_000 };
  assert.deepEqual(issueBody(f, life).life, { sum: 2_000_000 });
  assert.deepEqual(salesQuoteBody(f, life, emptyProspect()).life, { sum: 2_000_000 });
  assert.equal('life' in issueBody({ ...f, lifeSum: null }, life), false);
  assert.deepEqual(issueProblems(f, life, today, now, '2019-11-19'), ['policy.lifeTooOld']);
  assert.equal(lifePremiumOf([{ code: 'base', amount: 300_000 }, { code: 'rounding', amount: 300_100 }, { code: 'life', amount: 330_100 }]), 30_000);
  assert.equal(lifePremiumOf([{ code: 'base', amount: 300_000 }]), null);
  assert.equal(lifeSharesText([{ fromYears: 0, bp: 10_000 }, { fromYears: 6, bp: 7_500 }], 'from'), '100 % from 0, 75 % from 6');
});

test('a change sends the life sum only when it differs from the sum the changes left (ADR 0043, F4d)', () => {
  const term = { life: { sum: 2_000_000 }, changes: [{ life: { sum: 1_000_000 } }, { lifeRemoved: true }, { life: { sum: 3_000_000 } }] };
  assert.deepEqual([currentLifeSum(term), currentLifeSum({ life: { sum: 2_000_000 }, changes: [{ lifeRemoved: true }] }), currentLifeSum({})], [3_000_000, 0, 0]);
  const f = { from: today, annualLimit: 3_000_000, deductible: 'standard', premium: '', reason: 'x' };
  assert.equal('life' in changeBody({ ...f, lifeSum: 3_000_000 }, true, 'SEK', 3_000_000), false);
  assert.deepEqual(changeBody({ ...f, lifeSum: 0 }, true, 'SEK', 3_000_000).life, { sum: 0 });
});
