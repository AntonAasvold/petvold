import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryPolicyStore, PolicyError, PolicyService, addMonths, tariffOf, effectiveTerms, lifeTermsFor, offerPartyOf, type AcceptedDocument, type ApplicationInput, type ImportPolicyInput, type IssueInput, type OfferInput, type ProductOffer } from '../src/index.ts';
import { underwrite } from '@petvold/underwriting-core';
import { UNDERWRITING } from '@petvold/underwriting-core/fixtures';
import { TARIFF } from '@petvold/pricing-core/fixtures';
import { issued } from '../test-suites/policy-store.ts';

const vetCare = { code: 'vet_care' as const, annualLimit: 6_000_000, deductible: { fixed: 200_000, fixedPer: 'period' as const, periodDays: 125, variableBp: 2500 }, waitingPeriodDays: 30 };
const offer = (o: Partial<ProductOffer> = {}): ProductOffer => ({
  product: 'SE-HUND',
  termMonths: 12,
  renewalLeadDays: 45,
  transferAcceptanceDays: 30,
  market: 'SE',
  currency: 'SEK',
  species: ['dog'],
  onSale: true,
  midTermCancellation: 'term-end',
  vetCareTermsFor: (c) => {
    if (c.annualLimit !== undefined && c.annualLimit !== 6_000_000) throw new Error(`No annual limit ${c.annualLimit}`);
    return { ...vetCare, deductibleOption: c.deductible ?? 'standard' };
  },
  ...o,
});

function setup(offers: Record<string, ProductOffer | null> = { 'SE-HUND@1': offer() }) {
  let n = 0;
  return new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async (pv) => offers[pv] ?? null, versionOnSale: async () => 'SE-HUND@1' },
    animals: {
      get: async (id) =>
        ({
          ani_rex: { market: 'SE', species: 'dog', birthDate: '2024-03-01' },
          ani_cat: { market: 'SE', species: 'cat', birthDate: '2024-03-01' },
          ani_dead: { market: 'SE', species: 'dog', birthDate: '2015-03-01', deceasedOn: '2026-10-01' },
        })[id] ?? null,
    },
    parties: { marketOf: async (id) => ({ pty_anna: 'SE', pty_dag: 'DE' })[id] ?? null },
    clock: { now: () => '2026-11-15T10:00:00.000Z' },
    ids: { next: (p) => `${p}_${++n}` },
  });
}
const by = 'seller@example.test';
const input = (o: Partial<IssueInput> = {}): IssueInput => ({
  market: 'SE',
  animalId: 'ani_rex',
  policyholderPartyId: 'pty_anna',
  productVersion: 'SE-HUND@1',
  startDate: '2026-12-01',
  premium: { amount: 480_000, currency: 'SEK' },
  acceptance: { channel: 'web', reference: 'sess-1', acceptedAt: '2026-11-15T09:58:00.000Z' },
  ...o,
});
const rejects = (p: Promise<unknown>, code: string, msg?: RegExp) =>
  assert.rejects(p, (e: unknown) => e instanceof PolicyError && e.code === code && (!msg || msg.test(e.message)));

test('months are added to the same day, or the last day of a shorter month', () => {
  assert.equal(addMonths('2026-12-01', 12), '2027-12-01');
  assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(addMonths('2028-02-29', 12), '2029-02-28');
});

test('a policy is issued with one term of a year, and the claims engine sees it', async () => {
  const s = setup();
  const p = await s.issue(input({ vetCare: { deductible: 'high' } }), by);
  assert.deepEqual([p.id, p.inceptionDate, p.terms.length, p.versions.length], ['pol_1', '2026-12-01', 1, 1]);
  const [t] = p.terms;
  assert.deepEqual([t!.startDate, t!.endDate, t!.productVersion, t!.premium, t!.deductibleOption], ['2026-12-01', '2027-12-01', 'SE-HUND@1', 480_000, 'high']);
  assert.deepEqual([p.versions[0]!.policyholderPartyId, p.versions[0]!.status], ['pty_anna', 'active']);
  const h = await s.history(p.id);
  assert.deepEqual(h.transactions[0]!.steps.map((x) => x.step), ['draft', 'priced', 'underwritten', 'issued']);

  const snap = await s.getPolicyAt(p.id, '2027-03-01');
  assert.deepEqual(
    [snap?.policyVersionId, snap?.currency, snap?.animalBirthDate, snap?.policyYearStart, snap?.policyYearEnd, snap?.inceptionDate, snap?.vetCare?.annualLimit],
    [p.versions[0]!.id, 'SEK', '2024-03-01', '2026-12-01', '2027-12-01', '2026-12-01', 6_000_000],
  );
  assert.equal(await s.getPolicyAt(p.id, '2026-11-30'), null);
  assert.equal(await s.getPolicyAt('pol_none', '2027-03-01'), null);
  assert.deepEqual((await s.findByAnimal('ani_rex')).map((x) => x.id), [p.id]);
  assert.deepEqual((await s.findByPolicyholder('pty_anna')).map((x) => x.id), [p.id]);
});

test('a policy never starts before the day it is issued, and an animal is insured once at a time', async () => {
  const s = setup();
  await rejects(s.issue(input({ startDate: '2026-11-14' }), by), 'validation', /before the day it is issued/);
  await s.issue(input({ startDate: '2026-11-15' }), by);
  await rejects(s.issue(input({ startDate: '2027-01-01' }), by), 'conflict', /already has a policy/);
});

test('a policy starts at most the product\'s maxStartAheadDays ahead, 90 by default', async () => {
  const s = setup({ 'SE-HUND@1': offer(), 'SE-SOON@1': offer({ maxStartAheadDays: 0 }) });
  // 2026-11-15 + 90 days = 2027-02-13.
  await rejects(s.issue(input({ startDate: '2027-02-14' }), by), 'validation', /at most 90 days ahead, by 2027-02-13/);
  await rejects(s.issue(input({ productVersion: 'SE-SOON@1', startDate: '2026-11-16' }), by), 'validation', /at most 0 days ahead/);
  await s.issue(input({ startDate: '2027-02-13' }), by);
});

test('invalid applications are refused', async () => {
  const s = setup({ 'SE-HUND@1': offer(), 'SE-OLD@1': offer({ onSale: false }), 'DE-HUND@1': offer({ market: 'DE', currency: 'EUR' }) });
  await rejects(s.issue(input({ market: 'NO' }), by), 'validation', /market profile/);
  await rejects(s.issue(input({ startDate: '2026-13-01' }), by), 'validation', /YYYY-MM-DD/);
  await rejects(s.issue(input({ animalId: 'ani_none' }), by), 'validation', /animal/);
  await rejects(s.issue(input({ animalId: 'ani_dead' }), by), 'validation', /died/);
  await rejects(s.issue(input({ animalId: 'ani_cat' }), by), 'validation', /does not cover cat/);
  await rejects(s.issue(input({ policyholderPartyId: 'pty_dag' }), by), 'validation', /party/);
  await rejects(s.issue(input({ productVersion: 'SE-NONE@1' }), by), 'validation', /does not exist/);
  await rejects(s.issue(input({ productVersion: 'SE-OLD@1' }), by), 'validation', /not on sale/);
  await rejects(s.issue(input({ productVersion: 'DE-HUND@1' }), by), 'validation', /not sold in market SE/);
  await rejects(s.issue(input({ vetCare: { annualLimit: 1 } }), by), 'validation', /annual limit/);
  await rejects(s.issue(input({ premium: { amount: 480_000, currency: 'EUR' } }), by), 'validation', /SEK/);
  await rejects(s.issue(input({ premium: { amount: 4800.5, currency: 'SEK' } }), by), 'validation', /whole number/);
  await rejects(s.get('pol_none'), 'not_found');
});

test('as an ActivitySource: ongoing while a version has not ended', async () => {
  const s = setup();
  await s.issue(input(), by);
  assert.deepEqual(await s.activityOf('pty_anna'), { ongoing: true });
  assert.equal(await s.activityOf('pty_bo'), null);
});

function cancelSetup(midTermCancellation: 'term-end' | 'immediate' = 'term-end') {
  let now = '2026-11-15T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: { offer: async () => offer({ midTermCancellation }), versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01' }) },
    parties: { marketOf: async () => 'SE' },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { s, store, at: (iso: string) => (now = iso) };
}
// A term from 2026-12-01 to 2027-12-01 is 365 days; 365 000 minor units give 1 000 a day.
const yearly = input({ premium: { amount: 365_000, currency: 'SEK' } });

test('the customer cancels to the end of the term, always', async () => {
  const { s, at } = cancelSetup();
  const p = await s.issue(yearly, by);
  at('2027-03-01T10:00:00.000Z');
  const tx = await s.cancel(p.id, { reason: 'customer-term-end' }, 'cs');
  assert.deepEqual([tx.cancellation?.effectiveDate, tx.cancellation?.refund.amount, tx.supersedes], ['2027-12-01', 0, []]);
  // Nothing changes in the versions now; the cancellation will stop the renewal.
  assert.deepEqual((await s.get(p.id)).versions.map((v) => [v.validTo, v.status]), [['2027-12-01', 'active']]);
  assert.deepEqual((await s.cancellationsInForce(p.id)).map((c) => c.id), [tx.id]);
  await rejects(s.cancel(p.id, { reason: 'customer-term-end' }, 'cs'), 'conflict', /already cancelled from 2027-12-01/);
  // An earlier end is still possible, e.g. when the animal dies.
  assert.equal((await s.cancel(p.id, { reason: 'need-ceased', effectiveDate: '2027-03-01', note: 'Died' }, 'cs')).cancellation?.effectiveDate, '2027-03-01');
});

test('the customer cancels at once only if the product allows it, with the rest of the premium back', async () => {
  const kept = cancelSetup('term-end');
  const p1 = await kept.s.issue(yearly, by);
  kept.at('2027-03-01T10:00:00.000Z');
  await rejects(kept.s.cancel(p1.id, { reason: 'customer-immediate' }, 'cs'), 'validation', /keeps the term/);

  const { s, at } = cancelSetup('immediate');
  const p = await s.issue(yearly, by);
  at('2027-03-01T10:00:00.000Z');
  await rejects(s.cancel(p.id, { reason: 'customer-immediate', effectiveDate: '2027-03-01' }, 'cs'), 'validation', /day after notice/);
  const tx = await s.cancel(p.id, { reason: 'customer-immediate' }, 'cs');
  // From 2027-03-02 to 2027-12-01: 274 days of 365.
  assert.deepEqual([tx.cancellation?.effectiveDate, tx.cancellation?.refund], ['2027-03-02', { amount: 274_000, currency: 'SEK' }]);
  const after = await s.get(p.id);
  assert.deepEqual(after.versions.map((v) => [v.validFrom, v.validTo, v.status]), [['2026-12-01', '2027-03-02', 'active'], ['2027-03-02', '2027-12-01', 'cancelled']]);
  assert.equal((await s.getPolicyAt(p.id, '2027-03-10'))?.status, 'cancelled');
  assert.equal((await s.getPolicyAt(p.id, '2027-03-01'))?.status, 'active');
  // What was known before the cancellation still answers the same.
  assert.equal((await s.getPolicyAt(p.id, '2027-03-10', '2027-02-01T00:00:00.000Z'))?.status, 'active');
});

test('withdrawal within 14 days of issue, and not later', async () => {
  const { s, at } = cancelSetup();
  const p = await s.issue(yearly, by); // issued 2026-11-15, starts 2026-12-01
  at('2026-11-20T10:00:00.000Z');
  const tx = await s.cancel(p.id, { reason: 'withdrawal' }, 'cs');
  // Withdrawn before the start: nothing applied, everything back.
  assert.deepEqual([tx.cancellation?.effectiveDate, tx.cancellation?.refund.amount], ['2026-12-01', 365_000]);
  assert.deepEqual((await s.get(p.id)).versions.map((v) => v.status), ['cancelled']);

  const late = cancelSetup();
  const q = await late.s.issue(yearly, by);
  late.at('2026-11-30T10:00:00.000Z');
  await rejects(late.s.cancel(q.id, { reason: 'withdrawal' }, 'cs'), 'validation', /withdrawal period of 14 days/);
});

test('the need ceased in the past, e.g. the animal died, and the cancellation can be reversed', async () => {
  const { s, store, at } = cancelSetup();
  const p = await s.issue(yearly, by);
  at('2027-03-20T10:00:00.000Z');
  await rejects(s.cancel(p.id, { reason: 'need-ceased', effectiveDate: '2027-03-01' }, 'cs'), 'validation', /note/);
  await rejects(s.cancel(p.id, { reason: 'need-ceased', note: 'Died' }, 'cs'), 'validation', /effectiveDate/);
  const tx = await s.cancel(p.id, { reason: 'need-ceased', effectiveDate: '2027-03-01', note: 'The animal died' }, 'cs');
  assert.deepEqual([tx.cancellation?.effectiveDate, tx.cancellation?.refund.amount], ['2027-03-01', 275_000]);

  await rejects(s.reinstate(p.id, { cancellationId: 'ptx_none', note: 'x' }, 'cs'), 'conflict', /latest transaction/);
  const back = await s.reinstate(p.id, { cancellationId: tx.id, note: 'The death was registered on the wrong animal' }, 'cs');
  assert.equal(back.reverses, tx.id);
  const now = await s.get(p.id);
  assert.deepEqual(now.versions.map((v) => [v.validFrom, v.validTo, v.status]), [['2026-12-01', '2027-12-01', 'active']]);
  assert.equal((await s.history(p.id)).versions.length, 4); // issued, cut, cancelled, reinstated
  const events = await store.pendingEvents(100);
  assert.deepEqual(events.map((e) => e.type), [
    'policy.issued',
    'policy.cancelled',
    'policy.version_superseded',
    'policy.reinstated',
    'policy.version_superseded',
    'policy.version_superseded',
  ]);
  await store.markPublished([events[0]!.id], '2027-03-20T11:00:00.000Z');
  assert.equal((await store.pendingEvents(100)).length, 5);
});

test('the insurer cancels with notice, for breach, or for unpaid premium', async () => {
  const a = cancelSetup();
  const p = await a.s.issue(yearly, by);
  a.at('2027-11-02T10:00:00.000Z');
  await rejects(a.s.cancel(p.id, { reason: 'insurer-term-end' }, 'uw'), 'validation', /at least 1 month before/);
  a.at('2027-10-31T10:00:00.000Z');
  assert.equal((await a.s.cancel(p.id, { reason: 'insurer-term-end' }, 'uw')).cancellation?.effectiveDate, '2027-12-01');

  const b = cancelSetup();
  const q = await b.s.issue(yearly, by);
  b.at('2027-03-01T10:00:00.000Z');
  await rejects(b.s.cancel(q.id, { reason: 'insurer-breach' }, 'uw'), 'validation', /note/);
  assert.equal((await b.s.cancel(q.id, { reason: 'unpaid-premium' }, 'billing')).cancellation?.effectiveDate, '2027-03-15');

  const c = cancelSetup();
  const r = await c.s.issue(yearly, by);
  c.at('2027-03-01T10:00:00.000Z');
  assert.equal((await c.s.cancel(r.id, { reason: 'insurer-breach', note: 'Fraud' }, 'uw')).cancellation?.effectiveDate, '2027-03-15');
  await rejects(c.s.cancel(r.id, { reason: 'customer-immediate', receivedOn: '2027-04-01' }, 'cs'), 'validation', /receivedOn/);
  await rejects(c.s.cancel(r.id, { reason: 'whim' as never }, 'cs'), 'validation', /Unknown reason/);
  // An earlier death still moves the end earlier.
  assert.equal((await c.s.cancel(r.id, { reason: 'need-ceased', effectiveDate: '2027-02-20', note: 'Died' }, 'cs')).cancellation?.effectiveDate, '2027-02-20');
});

function renewalSetup(o: { onSale?: Record<string, string | null>; offers?: Record<string, ProductOffer>; state?: { dead?: boolean; holder?: string | null } } = {}) {
  const state = o.state ?? {};
  let now = '2026-11-15T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const offers = o.offers ?? { 'SE-HUND@1': offer(), 'SE-HUND@2': offer() };
  const s = new PolicyService({
    store,
    products: { offer: async (pv) => offers[pv] ?? null, versionOnSale: async (product, date) => (o.onSale && date in o.onSale ? o.onSale[date]! : product === 'SE-HUND' ? 'SE-HUND@1' : null) },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01', ...(state.dead ? { deceasedOn: '2027-06-01' } : {}) }) },
    parties: { marketOf: async () => (state.holder === undefined ? 'SE' : state.holder) },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { s, store, at: (iso: string) => (now = iso) };
}

test('the renewal run renews within the lead time, with the version on sale and the same choices and premium', async () => {
  const { s, store, at } = renewalSetup({ onSale: { '2027-12-01': 'SE-HUND@2' } });
  const p = await s.issue(input({ vetCare: { deductible: 'high' } }), by); // term to 2027-12-01
  at('2027-10-01T03:00:00.000Z'); // 61 days before: not yet
  const early = await s.renewalRun({ dryRun: false, markets: '*' }, 'renewal-job');
  assert.deepEqual([early.checked, early.notYet, early.renewed], [1, 1, []]);

  at('2027-10-17T03:00:00.000Z'); // 45 days before
  const dry = await s.renewalRun({ dryRun: true, markets: '*' }, 'renewal-job');
  assert.deepEqual(dry.renewed.map((r) => [r.termNo, r.startDate, r.endDate, r.productVersion, r.premium, r.transactionId]), [[2, '2027-12-01', '2028-12-01', 'SE-HUND@2', 480_000, undefined]]);
  assert.equal((await s.get(p.id)).terms.length, 1);

  const run = await s.renewalRun({ dryRun: false, markets: '*' }, 'renewal-job');
  assert.equal(run.renewed.length, 1);
  const after = await s.get(p.id);
  assert.deepEqual(after.terms.map((t) => [t.termNo, t.startDate, t.productVersion, t.deductibleOption]), [[1, '2026-12-01', 'SE-HUND@1', 'high'], [2, '2027-12-01', 'SE-HUND@2', 'high']]);
  assert.deepEqual(after.versions.map((v) => [v.validFrom, v.validTo, v.termNo]), [['2026-12-01', '2027-12-01', 1], ['2027-12-01', '2028-12-01', 2]]);
  assert.equal((await s.getPolicyAt(p.id, '2028-01-01'))?.policyYearStart, '2027-12-01');
  assert.equal((await s.getPolicyAt(p.id, '2028-01-01'))?.inceptionDate, '2026-12-01'); // the waiting period does not restart
  // Renewed once: the next run finds nothing.
  assert.equal((await s.renewalRun({ dryRun: false, markets: '*' }, 'renewal-job')).checked, 0);
  assert.ok((await store.pendingEvents(100)).some((e) => e.type === 'policy.renewed'));
});

test('a cancellation at the end of the term stops the renewal; a later one ends the renewed term', async () => {
  const a = renewalSetup();
  const p = await a.s.issue(input(), by);
  a.at('2027-10-20T10:00:00.000Z');
  await a.s.cancel(p.id, { reason: 'customer-term-end' }, 'cs');
  const run = await a.s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  assert.deepEqual([run.cancelled, run.renewed.length], [1, 0]);
  await rejects(a.s.renew(p.id, {}, 'cs'), 'conflict', /cancelled from 2027-12-01/);

  const b = renewalSetup();
  const q = await b.s.issue(input(), by);
  b.at('2027-10-20T10:00:00.000Z');
  await b.s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  b.at('2027-11-10T10:00:00.000Z');
  const c = await b.s.cancel(q.id, { reason: 'customer-term-end' }, 'cs'); // after the renewal, before the new term
  assert.deepEqual([c.cancellation?.effectiveDate, c.cancellation?.refund.amount], ['2027-12-01', 480_000]);
  assert.deepEqual((await b.s.get(q.id)).versions.map((v) => [v.validFrom, v.status]), [['2026-12-01', 'active'], ['2027-12-01', 'cancelled']]);
});

test('what the run cannot renew is listed for a decision, and can be renewed by hand', async () => {
  const offers = { 'SE-HUND@1': offer(), 'SE-HUND@2': offer({ vetCareTermsFor: () => { throw new Error('No deductible standard'); } }), 'SE-HUND@3': offer() };
  const changed = renewalSetup({ onSale: { '2027-12-01': 'SE-HUND@2' }, offers });
  const r = await changed.s.issue(input(), by);
  changed.at('2027-11-01T10:00:00.000Z');
  const run = await changed.s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  assert.deepEqual(run.needsDecision.map((x) => [x.policyId, x.issue]), [[r.id, 'option-not-offered']]);
  await rejects(changed.s.renew(r.id, {}, 'cs'), 'validation', /option-not-offered/);
  const manual = await changed.s.renew(r.id, { productVersion: 'SE-HUND@3', premium: { amount: 500_000, currency: 'SEK' } }, 'cs');
  assert.deepEqual(manual.renewal, { termNo: 2, productVersion: 'SE-HUND@3', premium: { amount: 500_000, currency: 'SEK' } });

  const none = renewalSetup({ onSale: { '2027-12-01': null } });
  const q = await none.s.issue(input(), by);
  none.at('2027-11-01T10:00:00.000Z');
  assert.deepEqual((await none.s.renewalRun({ dryRun: true, markets: '*' }, 'job')).needsDecision.map((x) => [x.policyId, x.issue]), [[q.id, 'product-not-on-sale']]);

  const state: { dead?: boolean; holder?: string | null } = {};
  const other = renewalSetup({ state });
  const d = await other.s.issue(input(), by);
  other.at('2027-11-01T10:00:00.000Z');
  state.dead = true;
  assert.deepEqual((await other.s.renewalRun({ dryRun: true, markets: '*' }, 'job')).needsDecision.map((x) => [x.policyId, x.issue]), [[d.id, 'animal-died']]);
  state.dead = false;
  state.holder = null;
  assert.deepEqual((await other.s.renewalRun({ dryRun: true, markets: '*' }, 'job')).needsDecision.map((x) => x.issue), ['policyholder-unavailable']);
  assert.equal((await other.s.renewalRun({ dryRun: true, markets: new Set(['NO']) }, 'job')).checked, 0);
});

test('the term length comes from the product, within the market\'s maximum', async () => {
  const monthly = renewalSetup({ offers: { 'SE-HUND@1': offer({ termMonths: 1, renewalLeadDays: 10 }) } });
  const p = await monthly.s.issue(input(), by);
  assert.deepEqual([p.terms[0]!.startDate, p.terms[0]!.endDate], ['2026-12-01', '2027-01-01']);
  monthly.at('2026-12-22T10:00:00.000Z');
  assert.deepEqual((await monthly.s.renewalRun({ dryRun: false, markets: '*' }, 'job')).renewed.map((x) => x.endDate), ['2027-02-01']);
  const long = renewalSetup({ offers: { 'SE-HUND@1': offer({ termMonths: 24 }) } });
  await rejects(long.s.issue(input(), by), 'validation', /at most 12/);
});

function transferSetup() {
  let now = '2026-11-15T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const markets: Record<string, string> = { pty_anna: 'SE', pty_bo: 'SE' };
  const s = new PolicyService({
    store,
    products: { offer: async () => offer(), versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01' }) },
    parties: { marketOf: async (id) => markets[id] ?? null },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { s, store, at: (iso: string) => (now = iso) };
}
const sold = (id: string, from: string) => ({ id, type: 'animal.ownership_changed', animalId: 'ani_rex', data: { fromPartyId: 'pty_anna', toPartyId: 'pty_bo', from } });

test('a sale becomes a transfer proposal; accepted, the policy changes policyholder from the day of sale', async () => {
  const { s, store, at } = transferSetup();
  const p = await s.issue(yearly, by); // 2026-12-01 to 2027-12-01, 365 000 a year
  at('2027-06-10T10:00:00.000Z');
  const pr = await s.handleAnimalEvent(sold('aev_1', '2027-06-01'));
  assert.deepEqual([pr?.kind, pr?.deadline, pr?.details], ['transfer', '2027-07-10', { fromPartyId: 'pty_anna', toPartyId: 'pty_bo', from: '2027-06-01' }]);
  assert.equal(await s.handleAnimalEvent(sold('aev_1', '2027-06-01')), null); // handled before
  assert.equal(await s.handleAnimalEvent({ id: 'aev_x', type: 'animal.ownership_changed', animalId: 'ani_other', data: { toPartyId: 'pty_bo', from: '2027-06-01' } }), null);

  await rejects(s.acceptProposal(pr!.id, { channel: ' ' }, 'cs'), 'validation', /channel/);
  const done = await s.acceptProposal(pr!.id, { channel: 'web', reference: 'sign-123' }, 'cs');
  assert.equal(done.decision?.outcome, 'accepted');
  await rejects(s.acceptProposal(pr!.id, { channel: 'web' }, 'cs'), 'conflict', /already accepted/);

  const after = await s.get(p.id);
  assert.deepEqual(after.versions.map((v) => [v.validFrom, v.validTo, v.policyholderPartyId]), [['2026-12-01', '2027-06-01', 'pty_anna'], ['2027-06-01', '2027-12-01', 'pty_bo']]);
  // What was known before the transfer still shows Anna on 1 July.
  assert.equal((await store.versionAt(p.id, '2027-07-01', '2027-06-09T00:00:00.000Z'))?.policyholderPartyId, 'pty_anna');
  const tx = (await s.transactions(p.id)).at(-1)!;
  // From 2027-06-01 to 2027-12-01: 183 days.
  assert.deepEqual([tx.type, tx.transfer?.premium, tx.transfer?.acceptance.channel], ['transfer', { amount: 183_000, currency: 'SEK' }, 'web']);
  assert.equal((await s.getPolicyAt(p.id, '2027-03-01'))?.inceptionDate, '2026-12-01'); // the waiting period does not restart
  assert.deepEqual((await s.findByPolicyholder('pty_bo')).map((x) => x.id), [p.id]);
  assert.deepEqual(await s.holderPeriods('pty_anna'), [{ policyId: p.id, from: '2026-12-01', to: '2027-06-01' }]);
  assert.deepEqual(await s.holderPeriods('pty_bo'), [{ policyId: p.id, from: '2027-06-01', to: '2027-12-01' }]);
  assert.ok((await store.pendingEvents(100)).some((e) => e.type === 'policy.transferred'));
});

test('a transfer the new owner rejects, or does not accept in time, ends the policy from the day of sale', async () => {
  const a = transferSetup();
  const p = await a.s.issue(yearly, by);
  a.at('2027-06-10T10:00:00.000Z');
  const pr = (await a.s.handleAnimalEvent(sold('aev_1', '2027-06-01')))!;
  await rejects(a.s.rejectProposal(pr.id, { reason: ' ' }, 'cs'), 'validation', /reason/);
  const no = await a.s.rejectProposal(pr.id, { reason: 'Bo has his own insurance' }, 'cs');
  assert.equal(no.decision?.outcome, 'rejected');
  const tx = (await a.s.transactions(p.id)).at(-1)!;
  assert.deepEqual([tx.cancellation?.reason, tx.cancellation?.effectiveDate, no.decision?.transactionId], ['need-ceased', '2027-06-01', tx.id]);

  const b = transferSetup();
  const q = await b.s.issue(yearly, by);
  b.at('2027-06-10T10:00:00.000Z');
  const late = (await b.s.handleAnimalEvent(sold('aev_2', '2027-06-01')))!;
  b.at('2027-07-10T10:00:00.000Z');
  assert.deepEqual(await b.s.expireProposals('*', 'job'), []); // the deadline day still counts
  b.at('2027-07-11T10:00:00.000Z');
  await rejects(b.s.acceptProposal(late.id, { channel: 'web' }, 'cs'), 'conflict', /expired 2027-07-10/);
  const expired = await b.s.expireProposals('*', 'job');
  assert.deepEqual(expired.map((x) => [x.id, x.decision?.outcome]), [[late.id, 'expired']]);
  assert.equal((await b.s.getPolicyAt(q.id, '2027-06-15'))?.status, 'cancelled');
});

test('a death becomes a cancellation proposal; accepted, the policy ends from the day of death; rejected, nothing changes', async () => {
  const { s, at } = transferSetup();
  const p = await s.issue(yearly, by);
  at('2027-03-20T10:00:00.000Z');
  const died = { id: 'aev_9', type: 'animal.died', animalId: 'ani_rex', data: { deceasedOn: '2027-03-01' } };
  const pr = (await s.handleAnimalEvent(died))!;
  assert.deepEqual([pr.kind, pr.details, pr.deadline], ['cancel-death', { deceasedOn: '2027-03-01' }, undefined]);
  assert.deepEqual((await s.listProposals({ pending: true })).map((x) => x.id), [pr.id]);
  const wrong = await s.rejectProposal(pr.id, { reason: 'Registered on the wrong animal' }, 'cs');
  assert.deepEqual([wrong.decision?.outcome, wrong.decision?.transactionId], ['rejected', undefined]);
  assert.equal((await s.get(p.id)).versions.length, 1);

  const again = (await s.handleAnimalEvent({ ...died, id: 'aev_10' }))!;
  const yes = await s.acceptProposal(again.id, { channel: 'n/a' }, 'cs');
  const tx = (await s.transactions(p.id)).at(-1)!;
  assert.deepEqual([yes.decision?.transactionId, tx.cancellation?.effectiveDate, tx.cancellation?.refund.amount], [tx.id, '2027-03-01', 275_000]);
  assert.deepEqual((await s.listProposals({ policyId: p.id })).map((x) => x.decision?.outcome), ['rejected', 'accepted']);
  await rejects(s.getProposal('ppr_none'), 'not_found');
});

function changeSetup() {
  let now = '2026-11-15T10:00:00.000Z';
  let n = 0;
  const highOffer = offer({
    vetCareTermsFor: (c) => {
      const annualLimit = c.annualLimit ?? 6_000_000;
      if (![3_000_000, 6_000_000].includes(annualLimit)) throw new Error(`No annual limit ${annualLimit}`);
      const high = c.deductible === 'high';
      return { ...vetCare, annualLimit, deductible: { ...vetCare.deductible, fixed: high ? 400_000 : 200_000 }, deductibleOption: c.deductible ?? 'standard' };
    },
  });
  const s = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async () => highOffer, versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01' }) },
    parties: { marketOf: async () => 'SE' },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { s, at: (iso: string) => (now = iso) };
}

test('a change during the term applies from a day, with the premium adjusted for the days left', async () => {
  const { s, at } = changeSetup();
  const p = await s.issue(yearly, by); // 365 000 a year, 2026-12-01 to 2027-12-01
  at('2027-06-01T10:00:00.000Z');
  await rejects(s.change(p.id, { from: '2027-05-31', vetCare: { deductible: 'high' }, premium: { amount: 292_000, currency: 'SEK' }, reason: 'x' }, 'cs'), 'validation', /before today/);
  await rejects(s.change(p.id, { from: '2027-06-01', vetCare: { deductible: 'high' }, premium: { amount: 292_000, currency: 'SEK' }, reason: ' ' }, 'cs'), 'validation', /reason/);
  await rejects(s.change(p.id, { from: '2027-06-01', vetCare: {}, premium: { amount: 365_000, currency: 'SEK' }, reason: 'x' }, 'cs'), 'conflict', /changes nothing/);
  await rejects(s.change(p.id, { from: '2027-06-01', vetCare: { annualLimit: 1 }, premium: { amount: 365_000, currency: 'SEK' }, reason: 'x' }, 'cs'), 'validation', /annual limit/);

  // A higher deductible for a lower premium: 292 000 a year from 2027-06-01, 183 days left of 365.
  const tx = await s.change(p.id, { from: '2027-06-01', vetCare: { deductible: 'high' }, premium: { amount: 292_000, currency: 'SEK' }, reason: 'The customer chose a higher deductible' }, 'cs');
  assert.deepEqual([tx.type, tx.change?.changeNo, tx.change?.deductibleOption, tx.change?.premiumAdjustment], ['change', 1, 'high', -36_600]);
  const after = await s.get(p.id);
  assert.deepEqual(after.versions.map((v) => [v.validFrom, v.validTo, v.changeNo ?? null]), [['2026-12-01', '2027-06-01', null], ['2027-06-01', '2027-12-01', 1]]);
  assert.equal(after.terms[0]!.changes?.length, 1);
  assert.equal((await s.getPolicyAt(p.id, '2027-05-31'))?.vetCare?.deductible.fixed, 200_000);
  assert.equal((await s.getPolicyAt(p.id, '2027-06-15'))?.vetCare?.deductible.fixed, 400_000);
  assert.equal((await s.getPolicyAt(p.id, '2027-06-15', '2027-05-01T00:00:00.000Z'))?.vetCare?.deductible.fixed, 200_000);

  // A cancellation later refunds at the new rate: 2027-09-01 to 2027-12-01 is 91 days at 292 000 a year.
  at('2027-08-31T10:00:00.000Z');
  const c = await s.cancel(p.id, { reason: 'need-ceased', effectiveDate: '2027-09-01', note: 'Died' }, 'cs');
  assert.equal(c.cancellation?.refund.amount, Math.round((292_000 * 91) / 365));
});

test('the renewal keeps the changed choices and premium, and a change is made in the latest term', async () => {
  const { s, at } = changeSetup();
  const p = await s.issue(yearly, by);
  at('2027-06-01T10:00:00.000Z');
  await s.change(p.id, { from: '2027-06-01', vetCare: { annualLimit: 3_000_000 }, premium: { amount: 300_000, currency: 'SEK' }, reason: 'Lower amount' }, 'cs');
  at('2027-10-20T10:00:00.000Z');
  await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  const t2 = (await s.get(p.id)).terms[1]!;
  assert.deepEqual([t2.vetCare.annualLimit, t2.premium], [3_000_000, 300_000]);
  await rejects(s.change(p.id, { from: '2027-11-01', vetCare: {}, premium: { amount: 365_000, currency: 'SEK' }, reason: 'x' }, 'cs'), 'conflict', /already renewed to term 2/);
  const tx = await s.change(p.id, { from: '2027-12-01', vetCare: { annualLimit: 6_000_000 }, premium: { amount: 365_000, currency: 'SEK' }, reason: 'Back' }, 'cs');
  assert.equal(tx.change?.termNo, 2);
});

test('a group holds policies of one policyholder; a policy leaves it when the animal is sold', async () => {
  const { s, at } = transferSetup();
  const p = await s.issue(yearly, by);
  const q = await s.issue({ ...yearly, animalId: 'ani_rex2' }, by);
  await rejects(s.createGroup({ market: 'SE', kind: 'litter', holderPartyId: 'pty_anna' }, 'cs'), 'validation', /litterId/);
  await rejects(s.createGroup({ market: 'SE', kind: 'household', holderPartyId: 'pty_none' }, 'cs'), 'validation', /party/);
  const g = await s.createGroup({ market: 'SE', kind: 'litter', holderPartyId: 'pty_anna', litterId: 'lit_1' }, 'cs');
  await s.addMember(g.id, { policyId: p.id }, 'cs');
  await s.addMember(g.id, { policyId: q.id, from: '2027-01-01' }, 'cs');
  await rejects(s.addMember(g.id, { policyId: p.id }, 'cs'), 'conflict', /already a member/);
  const other = await s.createGroup({ market: 'SE', kind: 'household', holderPartyId: 'pty_bo' }, 'cs');
  await rejects(s.addMember(other.id, { policyId: q.id, from: '2027-02-01' }, 'cs'), 'validation', /held by another party/);
  let now = await s.getGroup(g.id);
  assert.deepEqual(now.members.map((m) => [m.policyId, m.from, m.to ?? null]), [[p.id, '2026-12-01', null], [q.id, '2027-01-01', null]]);

  // Rex is sold to Bo from 1 June: his policy leaves Anna's group that day.
  at('2027-06-10T10:00:00.000Z');
  const pr = (await s.handleAnimalEvent(sold('aev_g1', '2027-06-01')))!;
  await s.acceptProposal(pr.id, { channel: 'web' }, 'cs');
  now = await s.getGroup(g.id);
  assert.deepEqual(now.members.map((m) => [m.policyId, m.to ?? null, m.endReason ?? null]), [[p.id, '2027-06-01', 'The animal was sold'], [q.id, null, null]]);
  assert.deepEqual((await s.findGroups({ policyId: p.id })).map((x) => x.id), [g.id]);
  assert.deepEqual((await s.findGroups({ holderPartyId: 'pty_bo' })).map((x) => x.id), [other.id]);
  // Now Bo's, the policy can join Bo's household group.
  await s.addMember(other.id, { policyId: p.id, from: '2027-06-10' }, 'cs');

  await rejects(s.endMember(g.id, p.id, { reason: 'x' }, 'cs'), 'conflict', /not a member/);
  await rejects(s.endMember(g.id, q.id, { reason: ' ' }, 'cs'), 'validation', /reason/);
  const ended = await s.endMember(g.id, q.id, { to: '2027-06-10', reason: 'Left the litter discount' }, 'cs');
  assert.equal(ended.members[1]!.to, '2027-06-10');
  await rejects(s.getGroup('pgr_none'), 'not_found');
});

test('a quote prices the facts with the product\'s tariff, and stores nothing', async () => {
  const tariff = (await import('@petvold/pricing-core/fixtures')).TARIFF;
  let n = 0;
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: { offer: async (pv) => (pv === 'SE-PLAIN@1' ? offer() : offer({ tariffSeries: 'SE-HUND-TARIFF' })), versionOnSale: async () => null },
    animals: { get: async () => ({ market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14' }) },
    parties: { marketOf: async () => 'SE', postalCodeOf: async () => '111 22' },
    tariffs: { tariffInForce: async (series) => (series === 'SE-HUND-TARIFF' ? { content: tariff, ref: { series, version: 1, checksum: 'c' } } : null) },
    clock: { now: () => '2026-03-20T10:00:00.000Z' },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const q = await s.quote({ market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01', animalId: 'ani_bella', policyholderPartyId: 'pty_anna' });
  assert.deepEqual([q.endDate, q.deductibleOption, q.price.annualPremium, q.price.facts.zone, q.price.tariff?.version], ['2027-04-01', 'standard', 493_400, 'city', 1]);
  assert.ok(!JSON.stringify(q).includes('111'));
  // The same facts given directly give the same price.
  const direct = await s.quote({ market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01', animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14' }, postalCode: '11122' });
  assert.equal(direct.price.inputHash, q.price.inputHash);
  assert.equal((await store.findByAnimal('ani_bella')).length, 0);

  const base = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01' };
  await rejects(s.quote({ ...base }), 'validation', /animalId or animal/);
  await rejects(s.quote({ ...base, animalId: 'ani_bella', animal: { species: 'dog', birthDate: '2019-03-14' } }), 'validation', /animalId or animal/);
  await rejects(s.quote({ ...base, startDate: '2026-03-01', animalId: 'ani_bella' }), 'validation', /before today/);
  await rejects(s.quote({ ...base, animalId: 'ani_bella', policyholderPartyId: 'pty_anna', postalCode: '1' }), 'validation', /not both/);
  await rejects(s.quote({ ...base, productVersion: 'SE-PLAIN@1', animalId: 'ani_bella' }), 'conflict', /no tariff/);
  await rejects(s.quote({ ...base, animal: { species: 'dog', birthDate: '2026-05-01' } }), 'validation', /not born/);
});

test('an offer keeps the price and the zone, never the postal code, until its last day; then it expires or is withdrawn (ADR 0047)', async () => {
  let now = '2026-03-20T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: {
      offer: async (pv) =>
        pv === 'SE-PLAIN@1' ? offer() : offer({ tariffSeries: 'SE-HUND-TARIFF', offerValidDays: pv === 'SE-SHORT@1' ? 10 : undefined, paymentIntervals: ['year', 'month'] }),
      versionOnSale: async () => null,
    },
    animals: { get: async () => null },
    parties: { marketOf: async (id) => (id === 'pty_anna' ? 'SE' : null), postalCodeOf: async () => '111 22' },
    tariffs: { tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 'c' } }) },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const animal = { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14', name: ' Bella ' };
  const base = { market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01', animal, requestedVia: 'phone' as const };
  const o = await s.createOffer({ ...base, postalCode: '11122', recipient: { name: ' Eva Ek ', email: 'Eva@Example.test' } }, 'cs');
  assert.deepEqual(
    [o.status, o.validUntil, o.recipient, o.animal.name, o.price.facts.zone, o.premium, o.paymentInterval, o.hasUnderwriting],
    ['open', '2026-04-19', { name: 'Eva Ek', email: 'Eva@Example.test', language: 'sv' }, 'Bella', 'city', { amount: o.price.termPremium, currency: 'SEK' }, 'year', false],
  );
  assert.ok(!JSON.stringify(o).includes('11122'), 'the postal code is not kept');
  // The same price as a quote for the same facts.
  const q = await s.quote({ market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01', animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14' }, postalCode: '11122' });
  assert.equal(o.price.inputHash, q.price.inputHash);
  // To a customer: the party's address gives the zone, and the event names the party but no one's name or address.
  const toAnna = await s.createOffer({ ...base, productVersion: 'SE-SHORT@1', paymentInterval: 'month', recipient: { partyId: 'pty_anna' } }, 'cs');
  assert.deepEqual([toAnna.recipient, toAnna.validUntil, toAnna.paymentInterval, toAnna.price.facts.zone], [{ partyId: 'pty_anna' }, '2026-03-30', 'month', 'city']);
  const events = await store.pendingEvents(10);
  assert.deepEqual(events.map((e) => [e.type, e.offerId, e.data.market]), [['offer.created', o.id, 'SE'], ['offer.created', toAnna.id, 'SE']]);
  assert.equal(events[1]!.data.partyId, 'pty_anna');
  assert.ok(!JSON.stringify(events).includes('Eva'), 'no name or email address in the events');

  await rejects(s.createOffer({ ...base, recipient: { name: 'Eva', email: 'not-an-address' } }, 'cs'), 'validation', /email/);
  await rejects(s.createOffer({ ...base, recipient: { name: 'Eva', email: 'eva@example.test', language: 'de' } }, 'cs'), 'validation', /language/);
  await rejects(s.createOffer({ ...base, recipient: { partyId: 'pty_anna' }, postalCode: '11122' }, 'cs'), 'validation', /postalCode/);
  await rejects(s.createOffer({ ...base, recipient: { partyId: 'pty_none' } }, 'cs'), 'validation', /does not exist/);
  await rejects(s.createOffer({ ...base, requestedVia: 'flyer' as never, recipient: { partyId: 'pty_anna' } }, 'cs'), 'validation', /requestedVia/);
  await rejects(s.createOffer({ ...base, paymentInterval: 'week', recipient: { partyId: 'pty_anna' } }, 'cs'), 'validation', /payment intervals/);
  await rejects(s.createOffer({ ...base, productVersion: 'SE-PLAIN@1', recipient: { partyId: 'pty_anna' } }, 'cs'), 'conflict', /no tariff/);

  assert.deepEqual((await s.listOffers({ email: 'eva@example.TEST' })).map((x) => x.id), [o.id]);
  assert.deepEqual((await s.listOffers({ partyId: 'pty_anna' })).map((x) => x.id), [toAnna.id]);
  assert.deepEqual((await s.listOffers({ from: '2026-03-21' })).length, 0);

  // Withdrawn with a reason, once.
  await rejects(s.withdrawOffer(o.id, ' ', 'cs'), 'validation', /reason/);
  const withdrawn = await s.withdrawOffer(o.id, 'The customer chose another product', 'cs');
  assert.deepEqual([withdrawn.status, withdrawn.end?.reason, withdrawn.end?.endedBy], ['withdrawn', 'The customer chose another product', 'cs']);
  await rejects(s.withdrawOffer(o.id, 'again', 'cs'), 'conflict', /withdrawn/);

  // The last day holds; the day after, the run ends it.
  now = '2026-03-30T21:00:00.000Z'; // 22:00 on the last day in Stockholm
  assert.deepEqual(await s.expireOffers('*', 'job'), []);
  now = '2026-03-30T22:30:00.000Z'; // 00:30 the day after
  assert.deepEqual(await s.expireOffers(new Set(['DE']), 'job'), []);
  const expired = await s.expireOffers('*', 'job');
  assert.deepEqual(expired.map((x) => [x.id, x.status, x.end?.endedBy]), [[toAnna.id, 'expired', 'job']]);
  assert.deepEqual(await s.expireOffers('*', 'job'), []);
  assert.deepEqual((await s.listOffers({ status: 'open' })).length, 0);
  await rejects(s.getOffer('ofr_none'), 'not_found');

  // Retention (ADR 0047 §6): 90 days after the last valid day, the personal data goes; the rest stays.
  const days = () => 90;
  assert.deepEqual(await s.offersDueForErasure('*', days), []);
  now = '2026-06-28T22:30:00.000Z'; // 29 June in Stockholm
  assert.deepEqual((await s.offersDueForErasure('*', days)).map((x) => [x.offer.id, x.retainedUntil]), [[toAnna.id, '2026-06-28']]);
  assert.deepEqual(await s.offersDueForErasure(new Set(['DE']), days), []);
  const erasedAnna = await s.eraseOffer(toAnna.id, { basis: 'retention', reason: 'Retention ended' }, 'job');
  assert.deepEqual(
    [erasedAnna.recipient, erasedAnna.animal, erasedAnna.erasure?.basis, erasedAnna.premium, erasedAnna.status],
    [{ partyId: 'pty_anna' }, { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14' }, 'retention', toAnna.premium, 'expired'],
  );
  // On request, found by the email address: erased at once. Asked again, it is returned as it is.
  await rejects(s.eraseOffer(o.id, { basis: 'erasure-request', reason: ' ' }, 'dpo'), 'validation', /reason/);
  const erasedEva = await s.eraseOffer(o.id, { basis: 'erasure-request', reason: 'Asked by email on 29 June' }, 'dpo');
  assert.deepEqual([erasedEva.recipient, erasedEva.animal.name, erasedEva.erasure?.erasedBy, erasedEva.status], [{ language: 'sv', erased: true }, undefined, 'dpo', 'withdrawn']);
  assert.ok(!/Eva|Bella/.test(JSON.stringify(await s.getOffer(o.id))), 'no name or email address left');
  assert.deepEqual(await s.listOffers({ email: 'eva@example.test' }), []);
  assert.deepEqual((await s.listOffers({ erased: true })).map((x) => x.id), [o.id, toAnna.id]);
  assert.equal((await s.eraseOffer(o.id, { basis: 'retention', reason: 'Again' }, 'job')).erasure?.erasedBy, 'dpo');
  assert.deepEqual(await s.offersDueForErasure('*', days), []);
  // An open offer is withdrawn first.
  const open = await s.createOffer({ ...base, startDate: '2026-07-15', recipient: { name: 'Per Holm', email: 'per@example.test' } }, 'cs');
  const erasedOpen = await s.eraseOffer(open.id, { basis: 'erasure-request', reason: 'Asked on the phone' }, 'dpo');
  assert.deepEqual([erasedOpen.status, erasedOpen.end?.reason, erasedOpen.recipient], ['withdrawn', 'Erased: Asked on the phone', { language: 'sv', erased: true }]);
  const erasedEvents = (await store.pendingEvents(100)).filter((e) => e.type === 'offer.erased');
  assert.deepEqual(erasedEvents.map((e) => [e.offerId, e.data.basis]), [[toAnna.id, 'retention'], [o.id, 'erasure-request'], [open.id, 'erasure-request']]);
});

test('a product with a tariff is priced at issue, change and renewal; a manual premium needs the right and a reason (ADR 0030)', async () => {
  const { TARIFF, PRICE_TERMS } = await import('@petvold/pricing-core/fixtures');
  let now = '2026-03-20T10:00:00.000Z';
  let n = 0;
  const priced = offer({
    tariffSeries: 'SE-HUND-TARIFF',
    priceTermsSeries: 'SE-HUND-TERMS',
    vetCareTermsFor: (c) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' }),
  });
  const s = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async () => priced, versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14' }) },
    parties: { marketOf: async () => 'SE', postalCodeOf: async () => '111 22' },
    tariffs: {
      tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 't' } }),
      priceTermsInForce: async (series) => ({ content: PRICE_TERMS, ref: { series, version: 1, checksum: 'p' } }),
    },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const base = {
    market: 'SE',
    animalId: 'ani_bella',
    policyholderPartyId: 'pty_anna',
    productVersion: 'SE-HUND@1',
    startDate: '2026-04-01',
    acceptance: { channel: 'web', acceptedAt: '2026-03-20T09:59:00.000Z' },
  };

  // Issue: Bella's price, 4 934 kr, with the campaign 20 % off: 3 947 kr.
  const p = await s.issue({ ...base, campaignCode: 'PUPPY2026' }, by);
  const t1 = p.terms[0]!;
  assert.deepEqual([t1.premium, tariffOf(t1.pricing)?.result.basePremium, tariffOf(t1.pricing)?.input.zone, tariffOf(t1.pricing)?.result.tariff?.series], [394_700, 493_400, 'city', 'SE-HUND-TARIFF']);
  assert.equal((tariffOf(t1.pricing)?.input as Record<string, unknown>).postalCode, undefined);
  assert.match((await s.transactions(p.id))[0]!.steps[1]!.note!, /Priced by SE-HUND-TARIFF@1/);

  // A manual premium needs the right, and a reason; the computed premium is kept.
  await rejects(s.issue({ ...base, animalId: 'ani_2', premium: { amount: 300_000, currency: 'SEK' } }, by), 'forbidden', /price-override/);
  await rejects(s.issue({ ...base, animalId: 'ani_2', premium: { amount: 300_000, currency: 'SEK' } }, by, { mayOverridePrice: true }), 'validation', /reason/);
  const manual = await s.issue({ ...base, animalId: 'ani_2', premium: { amount: 300_000, currency: 'SEK' }, priceOverride: { reason: 'Loyal customer' } }, by, { mayOverridePrice: true });
  assert.deepEqual([manual.terms[0]!.premium, tariffOf(manual.terms[0]!.pricing)?.override], [300_000, { computedPremium: 493_400, reason: 'Loyal customer', by }]);
  // The same premium as the tariff's needs no override.
  assert.equal(tariffOf((await s.issue({ ...base, animalId: 'ani_3', premium: { amount: 493_400, currency: 'SEK' } }, by)).terms[0]!.pricing)?.override, undefined);

  // Change from 1 June to the lower annual limit: priced for the whole term at the new choices.
  now = '2026-06-01T10:00:00.000Z';
  const ch = await s.change(p.id, { from: '2026-06-01', vetCare: { annualLimit: 3_000_000 }, reason: 'Lower amount' }, 'cs');
  // 2 400 × 1.3 × 1.1 × 1.15 = 3 946.80 -> 3 947 kr; no campaign on a change.
  assert.equal(ch.change?.premium.amount, 394_700);

  // Renewal: the animal is a year older (8, the same band) and the campaign is not repeated.
  now = '2027-02-20T03:00:00.000Z';
  const run = await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  const renewed = run.renewed.find((r) => r.policyId === p.id)!;
  assert.equal(renewed.premium, 394_700); // 3 000 000 limit kept: 3 947 kr without campaign
  const t2 = (await s.get(p.id)).terms[1]!;
  assert.deepEqual([tariffOf(t2.pricing)?.input.newPolicy, tariffOf(t2.pricing)?.result.facts.ageYears], [false, 8]);
});

test('a renewal into an older age band gets the higher price, and the event carries it (ADR 0030)', async () => {
  const { TARIFF } = await import('@petvold/pricing-core/fixtures');
  let now = '2026-03-20T10:00:00.000Z';
  let n = 0;
  const priced = offer({ tariffSeries: 'SE-HUND-TARIFF', vetCareTermsFor: (c) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' }) });
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: { offer: async () => priced, versionOnSale: async () => 'SE-HUND@1' },
    // A labrador born in March 2017: 9 years old at the start, 10 at the renewal.
    animals: { get: async () => ({ market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2017-03-15' }) },
    parties: { marketOf: async () => 'SE', postalCodeOf: async () => '111 22' },
    tariffs: { tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 't' } }), priceTermsInForce: async () => null },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const p = await s.issue({ market: 'SE', animalId: 'ani_rex', policyholderPartyId: 'pty_anna', productVersion: 'SE-HUND@1', startDate: '2026-04-01', acceptance: { channel: 'web', acceptedAt: now } }, by);
  // 3 000 × 1.3 (7–9 years) × 1.1 (group B) × 1.15 (city) = 4 933.50 -> 4 934 kr.
  assert.deepEqual([p.terms[0]!.premium, tariffOf(p.terms[0]!.pricing)?.result.facts.ageYears], [493_400, 9]);

  now = '2027-02-20T03:00:00.000Z';
  const run = await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  // 3 000 × 1.6 (10 years and older) × 1.1 × 1.15 = 6 072 kr.
  assert.equal(run.renewed.find((r) => r.policyId === p.id)?.premium, 607_200);
  const t2 = (await s.get(p.id)).terms[1]!;
  assert.deepEqual([t2.startDate, t2.premium, tariffOf(t2.pricing)?.result.facts.ageYears, tariffOf(t2.pricing)?.input.newPolicy], ['2027-04-01', 607_200, 10, false]);
  const renewed = (await store.pendingEvents(100)).find((e) => e.type === 'policy.renewed');
  assert.deepEqual(renewed?.data.premium, { amount: 607_200, currency: 'SEK' });
  assert.match((await s.transactions(p.id)).at(-1)!.steps[1]!.note!, /Priced by SE-HUND-TARIFF@1/);
});

test("'today' is the market's date: at 00:30 in Stockholm a policy can start that day, though it is still yesterday in UTC", async () => {
  let n = 0;
  const now = '2026-11-14T23:30:00.000Z'; // 00:30 on 15 November in Stockholm
  const s = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async () => offer(), versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01' }) },
    parties: { marketOf: async () => 'SE' },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const acceptance = { channel: 'web', acceptedAt: now };
  const p = await s.issue(input({ startDate: '2026-11-15', acceptance }), by);
  assert.equal(p.terms[0]!.startDate, '2026-11-15');
  await rejects(s.issue(input({ animalId: 'ani_other', startDate: '2026-11-14', acceptance }), by), 'validation', /before the day it is issued/);
});

// Applications and underwriting (ADR 0031).
function applicationSetup(o: { rulesInForce?: boolean; tariff?: boolean; documents?: AcceptedDocument[] } = {}) {
  let n = 0;
  let now = '2026-11-15T10:00:00.000Z';
  const store = new InMemoryPolicyStore();
  const ref = { series: 'SE-UW', version: 1, checksum: 'u' };
  const uwOffer = offer({
    underwritingSeries: 'SE-UW',
    ...(o.documents ? { documents: o.documents } : {}),
    ...(o.tariff ? { tariffSeries: 'SE-HUND-TARIFF', vetCareTermsFor: (c) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' }) } : {}),
  });
  const s = new PolicyService({
    store,
    products: { offer: async (pv) => ({ 'SE-UW@1': uwOffer, 'SE-HUND@1': offer() })[pv] ?? null, versionOnSale: async () => 'SE-UW@1' },
    animals: {
      get: async (id) =>
        ({
          ani_rex: { market: 'SE', species: 'dog', breed: 'dog-mixed', birthDate: '2024-03-01' },
          ani_old: { market: 'SE', species: 'dog', birthDate: '2015-01-01' },
        })[id] ?? null,
    },
    parties: { marketOf: async () => 'SE', postalCodeOf: async () => '11122' },
    underwriting: { underwritingInForce: async () => (o.rulesInForce === false ? null : { content: UNDERWRITING, ref }) },
    ...(o.tariff ? { tariffs: { tariffInForce: async (series: string) => ({ content: TARIFF, ref: { series, version: 1, checksum: 't' } }) } } : {}),
    engineVersion: 'test-1',
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  return { s, store, ref, at: (iso: string) => (now = iso) };
}
const no = (question: string) => ({ question, value: false });
const allNo = [no('previous-illness'), no('ongoing-symptoms'), no('lameness')];
const application = (o: Partial<ApplicationInput> = {}): ApplicationInput => ({ ...input({ productVersion: 'SE-UW@1' }), answers: allNo, ...o });

test('the payment interval at issue: the product\'s default, or one it allows, in the event for billing (ADR 0040)', async () => {
  const s = setup({ 'SE-HUND@1': offer({ species: ['dog', 'cat'], paymentIntervals: ['year', 'month'], defaultPaymentInterval: 'month' }) });
  const byDefault = await s.issue(input(), by);
  assert.equal((await s.transactions(byDefault.id))[0]!.issue?.paymentInterval, 'month');
  const yearly = await s.issue(input({ animalId: 'ani_cat', paymentInterval: 'year' }), by);
  assert.equal((await s.transactions(yearly.id))[0]!.issue?.paymentInterval, 'year');
  await rejects(s.issue(input({ paymentInterval: 'quarter' }), by), 'validation', /payment intervals year, month/);
});

test('the customer\'s acceptance is stored at issue, with the time Petvold received it (ADR 0031)', async () => {
  const s = setup();
  const p = await s.issue(input(), by);
  const tx = (await s.transactions(p.id))[0]!;
  assert.deepEqual(tx.issue, { acceptance: { channel: 'web', reference: 'sess-1', acceptedAt: '2026-11-15T09:58:00.000Z', receivedAt: '2026-11-15T10:00:00.000Z' }, paymentInterval: 'year' });
  assert.equal(tx.steps[2]!.note, 'Accepted (the product has no underwriting rules)');
  await rejects(s.issue(input({ animalId: 'ani_cat', acceptance: { channel: ' ', acceptedAt: '2026-11-15T09:00:00Z' } }), by), 'validation', /acceptance.channel/);
  await rejects(s.issue(input({ acceptance: { channel: 'web', acceptedAt: 'yesterday' } }), by), 'validation', /timestamp/);
  await rejects(s.issue(input({ acceptance: { channel: 'web', acceptedAt: '2026-11-15T10:06:00Z' } }), by), 'validation', /future/);
});

test('a product with underwriting rules is applied for, not issued directly, and the other way round', async () => {
  const { s } = applicationSetup();
  await rejects(s.issue(input({ productVersion: 'SE-UW@1' }), by), 'validation', /has underwriting rules/);
  await rejects(s.apply(application({ productVersion: 'SE-HUND@1' }), by), 'validation', /no underwriting rules/);
  await rejects(applicationSetup({ rulesInForce: false }).s.apply(application(), by), 'conflict', /no published version in force on 2026-11-15/);
  await rejects(s.apply(application({ answers: [no('previous-illness')] }), by), 'validation', /Unanswered questions: ongoing-symptoms, lameness/);
  assert.deepEqual(await s.listApplications(), []);
});

test('an accepted application issues the policy in the same transaction, with the evidence', async () => {
  const { s, store, ref } = applicationSetup();
  const a = await s.apply(application(), by);
  assert.deepEqual([a.status, a.underwriting.result.outcome, a.underwriting.engineVersion, a.underwriting.result.rules], ['accepted', 'accept', 'test-1', ref]);
  assert.deepEqual([a.premium, a.acceptance.receivedAt, a.receivedBy], [{ amount: 480_000, currency: 'SEK' }, '2026-11-15T10:00:00.000Z', by]);
  const p = await s.get(a.policyId!);
  assert.deepEqual(p.terms[0]!.riders, []);
  const tx = (await s.transactions(p.id))[0]!;
  assert.equal(tx.issue?.applicationId, a.id);
  assert.equal(tx.steps[2]!.note, `Accepted by SE-UW@1 (${a.id})`);
  assert.deepEqual(await s.getApplication(a.id), a);
  const events = await store.pendingEvents(10);
  assert.deepEqual(
    events.map((e) => [e.type, e.applicationId, e.policyId]),
    [
      ['application.received', a.id, undefined],
      ['application.accepted', a.id, p.id],
      ['policy.issued', undefined, p.id],
    ],
  );
  assert.equal(events[2]!.data.applicationId, a.id);
  // The evidence recomputes to the same outcome.
  const again = underwrite({ content: UNDERWRITING, ref }, a.underwriting.input);
  assert.deepEqual([again.outcome, again.inputHash], [a.underwriting.result.outcome, a.underwriting.result.inputHash]);
});

test('a declared illness becomes a rider on the term, which the claims engine sees', async () => {
  const { s } = applicationSetup();
  const a = await s.apply(application({ answers: [{ question: 'previous-illness', value: true, diagnosisCodes: ['ORA-OTIT'] }, no('ongoing-symptoms'), { question: 'lameness', value: true }] }), by);
  assert.deepEqual([a.status, a.underwriting.result.outcome], ['accepted', 'accept-with-riders']);
  const riders = (await s.get(a.policyId!)).terms[0]!.riders;
  assert.deepEqual(
    riders.map((r) => [r.diagnosisCodes, r.validFrom, r.source, r.applicationId, r.question]),
    [
      [['ORA-OTIT'], '2026-12-01', 'underwriting', a.id, 'previous-illness'],
      [['ORT-HALTA-HB-H', 'ORT-HALTA-HB-V'], '2026-12-01', 'underwriting', a.id, 'lameness'],
    ],
  );
  assert.match(riders[0]!.id, /^rdr_/);
  assert.match((await s.transactions(a.policyId!))[0]!.steps[2]!.note!, /Accepted with 2 rider\(s\) by SE-UW@1/);
  assert.deepEqual((await s.getPolicyAt(a.policyId!, '2027-01-01'))?.riders.map((r) => r.question), ['previous-illness', 'lameness']);
});

test('a referred application waits without a policy; a declined one keeps its reasons', async () => {
  const { s, store } = applicationSetup();
  const referred = await s.apply(application({ answers: [no('previous-illness'), { question: 'ongoing-symptoms', value: true }, no('lameness')] }), by);
  assert.deepEqual([referred.status, referred.policyId, referred.underwriting.result.reasons], ['referred', undefined, ['ongoing-symptoms']]);
  assert.deepEqual(await s.findByAnimal('ani_rex'), []);
  assert.deepEqual(await s.activityOf('pty_anna'), { ongoing: true });

  const declined = await s.apply(application({ animalId: 'ani_old' }), by);
  assert.deepEqual([declined.status, declined.underwriting.result.reasons, declined.underwriting.input.birthDate], ['declined', ['too-old'], '2015-01-01']);
  assert.deepEqual((await s.listApplications({ status: 'referred' })).map((x) => x.id), [referred.id]);
  assert.deepEqual((await s.listApplications({ animalId: 'ani_old' })).map((x) => x.id), [declined.id]);
  assert.deepEqual(
    (await store.pendingEvents(10)).map((e) => [e.type, e.policyId]),
    [
      ['application.received', undefined],
      ['application.referred', undefined],
      ['application.received', undefined],
      ['application.declined', undefined],
    ],
  );
  await rejects(s.getApplication('app_none'), 'not_found');
});

test('a quote with answers says what an application would lead to; nothing is stored', async () => {
  const { s } = applicationSetup({ tariff: true });
  const base = { market: 'SE', productVersion: 'SE-UW@1', startDate: '2026-12-01', animalId: 'ani_rex', postalCode: '11122' };
  const q = await s.quote({ ...base, answers: [{ question: 'previous-illness', value: true, diagnosisCodes: ['CAR-MITRAL'] }, no('ongoing-symptoms'), no('lameness')] });
  assert.deepEqual([q.underwriting?.outcome, q.underwriting?.reasons], ['decline', ['heart-disease']]);
  assert.equal((await s.quote(base)).underwriting, undefined);
  await rejects(s.quote({ ...base, answers: [] }), 'validation', /Unanswered/);
  assert.deepEqual(await s.listApplications(), []);
});

const symptoms = [no('previous-illness'), { question: 'ongoing-symptoms', value: true }, no('lameness')];

test('a person accepts a referred application: the policy is issued at the premium applied for, with the rules\' riders or the person\'s', async () => {
  const { s, store } = applicationSetup();
  const a = await s.apply(application({ answers: [{ question: 'previous-illness', value: true, diagnosisCodes: ['ORA-OTIT'] }, { question: 'ongoing-symptoms', value: true }, no('lameness')] }), by);
  assert.deepEqual([a.status, a.deadline, a.underwriting.result.riders.length], ['referred', '2026-12-15', 1]);
  await rejects(s.decideApplication(a.id, { outcome: 'accept', note: ' ' }, 'uw'), 'validation', /grounds/);
  await rejects(s.decideApplication(a.id, { outcome: 'accept', note: 'ok', reason: 'x-y' }, 'uw'), 'validation', /only for decline/);
  await rejects(s.decideApplication(a.id, { outcome: 'accept', note: 'ok', startDate: '2026-11-14' }, 'uw'), 'validation', /has passed/);
  await rejects(s.decideApplication(a.id, { outcome: 'accept', note: 'ok', riders: [{ diagnosisCodes: [], description: 'x' }] }, 'uw'), 'validation', /diagnosis codes/);

  const d = await s.decideApplication(a.id, { outcome: 'accept', note: 'The vet record shows the symptoms were a cold' }, 'uw');
  assert.deepEqual([d.status, d.decision?.outcome, d.decision?.decidedBy, d.policyId], ['accepted', 'accepted', 'uw', d.decision?.policyId]);
  const p = await s.get(d.policyId!);
  assert.deepEqual(p.terms[0]!.riders.map((r) => [r.diagnosisCodes, r.source, r.question, r.applicationId]), [[['ORA-OTIT'], 'underwriting', 'previous-illness', a.id]]);
  assert.deepEqual([p.terms[0]!.premium, p.terms[0]!.startDate], [480_000, '2026-12-01']);
  const tx = (await s.transactions(p.id))[0]!;
  assert.deepEqual([tx.issue?.applicationId, tx.issue?.acceptance], [a.id, a.acceptance]);
  assert.match(tx.steps[2]!.note!, /Accepted by uw after manual underwriting/);
  assert.deepEqual((await store.pendingEvents(10)).map((e) => e.type).slice(-2), ['application.accepted', 'policy.issued']);
  await rejects(s.decideApplication(a.id, { outcome: 'decline', reason: 'x-y', note: 'n' }, 'uw'), 'conflict', /is accepted/);

  // The person's own riders replace the rules' proposals, and a later start replaces one that passed.
  const { s: s2, at } = applicationSetup();
  const c = await s2.apply(application({ startDate: '2026-11-20', answers: symptoms }), by);
  at('2026-11-25T08:00:00.000Z');
  await rejects(s2.decideApplication(c.id, { outcome: 'accept', note: 'ok' }, 'uw'), 'validation', /2026-11-20 has passed/);
  const e = await s2.decideApplication(c.id, { outcome: 'accept', note: 'Lame once as a puppy', startDate: '2026-11-26', riders: [{ diagnosisCodes: ['ORT-HALTA-HB-V', 'ORT-HALTA-HB-H'], description: 'Lameness' }] }, 'uw');
  const t = (await s2.get(e.policyId!)).terms[0]!;
  assert.deepEqual([t.startDate, t.riders.map((r) => [r.diagnosisCodes, r.source, r.validFrom])], ['2026-11-26', [[['ORT-HALTA-HB-H', 'ORT-HALTA-HB-V'], 'manual', '2026-11-26']]]);
});

test('a person declines with a reason code; the channel withdraws; an application not decided in time expires', async () => {
  const { s, store, at } = applicationSetup();
  const a = await s.apply(application({ answers: symptoms }), by);
  await rejects(s.decideApplication(a.id, { outcome: 'decline', note: 'Infection' }, 'uw'), 'validation', /reason code/);
  const d = await s.decideApplication(a.id, { outcome: 'decline', reason: 'ongoing-symptoms', note: 'Ongoing ear infection' }, 'uw');
  assert.deepEqual([d.status, d.decision?.reason, d.policyId], ['declined', 'ongoing-symptoms', undefined]);
  await rejects(s.withdrawApplication(a.id, {}, 'web'), 'conflict', /is declined/);

  const w = await s.withdrawApplication((await s.apply(application({ answers: symptoms }), by)).id, { reason: 'The customer changed their mind' }, 'web');
  assert.deepEqual([w.status, w.decision?.note], ['withdrawn', 'The customer changed their mind']);
  const declinedAtOnce = await s.apply(application({ animalId: 'ani_old' }), by);
  await rejects(s.withdrawApplication(declinedAtOnce.id, {}, 'web'), 'conflict', /is declined/);

  const late = await s.apply(application({ answers: symptoms }), by);
  at('2026-12-15T12:00:00.000Z'); // the last day: still open
  assert.deepEqual(await s.expireApplications('*', 'job'), []);
  at('2026-12-16T12:00:00.000Z');
  await rejects(s.decideApplication(late.id, { outcome: 'decline', reason: 'x-y', note: 'n' }, 'uw'), 'conflict', /expired after 2026-12-15/);
  assert.deepEqual(await s.expireApplications(new Set(['DE']), 'job'), []);
  const expired = await s.expireApplications('*', 'job');
  assert.deepEqual(expired.map((x) => [x.id, x.status, x.decision?.note]), [[late.id, 'expired', 'Not decided by 2026-12-15']]);
  assert.deepEqual(await s.expireApplications('*', 'job'), []);
  assert.deepEqual((await s.listApplications({ status: 'referred' })), []);
  assert.deepEqual((await store.pendingEvents(20)).filter((e) => e.type === 'application.withdrawn' || e.type === 'application.expired').map((e) => e.type), ['application.withdrawn', 'application.expired']);
  // Nothing waits any more: the party's last relation is the latest decision.
  assert.deepEqual(await s.activityOf('pty_anna'), { lastDate: '2026-12-16' });
});

// The documents the customer was shown (ADR 0032).
const docs: AcceptedDocument[] = [
  { type: 'terms', language: 'sv', sha256: 'a'.repeat(64) },
  { type: 'pre-contract', language: 'sv', sha256: 'b'.repeat(64) },
  { type: 'ipid', language: 'sv', sha256: 'c'.repeat(64) },
];
const shown = (list: AcceptedDocument[]) => ({ channel: 'web', reference: 'sess-1', acceptedAt: '2026-11-15T09:58:00.000Z', documents: list });

test('the acceptance names the product\'s documents the customer was shown, with their checksums (ADR 0032)', async () => {
  const s = setup({ 'SE-HUND@1': offer({ documents: docs }), 'SE-BARE@1': offer() });
  await rejects(s.issue(input(), by), 'validation', /must name the terms and pre-contract/);
  await rejects(s.issue(input({ acceptance: shown([docs[0]!]) }), by), 'validation', /must name the pre-contract/);
  await rejects(s.issue(input({ acceptance: shown([docs[0]!, { ...docs[1]!, sha256: 'd'.repeat(64) }]) }), by), 'validation', /pre-contract document in 'sv' is not the one SE-HUND@1 has/);
  await rejects(s.issue(input({ acceptance: shown([...docs, { type: 'terms', language: 'en', sha256: 'a'.repeat(64) }]) }), by), 'validation', /has no terms document in 'en'/);
  await rejects(s.issue(input({ acceptance: shown([docs[0]!, docs[0]!]) }), by), 'validation', /twice/);
  await rejects(s.issue(input({ productVersion: 'SE-BARE@1', acceptance: shown([docs[0]!]) }), by), 'validation', /SE-BARE@1 has no terms document/);

  // Upper-case hex is the same checksum; the stored list is sorted.
  const p = await s.issue(input({ acceptance: shown([{ ...docs[1]!, sha256: 'B'.repeat(64) }, docs[0]!]) }), by);
  assert.deepEqual((await s.transactions(p.id))[0]!.issue?.acceptance.documents, [docs[1], docs[0]]);
});

test('an application keeps the documents, and a person\'s acceptance of it issues with them', async () => {
  const { s } = applicationSetup({ documents: docs });
  await rejects(s.apply(application({ answers: symptoms }), by), 'validation', /must name the terms/);
  const a = await s.apply(application({ answers: symptoms, acceptance: shown(docs.slice(0, 2)) }), by);
  assert.deepEqual([a.status, a.acceptance.documents], ['referred', [docs[1], docs[0]]]);
  const d = await s.decideApplication(a.id, { outcome: 'accept', note: 'The symptoms were a cold' }, 'uw');
  const tx = (await s.transactions(d.policyId!))[0]!;
  assert.deepEqual(tx.issue?.acceptance, a.acceptance);
});

// Life cover (ADR 0043) -------------------------------------------------------------------

const LIFE = {
  sums: [1_000_000, 2_000_000, 3_000_000],
  maxEntryAgeYears: 6,
  endsAtAgeYears: 10,
  endsAtAgeByBreed: { 'dog-great-dane': 8 },
  valueByAge: [
    { fromYears: 0, bp: 10_000 },
    { fromYears: 6, bp: 7_500 },
    { fromYears: 8, bp: 5_000 },
  ],
  waitingPeriodDays: 30,
};

function lifeSetup(birthDate: string, breed = 'dog-labrador-retriever') {
  let now = '2026-03-20T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: {
      offer: async () => offer({ tariffSeries: 'SE-HUND-TARIFF', life: LIFE, vetCareTermsFor: (c) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' }) }),
      versionOnSale: async () => 'SE-HUND@1',
    },
    animals: { get: async () => ({ market: 'SE', species: 'dog', breed, birthDate }) },
    parties: { marketOf: async () => 'SE', postalCodeOf: async () => '111 22' },
    tariffs: { tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 't' } }), priceTermsInForce: async () => null },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const issue = (o: Partial<IssueInput> = {}) =>
    s.issue({ market: 'SE', animalId: 'ani_rex', policyholderPartyId: 'pty_anna', productVersion: 'SE-HUND@1', startDate: '2026-04-01', acceptance: { channel: 'web', acceptedAt: now }, ...o }, by);
  return { s, store, issue, at: (t: string) => (now = t) };
}

test('life cover is chosen at issue, priced with the tariff and carried in the event (ADR 0043)', async () => {
  // Rex is 2: 3 % of 20 000 kr = 600 kr a year on top of vet care.
  const { s, store, issue } = lifeSetup('2024-03-01');
  const without = await issue({ animalId: 'ani_a' });
  const p = await issue({ animalId: 'ani_b', life: { sum: 2_000_000 } });
  const t = p.terms[0]!;
  assert.deepEqual(t.life, { sum: 2_000_000, coverFrom: '2026-04-01', coverTo: '2027-04-01', endsAtAgeYears: 10, waitingPeriodDays: 30, valueByAge: LIFE.valueByAge });
  assert.equal(t.premium - without.terms[0]!.premium, 60_000);
  assert.deepEqual(tariffOf(t.pricing)?.result.facts.life, { sum: 2_000_000, rateBp: 300, days: 365, annual: 60_000 });
  const issued = (await store.pendingEvents(100)).filter((e) => e.type === 'policy.issued').at(-1)!;
  assert.deepEqual(issued.data.life, { sum: { amount: 2_000_000, currency: 'SEK' }, coverFrom: '2026-04-01', coverTo: '2027-04-01' });
  assert.equal((await s.quote({ market: 'SE', productVersion: 'SE-HUND@1', startDate: '2026-04-01', animalId: 'ani_b', policyholderPartyId: 'pty_anna', life: { sum: 2_000_000 } })).price.termPremium, t.premium);
  await rejects(issue({ animalId: 'ani_c', life: { sum: 1_500_000 } }), 'validation', /no life sum 1500000/);
});

test('life cover is not added after the entry age, and ends the day the animal reaches the age (ADR 0043)', async () => {
  await rejects(lifeSetup('2019-03-01').issue({ life: { sum: 1_000_000 } }), 'validation', /up to 6 years; the animal is 7/);
  // A great dane ends at 8: in the term from April 2027 it turns 8 on 15 August, and the cover ends then.
  assert.deepEqual(lifeTermsFor(LIFE, { breed: 'dog-great-dane', birthDate: '2019-08-15' }, 1_000_000, '2027-04-01', '2028-04-01', '2026-04-01'), {
    sum: 1_000_000,
    coverFrom: '2026-04-01',
    coverTo: '2027-08-15',
    endsAtAgeYears: 8,
    waitingPeriodDays: 30,
    valueByAge: LIFE.valueByAge,
  });
  assert.equal(lifeTermsFor(LIFE, { birthDate: '2016-04-01' }, 1_000_000, '2026-04-01', '2027-04-01'), 'too-old');
});

test('a renewal keeps the life sum and its waiting period start, and drops it once the animal has reached the age (ADR 0043)', async () => {
  const { s, store, issue, at } = lifeSetup('2020-06-01');
  const p = await issue({ life: { sum: 3_000_000 } });
  // At 6 the cover runs the whole term; the renewal from April 2027 keeps it to 1 June 2030, when Rex turns 10.
  at('2027-02-20T03:00:00.000Z');
  await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  const t2 = (await s.get(p.id)).terms[1]!;
  assert.deepEqual([t2.life?.sum, t2.life?.coverFrom, t2.life?.coverTo], [3_000_000, '2026-04-01', '2028-04-01']);
  const renewed = (await store.pendingEvents(100)).find((e) => e.type === 'policy.renewed')!;
  assert.deepEqual(renewed.data.life, { sum: { amount: 3_000_000, currency: 'SEK' }, coverFrom: '2026-04-01', coverTo: '2028-04-01' });
  for (const year of [2028, 2029, 2030]) {
    at(`${year}-02-20T03:00:00.000Z`);
    await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  }
  const terms = (await s.get(p.id)).terms;
  // 2029–2030 ends at the birthday on 1 June 2030; from April 2030 Rex is 9 and the cover ends within the term.
  assert.deepEqual(terms.map((t) => t.life?.coverTo ?? null), ['2027-04-01', '2028-04-01', '2029-04-01', '2030-04-01', '2030-06-01']);
  at('2031-02-20T03:00:00.000Z');
  await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  assert.equal((await s.get(p.id)).terms.at(-1)!.life, undefined, 'Rex is 10: no life cover in the new term');
});

test('a renewal follows the life cover the changes left: a removed one does not follow, a raise in its waiting period does (ADR 0043, F4d)', async () => {
  const { s, issue, at } = lifeSetup('2022-06-01');
  const removed = await issue({ animalId: 'ani_a', life: { sum: 2_000_000 } });
  const raised = await issue({ animalId: 'ani_b', life: { sum: 1_000_000 } });
  at('2027-02-10T10:00:00.000Z');
  await s.change(removed.id, { from: '2027-02-10', vetCare: {}, life: { sum: 0 }, reason: 'Removed' }, 'cs');
  await s.change(raised.id, { from: '2027-03-15', vetCare: {}, life: { sum: 3_000_000 }, reason: 'Raised' }, 'cs');
  at('2027-02-20T03:00:00.000Z');
  await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  assert.equal((await s.get(removed.id)).terms[1]!.life, undefined);
  const t2 = (await s.get(raised.id)).terms[1]!;
  // The raise from 15 March is in its 30 days on 1 April: it follows into the new term.
  assert.deepEqual([t2.life?.sum, t2.life?.coverFrom, t2.life?.raises], [3_000_000, '2026-04-01', [{ from: '2027-03-15', previousSum: 1_000_000 }]]);
});

test('a change registered after a later one comes before it: the later is laid on top again, keeping what it changed (ADR 0006)', async () => {
  const { TARIFF } = await import('@petvold/pricing-core/fixtures');
  let n = 0;
  const priced = offer({ tariffSeries: 'SE-HUND-TARIFF', vetCareTermsFor: (c) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' }) });
  const s = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async () => priced, versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2022-03-14' }) },
    parties: { marketOf: async () => 'SE' },
    tariffs: { tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 't' } }) },
    clock: { now: () => '2026-03-20T10:00:00.000Z' },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const p = await s.issue({ market: 'SE', animalId: 'ani_bella', policyholderPartyId: 'pty_anna', productVersion: 'SE-HUND@1', startDate: '2026-04-01', vetCare: { annualLimit: 3_000_000 }, acceptance: { channel: 'web', acceptedAt: '2026-03-20T09:59:00.000Z' } }, by);
  // First: a higher deductible from 1 October. Then, registered later, a higher annual limit from 1 June.
  await s.change(p.id, { from: '2026-10-01', vetCare: { annualLimit: 3_000_000, deductible: 'high' }, reason: 'Higher deductible' }, by);
  const tx = await s.change(p.id, { from: '2026-06-01', vetCare: { annualLimit: 6_000_000, deductible: 'standard' }, reason: 'Higher limit' }, by);
  assert.deepEqual(tx.change?.rebased, [{ changeNo: 1, from: '2026-10-01', as: 3 }]);
  const on = async (d: string) => {
    const snap = await s.getPolicyAt(p.id, d);
    const r = await s.get(p.id);
    const v = r.versions.find((x) => x.validFrom <= d && d < x.validTo)!;
    return [snap!.vetCare!.annualLimit, effectiveTerms(r.terms[0]!, v).deductibleOption];
  };
  assert.deepEqual(await on('2026-05-01'), [3_000_000, 'standard']);
  assert.deepEqual(await on('2026-07-01'), [6_000_000, 'standard']);
  assert.deepEqual(await on('2026-11-01'), [6_000_000, 'high'], 'October keeps its higher deductible, on the higher limit');
  // The premium follows each piece: the limit costs more from June, the deductible saves from October.
  const t = (await s.get(p.id)).terms[0]!;
  const prem = (no: number) => t.changes!.find((c) => c.changeNo === no)!.premium;
  assert.ok(prem(2) > t.premium && prem(3) < prem(2), `${t.premium} ${prem(2)} ${prem(3)}`);
  assert.ok(tx.change!.premiumAdjustment > 0);
});

test('without a tariff a change before a later one is refused: the later premium cannot be worked out again (ADR 0006)', async () => {
  const s = setup();
  const p = await s.issue(input(), by);
  const from = (d: string, deductible: string) => s.change(p.id, { from: d, vetCare: { deductible }, premium: { amount: 300_000, currency: 'SEK' }, reason: 'x' }, by);
  await from('2027-06-01', 'high');
  await rejects(from('2027-03-01', 'standard'), 'conflict', /later changes from 2027-06-01/);
});

test('laid on top again, a later change keeps the life cover the earlier one set, and the claims engine sees each piece (ADR 0006, 0043)', async () => {
  const { s, issue } = lifeSetup('2022-06-01');
  const p = await issue({ life: { sum: 1_000_000 } });
  await s.change(p.id, { from: '2026-10-01', vetCare: { deductible: 'high' }, reason: 'Higher deductible' }, by);
  await s.change(p.id, { from: '2026-06-01', vetCare: { deductible: 'standard' }, life: { sum: 2_000_000 }, reason: 'Higher life cover' }, by);
  const at = async (d: string) => {
    const snap = (await s.getPolicyAt(p.id, d))!;
    const r = await s.get(p.id);
    return [snap.life?.sum, effectiveTerms(r.terms[0]!, r.versions.find((v) => v.validFrom <= d && d < v.validTo)!).deductibleOption];
  };
  assert.deepEqual(await at('2026-05-01'), [1_000_000, 'standard']);
  assert.deepEqual(await at('2026-07-01'), [2_000_000, 'standard']);
  assert.deepEqual(await at('2026-11-01'), [2_000_000, 'high']);
});

test('the unbroken cover: renewals and changes do not break it, a cancellation does (ADR 0044)', async () => {
  const { s, issue, at } = lifeSetup('2022-06-01');
  const p = await issue();
  await s.change(p.id, { from: '2026-10-01', vetCare: { deductible: 'high' }, reason: 'Higher deductible' }, by);
  at('2027-02-20T03:00:00.000Z');
  await s.renewalRun({ dryRun: false, markets: '*' }, 'job');
  assert.deepEqual([await s.coverStart(p.id, '2026-05-01'), await s.coverStart(p.id, '2026-11-01'), await s.coverStart(p.id, '2027-06-01')], ['2026-04-01', '2026-04-01', '2026-04-01']);
  assert.equal(await s.coverStart(p.id, '2026-03-01'), null, 'before the start');
  // What was known before the renewal: no cover in the new term.
  assert.equal(await s.coverStart(p.id, '2027-06-01', '2027-01-01T00:00:00.000Z'), null);
  at('2027-05-01T10:00:00.000Z');
  await s.cancel(p.id, { reason: 'need-ceased', receivedOn: '2027-05-01', effectiveDate: '2027-04-28', note: 'The dog has died.' }, by);
  assert.equal(await s.coverStart(p.id, '2027-06-01'), null, 'cancelled');
  assert.equal(await s.coverStart(p.id, '2027-04-20'), '2026-04-01');
});

test("a policy or application taken out from an offer gets the offer's price when it holds, and accepts the offer once (ADR 0047, O4)", async () => {
  let now = '2026-03-20T10:00:00.000Z';
  let n = 0;
  const store = new InMemoryPolicyStore();
  const terms = (c: { annualLimit?: number; deductible?: string }) => ({ ...vetCare, annualLimit: c.annualLimit ?? 6_000_000, deductibleOption: c.deductible ?? 'standard' });
  const products: Record<string, ReturnType<typeof offer>> = {
    'SE-HUND@1': offer({ tariffSeries: 'SE-HUND-TARIFF', vetCareTermsFor: terms }),
    'SE-UW@1': offer({ tariffSeries: 'SE-HUND-TARIFF', underwritingSeries: 'SE-UW', vetCareTermsFor: terms }),
  };
  const animals: Record<string, { market: string; species: string; breed?: string; birthDate: string }> = {
    ani_rex: { market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-04-15' },
    ani_twin: { market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-04-15' },
    ani_young: { market: 'SE', species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2024-03-01' },
  };
  const postal: Record<string, string> = { pty_anna: '11122', pty_bo: '41122' };
  const s = new PolicyService({
    store,
    products: { offer: async (pv) => products[pv] ?? null, versionOnSale: async () => null },
    animals: { get: async (id) => animals[id] ?? null },
    parties: { marketOf: async (id) => (postal[id] ? 'SE' : null), postalCodeOf: async (id) => postal[id] ?? null },
    tariffs: { tariffInForce: async (series) => ({ content: TARIFF, ref: { series, version: 1, checksum: 'c' } }) },
    underwriting: { underwritingInForce: async () => ({ content: UNDERWRITING, ref: { series: 'SE-UW', version: 1, checksum: 'u' } }) },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
  });
  const make = (o: Partial<OfferInput> = {}) =>
    s.createOffer(
      {
        market: 'SE',
        productVersion: 'SE-HUND@1',
        startDate: '2026-04-01',
        animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-04-15' },
        postalCode: '11122',
        recipient: { name: 'Eva Ek', email: 'eva@example.test' },
        requestedVia: 'phone',
        ...o,
      },
      'cs',
    );
  const taking = (offerId: string, o: Partial<IssueInput> = {}): IssueInput => {
    const { premium: _none, ...rest } = input({ animalId: 'ani_rex', productVersion: 'SE-HUND@1', startDate: '2026-04-20', acceptance: { channel: 'phone', acceptedAt: '2026-03-25T09:00:00.000Z' }, offerId, ...o });
    return rest;
  };

  // The price holds: the start moved past the dog's 7th birthday, so the tariff now asks more, but the offer's price is used.
  const o1 = await make();
  now = '2026-03-25T10:00:00.000Z';
  const p = await s.issue(taking(o1.id), 'cs');
  const term = p.terms[0]!;
  assert.equal(p.offerId, o1.id);
  assert.equal(term.premium, o1.premium.amount);
  assert.ok(tariffOf(term.pricing)!.override!.computedPremium > o1.premium.amount, 'the tariff gives more at seven years');
  assert.equal(tariffOf(term.pricing)!.override!.reason, `The offer's price (${o1.id})`);
  assert.deepEqual((await s.transactions(p.id))[0]!.issue!.offer, { offerId: o1.id, priceHeld: true });
  const accepted = await s.getOffer(o1.id);
  assert.deepEqual([accepted.status, accepted.end?.partyId, accepted.end?.acceptedAs], ['accepted', 'pty_anna', { policyId: p.id }]);
  assert.deepEqual((await s.listOffers({ partyId: 'pty_anna' })).map((x) => x.id), [o1.id]);
  const events = await store.pendingEvents(20);
  const acc = events.find((e) => e.type === 'offer.accepted')!;
  assert.deepEqual([acc.offerId, acc.data.partyId, acc.data.policyId, acc.data.priceHeld], [o1.id, 'pty_anna', p.id, true]);
  assert.equal(events.find((e) => e.type === 'policy.issued')!.data.offerId, o1.id);
  // Once.
  await rejects(s.issue(taking(o1.id, { animalId: 'ani_young' }), 'cs'), 'conflict', /accepted, not open/);

  // Another zone: the tariff prices it, and the transaction says why.
  const o2 = await make();
  const elsewhere = await s.issue(taking(o2.id, { policyholderPartyId: 'pty_bo', animalId: 'ani_twin', startDate: '2026-04-01' }), 'cs');
  assert.deepEqual((await s.transactions(elsewhere.id))[0]!.issue!.offer, { offerId: o2.id, priceHeld: false, differences: ['zone'] });
  assert.equal(tariffOf(elsewhere.terms[0]!.pricing)!.override, undefined);
  assert.notEqual(elsewhere.terms[0]!.premium, o2.premium.amount);
  await rejects(s.issue({ ...taking('ofr_none'), premium: { amount: 1, currency: 'SEK' } }, 'cs'), 'validation', /offerId or premium/);
  await rejects(s.issue(taking('ofr_none'), 'cs'), 'validation', /does not exist/);

  // An offer to a customer, or tied to one, is that customer's only.
  const toAnna = await make({ recipient: { partyId: 'pty_anna' }, postalCode: undefined });
  await rejects(s.issue(taking(toAnna.id, { policyholderPartyId: 'pty_bo', animalId: 'ani_young' }), 'cs'), 'validation', /is for party pty_anna/);
  const o3 = await make();
  await rejects(s.linkOffer(o3.id, { partyId: 'pty_bo', reason: ' ' }, 'cs'), 'validation', /reason/);
  await rejects(s.linkOffer(o3.id, { partyId: 'pty_none', reason: 'Identified by personal identity number' }, 'cs'), 'validation', /does not exist/);
  const linked = await s.linkOffer(o3.id, { partyId: 'pty_bo', reason: 'Identified by personal identity number' }, 'cs');
  assert.deepEqual([linked.link?.partyId, linked.link?.linkedBy, offerPartyOf(linked)], ['pty_bo', 'cs', 'pty_bo']);
  await rejects(s.linkOffer(o3.id, { partyId: 'pty_anna', reason: 'Again' }, 'cs'), 'conflict', /pty_bo already/);
  await rejects(s.linkOffer(toAnna.id, { partyId: 'pty_bo', reason: 'Identified' }, 'cs'), 'conflict', /pty_anna already/);
  assert.deepEqual((await s.listOffers({ partyId: 'pty_bo' })).map((x) => x.id), [o2.id, o3.id], 'the one taken out and the one tied');
  await rejects(s.issue(taking(o3.id, { animalId: 'ani_young' }), 'cs'), 'validation', /is for party pty_bo/);

  // An application keeps the offer's price, and accepts the offer whatever the outcome; the policy a person issues later names it.
  const o4 = await make({ productVersion: 'SE-UW@1', animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2024-03-01' } });
  const a = await s.apply(
    { ...taking(o4.id, { animalId: 'ani_young', productVersion: 'SE-UW@1', startDate: '2026-04-01' }), answers: [no('previous-illness'), { question: 'ongoing-symptoms', value: true }, no('lameness')] },
    'cs',
  );
  assert.deepEqual([a.status, a.premium.amount, a.offer], ['referred', o4.premium.amount, { offerId: o4.id, priceHeld: true }]);
  assert.deepEqual((await s.getOffer(o4.id)).end?.acceptedAs, { applicationId: a.id });
  const decided = await s.decideApplication(a.id, { outcome: 'accept', note: 'The vet says it has passed' }, 'uw');
  assert.equal((await s.get(decided.policyId!)).offerId, o4.id);

  // After the last day the offer cannot be taken out.
  const late = await make({ startDate: '2026-05-01' });
  now = '2026-04-30T10:00:00.000Z';
  await rejects(s.issue(taking(late.id, { animalId: 'ani_young', startDate: '2026-05-01' }), 'cs'), 'conflict', /valid until 2026-04-24/);
});

function fieldSetup() {
  let now = '2026-11-15T10:00:00.000Z';
  let n = 0;
  const s = new PolicyService({
    store: new InMemoryPolicyStore(),
    products: { offer: async () => offer(), versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => ({ market: 'SE', species: 'dog', birthDate: '2024-03-01' }) },
    parties: { marketOf: async () => 'SE' },
    clock: { now: () => now },
    ids: { next: (p) => `${p}_${++n}` },
    priceFields: async () => [
      { code: 'service', active: true, definition: { appliesTo: 'policy', type: 'code', codes: [{ code: 'police', labels: { en: 'Police' }, active: true }, { code: 'guide', labels: { en: 'Guide' }, active: true }] } },
      { code: 'breeder-referral', active: true, definition: { appliesTo: 'policy', type: 'boolean' } },
      { code: 'weight-kg', active: true, definition: { appliesTo: 'animal', type: 'integer' } },
    ],
  });
  return { s, at: (iso: string) => (now = iso) };
}

test('price fields about the policy are kept on the term, changed from a day and follow at renewal (ADR 0045)', async () => {
  const { s: s2, at: at2 } = fieldSetup();
  await rejects(s2.issue({ ...yearly, fields: { 'weight-kg': 3 } }, by), 'validation', /'weight-kg' is not a price field for the policy/);
  await rejects(s2.issue({ ...yearly, fields: { service: 'army' } }, by), 'validation', /'service' must be one of police, guide/);
  const p = await s2.issue({ ...yearly, fields: { service: 'police', 'breeder-referral': true } }, by);
  assert.deepEqual(p.terms[0]!.fields, { 'breeder-referral': true, service: 'police' });

  at2('2027-06-01T10:00:00.000Z');
  // Only the fields change: a change of its own, at the same premium.
  const tx = await s2.change(p.id, { from: '2027-06-01', vetCare: {}, fields: { service: 'guide' }, premium: { amount: 365_000, currency: 'SEK' }, reason: 'Now a guide dog' }, 'cs');
  assert.equal(tx.change?.premiumAdjustment, 0);
  const after = await s2.get(p.id);
  assert.deepEqual(after.terms[0]!.changes![0]!.fields, { service: 'guide' });
  assert.deepEqual(effectiveTerms(after.terms[0]!, after.versions.at(-1)!).fields, { service: 'guide' });
  // Omitted: as before, so nothing changes.
  await rejects(s2.change(p.id, { from: '2027-07-01', vetCare: {}, premium: { amount: 365_000, currency: 'SEK' }, reason: 'x' }, 'cs'), 'conflict', /changes nothing/);

  at2('2027-11-01T10:00:00.000Z');
  await s2.renew(p.id, { premium: { amount: 365_000, currency: 'SEK' } }, 'cs');
  assert.deepEqual((await s2.get(p.id)).terms[1]!.fields, { service: 'guide' });
});

const imported = (o: Partial<ImportPolicyInput> = {}): ImportPolicyInput => ({
  market: 'SE',
  animalId: 'ani_rex',
  policyholderPartyId: 'pty_anna',
  inceptionDate: '2024-06-01',
  terms: [
    { startDate: '2025-06-01', endDate: '2026-06-01', productVersion: 'SE-HUND@1', premium: 420_000 },
    {
      startDate: '2026-06-01',
      endDate: '2027-06-01',
      productVersion: 'SE-HUND@1',
      vetCare: { deductible: 'high' },
      premium: 450_000,
      riders: [{ description: 'Left knee', diagnosisCodes: ['M23'], validFrom: '2026-06-01' }],
      changes: [{ from: '2026-09-01', vetCare: { deductible: 'standard' }, premium: 480_000 }],
    },
  ],
  source: 'imp_1 POL-77',
  ...o,
});

test('a policy from the old system keeps its first day, terms, changes and exclusions, and tells no one', async () => {
  const s = setup();
  const p = await s.importPolicy(imported(), 'migrator@example.test');
  assert.equal(p.inceptionDate, '2024-06-01');
  assert.deepEqual(p.terms.map((t) => [t.termNo, t.startDate, t.premium, t.deductibleOption]), [[1, '2025-06-01', 420_000, 'standard'], [2, '2026-06-01', 450_000, 'high']]);
  assert.deepEqual(p.terms[1]!.riders.map((r) => [r.description, r.diagnosisCodes, r.source]), [['Left knee', ['M23'], 'manual']]);
  assert.deepEqual(p.terms[1]!.changes?.map((c) => [c.changeNo, c.from, c.premium, c.deductibleOption]), [[1, '2026-09-01', 480_000, 'standard']]);
  // The premiums are the old system's: marked as such, and never taken for a tariff's in a simulation.
  assert.deepEqual([...p.terms.map((t) => t.pricing), p.terms[1]!.changes![0]!.pricing], Array(3).fill({ source: 'import', from: 'imp_1 POL-77' }));
  assert.deepEqual(await s.pricesForSimulation('2025-01-01', '2028-01-01'), []);
  assert.deepEqual(p.versions.map((v) => [v.validFrom, v.validTo, v.termNo, v.changeNo ?? null]), [
    ['2025-06-01', '2026-06-01', 1, null],
    ['2026-06-01', '2026-09-01', 2, null],
    ['2026-09-01', '2027-06-01', 2, 1],
  ]);
  const h = await s.history(p.id);
  assert.deepEqual(h.transactions.map((t) => t.type), ['issue', 'renew', 'change']);
  assert.ok(h.transactions.every((t) => t.steps[0]!.note === 'Imported from the old system: imp_1 POL-77'));
  // The claims engine sees the change, and the waiting period counts from the old first day.
  const snap = await s.getPolicyAt(p.id, '2026-10-01');
  assert.deepEqual([snap?.inceptionDate, snap?.policyYearStart], ['2024-06-01', '2026-06-01']);
});

test('an imported policy may be cancelled, and is refused when its terms do not hold together', async () => {
  const s = setup();
  const p = await s.importPolicy(imported({ terms: [imported().terms[0]!], cancellation: { effectiveDate: '2026-01-15', reason: 'need-ceased' } }), by);
  assert.deepEqual(p.versions.map((v) => [v.validFrom, v.validTo, v.status]), [['2025-06-01', '2026-01-15', 'active'], ['2026-01-15', '2026-06-01', 'cancelled']]);
  assert.deepEqual(await s.checkImport(imported({ animalId: 'ani_dead' })), []);
  const gap = imported({ terms: [imported().terms[0]!, { ...imported().terms[1]!, startDate: '2026-06-02' }] });
  assert.match((await s.checkImport(gap))[0]!, /term 2 does not start the day the term before ends/);
  assert.match((await s.checkImport(imported({ inceptionDate: '2025-07-01' })))[0]!, /inceptionDate/);
  assert.match((await s.checkImport(imported({ animalId: 'ani_rex' })))[0]!, /already has the policy/);
  assert.match((await s.checkImport(imported({ animalId: 'ani_dead', terms: [{ ...imported().terms[0]!, productVersion: 'SE-NONE@1' }] })))[0]!, /does not exist/);
  assert.match((await s.checkImport(imported({ animalId: 'ani_dead', cancellation: { effectiveDate: '2026-08-01', reason: 'need-ceased' } })))[0]!, /before a change/);
});

test('the policies taken out are listed newest first on the market\'s days, and a range must hold together', async () => {
  const store = new InMemoryPolicyStore();
  const s = new PolicyService({
    store,
    products: { offer: async () => null, versionOnSale: async () => 'SE-HUND@1' },
    animals: { get: async () => null },
    parties: { marketOf: async () => null },
    clock: { now: () => '2026-12-22T10:00:00.000Z' },
    ids: { next: (p) => `${p}_1` },
  });
  // 23:30 UTC on 30 November is 00:30 on 1 December in Sweden.
  for (const [n, createdAt] of [[1, '2026-11-30T23:30:00.000Z'], [2, '2026-11-30T22:30:00.000Z'], [3, '2026-12-05T12:00:00.000Z']] as const) {
    const t = issued(n, { animalId: `ani_${n}` });
    await store.issue({ ...t.policy, createdAt }, t.term, t.version, t.transaction, []);
  }
  assert.deepEqual((await s.listIssued()).map((p) => p.id), ['pol_t3', 'pol_t1', 'pol_t2']);
  assert.deepEqual((await s.listIssued({ from: '2026-12-01', to: '2026-12-01' })).map((p) => p.id), ['pol_t1']);
  assert.deepEqual((await s.listIssued({ to: '2026-11-30' })).map((p) => p.id), ['pol_t2']);
  assert.deepEqual(await s.listIssued({ markets: [] }), []);
  await rejects(s.listIssued({ from: '2026-12-05', to: '2026-12-01' }), 'validation', /on or after/);
  await rejects(s.listIssued({ from: '1 dec' }), 'validation');
});
