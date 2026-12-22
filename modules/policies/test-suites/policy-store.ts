/** Shared PolicyStore tests, run against every implementation. */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PolicyConflictError, type Application, type Offer, type Policy, type PolicyEvent, type PolicyStore, type PolicyTransaction, type PolicyVersion, type Proposal, type Term } from '../src/index.ts';

export type PolicyStoreFactory = () => Promise<{ store: PolicyStore; cleanup?: () => Promise<void> }>;

const at = '2026-11-15T10:00:00.000Z';
export function issued(n = 1, o: { animalId?: string; validFrom?: string; validTo?: string; holder?: string } = {}) {
  const id = `pol_t${n}`;
  const tx = `ptx_t${n}`;
  const validFrom = o.validFrom ?? '2026-12-01';
  const validTo = o.validTo ?? '2027-12-01';
  const policy: Policy = { id, market: 'SE', animalId: o.animalId ?? 'ani_rex', inceptionDate: validFrom, createdBy: 'seller', createdAt: at };
  const term: Term = {
    policyId: id,
    termNo: 1,
    startDate: validFrom,
    endDate: validTo,
    productVersion: 'SE-TEST@1',
    currency: 'SEK',
    vetCare: { code: 'vet_care', annualLimit: 6_000_000, deductible: { fixed: 200_000, fixedPer: 'period', periodDays: 125, variableBp: 2500 }, waitingPeriodDays: 30 },
    deductibleOption: 'standard',
    premium: 480_000,
    riders: [],
    transactionId: tx,
  };
  const version: PolicyVersion = {
    id: `pv_t${n}`,
    policyId: id,
    validFrom,
    validTo,
    sysFrom: at,
    policyholderPartyId: o.holder ?? 'pty_anna',
    status: 'active',
    termNo: 1,
    transactionId: tx,
  };
  const transaction: PolicyTransaction = { id: tx, policyId: id, type: 'issue', steps: [{ step: 'draft', at }, { step: 'issued', at }], requestedBy: 'seller', requestedAt: at };
  return { policy, term, version, transaction };
}

/** An application for the store tests: referred, with a deadline, unless `o` says otherwise. */
function app(id: string, o: Partial<Application> = {}): Application {
  const a: Application = {
    id,
    market: 'SE',
    animalId: 'ani_rex',
    policyholderPartyId: 'pty_anna',
    productVersion: 'SE-TEST@1',
    startDate: '2026-12-01',
    vetCare: { deductible: 'standard' },
    acceptance: { channel: 'web', reference: 's1', acceptedAt: '2026-11-15T09:58:00.000Z', receivedAt: at },
    premium: { amount: 480_000, currency: 'SEK' },
    status: 'referred',
    underwriting: {
      input: { market: 'SE', species: 'dog', birthDate: '2024-03-01', startDate: '2026-12-01', answers: [{ question: 'ongoing-symptoms', value: true }] },
      result: {
        outcome: 'refer',
        riders: [],
        reasons: ['ongoing-symptoms'],
        checks: [{ code: 'answer', result: 'refer', basis: 'ongoing-symptoms', reason: 'ongoing-symptoms' }],
        facts: { ageDays: 1005, ageYears: 2 },
        rules: { series: 'SE-UW', version: 1, checksum: 'u' },
        inputHash: 'h',
      },
      engineVersion: 'test',
    },
    receivedBy: 'seller',
    receivedAt: at,
    ...o,
  };
  if (a.status === 'referred') a.deadline ??= '2026-12-15';
  else delete a.deadline;
  return a;
}

export function ofr(id: string, o: Partial<Offer> = {}): Offer {
  return {
    id,
    market: 'SE',
    productVersion: 'SE-HUND@1',
    startDate: '2026-12-01',
    endDate: '2027-12-01',
    vetCare: { code: 'vet_care', annualLimit: 6_000_000, deductible: { fixed: 200_000, fixedPer: 'period', periodDays: 125, variableBp: 2500 }, waitingPeriodDays: 30 },
    deductibleOption: 'standard',
    paymentInterval: 'year',
    animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2019-03-14', name: 'Bella' },
    price: {
      currency: 'SEK',
      basePremium: 300_000,
      annualPremium: 256_500,
      termPremium: 256_500,
      breakdown: [{ code: 'base', value: 300_000, amount: 300_000 }],
      facts: { ageYears: 2, breedGroup: 'B', zone: 'city', termDays: 365, yearDays: 365, discountBp: 0 },
      tariff: { series: 'SE-HUND-TARIFF', version: 1, checksum: 'c' },
      inputHash: 'h',
    },
    premium: { amount: 256_500, currency: 'SEK' },
    hasUnderwriting: true,
    recipient: { name: 'Eva Ek', email: 'Eva@Example.test', language: 'sv' },
    requestedVia: 'phone',
    validUntil: '2026-12-15',
    status: 'open',
    createdBy: 'cs',
    createdAt: at,
    ...o,
  };
}

export function policyStoreSuite(name: string, factory: PolicyStoreFactory): void {
  describe(`PolicyStore: ${name}`, () => {
    const it = (title: string, fn: (store: PolicyStore) => Promise<void>) =>
      test(title, async () => {
        const h = await factory();
        try {
          await fn(h.store);
        } finally {
          await h.cleanup?.();
        }
      });

    it('the policies taken out are listed newest first, by market and by UTC day', async (store) => {
      const made = [
        { n: 1, market: 'SE', createdAt: '2026-11-30T23:30:00.000Z' },
        { n: 2, market: 'NO', createdAt: '2026-12-02T08:00:00.000Z' },
        { n: 3, market: 'SE', createdAt: '2026-12-02T08:00:00.000Z' },
      ];
      for (const m of made) {
        const t = issued(m.n, { animalId: `ani_l${m.n}` });
        await store.issue({ ...t.policy, market: m.market, createdAt: m.createdAt }, t.term, t.version, t.transaction, []);
      }
      // The same time: the larger id first, so the order is the same every time.
      assert.deepEqual((await store.listIssued({})).map((p) => p.id), ['pol_t3', 'pol_t2', 'pol_t1']);
      assert.deepEqual(await store.listIssued({ markets: ['SE'], from: '2026-12-01' }), [{ id: 'pol_t3', market: 'SE', createdAt: '2026-12-02T08:00:00.000Z' }]);
      assert.deepEqual((await store.listIssued({ to: '2026-11-30' })).map((p) => p.id), ['pol_t1']);
      assert.deepEqual(await store.listIssued({ markets: ['DK'] }), []);
    });

    it('a policy is read back with its term, version and transaction', async (store) => {
      const t = issued();
      t.term.pricing = {
        result: {
          currency: 'SEK',
          basePremium: 480_000,
          annualPremium: 480_000,
          termPremium: 480_000,
          breakdown: [{ code: 'base', value: 480_000, amount: 480_000 }],
          facts: { ageYears: 2, breedGroup: 'A', zone: 'city', termDays: 365, yearDays: 365, discountBp: 0 },
          tariff: { series: 'SE-T', version: 1, checksum: 'c' },
          inputHash: 'h',
        },
        input: { market: 'SE', species: 'dog', birthDate: '2024-03-01', startDate: '2026-12-01', endDate: '2027-12-01', annualLimit: 6_000_000, deductibleOption: 'standard', zone: 'city', newPolicy: true },
      };
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      assert.deepEqual(await store.get('pol_t1'), { ...t.policy, terms: [t.term], versions: [t.version] });
      assert.deepEqual(await store.history('pol_t1'), [t.version]);
      assert.deepEqual(await store.transactions('pol_t1'), [t.transaction]);
      assert.deepEqual(await store.findByAnimal('ani_rex'), ['pol_t1']);
      assert.deepEqual(await store.findByPolicyholder('pty_anna'), ['pol_t1']);
      assert.deepEqual(await store.findByPolicyholder('pty_bo'), []);
      assert.equal(await store.get('pol_none'), null);
    });

    it('the version on a date, as known at a time', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      assert.equal((await store.versionAt('pol_t1', '2026-12-01'))?.id, 'pv_t1');
      assert.equal((await store.versionAt('pol_t1', '2027-11-30'))?.id, 'pv_t1');
      assert.equal(await store.versionAt('pol_t1', '2027-12-01'), null); // end exclusive
      assert.equal(await store.versionAt('pol_t1', '2026-11-30'), null);
      assert.equal((await store.versionAt('pol_t1', '2027-01-01', '2026-11-15T10:00:00.000Z'))?.id, 'pv_t1');
      assert.equal(await store.versionAt('pol_t1', '2027-01-01', '2026-11-15T09:59:59.000Z'), null); // not known yet
    });

    it('a change supersedes versions and adds new ones, all or nothing, with its events', async (store) => {
      const t = issued();
      const ev = (id: string, type: PolicyEvent['type']): PolicyEvent => ({ id, type, policyId: 'pol_t1', occurredAt: at, data: { n: 1 } });
      await store.issue(t.policy, t.term, t.version, t.transaction, [ev('pev_1', 'policy.issued')]);
      const later = '2027-03-01T10:00:00.000Z';
      const tx: PolicyTransaction = {
        id: 'ptx_c1',
        policyId: 'pol_t1',
        type: 'cancel',
        steps: [{ step: 'issued', at: later }],
        requestedBy: 'cs',
        requestedAt: later,
        supersedes: ['pv_t1'],
        cancellation: { reason: 'customer-immediate', receivedOn: '2027-03-01', effectiveDate: '2027-03-02', refund: { amount: 274_000, currency: 'SEK' } },
      };
      const cut: PolicyVersion = { ...t.version, id: 'pv_c1', validTo: '2027-03-02', sysFrom: later, transactionId: 'ptx_c1' };
      const gone: PolicyVersion = { ...t.version, id: 'pv_c2', validFrom: '2027-03-02', status: 'cancelled', sysFrom: later, transactionId: 'ptx_c1' };
      await store.apply('pol_t1', ['pv_t1'], [cut, gone], tx, [ev('pev_2', 'policy.cancelled')]);
      await assert.rejects(store.apply('pol_t1', ['pv_t1'], [], { ...tx, id: 'ptx_c2' }, []), PolicyConflictError);
      assert.deepEqual((await store.get('pol_t1'))!.versions, [cut, gone]);
      assert.deepEqual(await store.history('pol_t1'), [{ ...t.version, sysTo: later }, cut, gone]);
      assert.deepEqual((await store.transactions('pol_t1')).at(-1), tx);
      assert.equal((await store.versionAt('pol_t1', '2027-06-01'))?.status, 'cancelled');
      assert.equal((await store.versionAt('pol_t1', '2027-06-01', '2027-02-01T00:00:00.000Z'))?.status, 'active');
      // A cancelled policy does not stop a new one for the animal.
      const next = issued(5, { validFrom: '2027-04-01', validTo: '2028-04-01' });
      await store.issue(next.policy, next.term, next.version, next.transaction, []);

      const pending = await store.pendingEvents(10);
      assert.deepEqual(pending.map((e) => e.id), ['pev_1', 'pev_2']);
      assert.ok(pending[0]!.sequence! < pending[1]!.sequence!, 'the outbox position increases');
      await store.markPublished(['pev_1'], later);
      assert.deepEqual((await store.pendingEvents(10)).map((e) => e.id), ['pev_2']);
    });

    it('a renewal adds the next term and version, and the policy is no longer up for renewal', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      assert.deepEqual(await store.endingBetween('2027-11-01', '2027-12-31'), ['pol_t1']);
      assert.deepEqual(await store.endingBetween('2028-01-01', '2028-12-31'), []);
      const later = '2027-10-17T03:00:00.000Z';
      // With life cover (ADR 0043), read back as it was stored.
      const life = { sum: 2_000_000, coverFrom: '2026-12-01', coverTo: '2028-06-01', endsAtAgeYears: 10, waitingPeriodDays: 30, valueByAge: [{ fromYears: 0, bp: 10_000 }] };
      const term2: Term = { ...t.term, termNo: 2, startDate: '2027-12-01', endDate: '2028-12-01', productVersion: 'SE-TEST@2', transactionId: 'ptx_r1', life };
      const v2: PolicyVersion = { ...t.version, id: 'pv_r1', validFrom: '2027-12-01', validTo: '2028-12-01', sysFrom: later, termNo: 2, transactionId: 'ptx_r1' };
      const tx: PolicyTransaction = {
        id: 'ptx_r1',
        policyId: 'pol_t1',
        type: 'renew',
        steps: [{ step: 'issued', at: later }],
        requestedBy: 'renewal-job',
        requestedAt: later,
        supersedes: [],
        renewal: { termNo: 2, productVersion: 'SE-TEST@2', premium: { amount: 480_000, currency: 'SEK' } },
      };
      await store.apply('pol_t1', [], [v2], tx, [], { terms: [term2] });
      await assert.rejects(store.apply('pol_t1', [], [], { ...tx, id: 'ptx_r2' }, [], { terms: [term2] }), PolicyConflictError);
      const p = (await store.get('pol_t1'))!;
      assert.deepEqual(p.terms, [t.term, term2]);
      assert.deepEqual(p.versions, [t.version, v2]);
      assert.deepEqual((await store.transactions('pol_t1')).at(-1), tx);
      assert.deepEqual(await store.endingBetween('2027-11-01', '2027-12-31'), []);
      assert.deepEqual(await store.endingBetween('2028-11-01', '2028-12-31'), ['pol_t1']);
      assert.deepEqual(await store.startingBetween('2027-12-01', '2027-12-02'), ['pol_t1'], 'the renewed term starts then');
      assert.deepEqual(await store.startingBetween('2027-12-02', '2028-12-01'), []);
      assert.deepEqual(await store.startingBetween('2027-11-01', '2027-12-01'), [], 'to is exclusive');
    });

    it('proposals are stored once per source event, and decided once, with or without a change', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      const pr: Proposal = {
        id: 'ppr_1',
        policyId: 'pol_t1',
        market: 'SE',
        kind: 'transfer',
        sourceEventId: 'aev_1',
        details: { fromPartyId: 'pty_anna', toPartyId: 'pty_bo', from: '2027-06-01' },
        deadline: '2027-07-01',
        createdAt: at,
      };
      const created: PolicyEvent = { id: 'pev_p1', type: 'proposal.created', policyId: 'pol_t1', occurredAt: at, data: { proposalId: 'ppr_1', kind: 'transfer' } };
      const pendingBefore = (await store.pendingEvents(100)).length;
      assert.equal(await store.addProposal(pr, [created]), true);
      assert.equal(await store.addProposal({ ...pr, id: 'ppr_2' }, [{ ...created, id: 'pev_p2' }]), false);
      assert.deepEqual((await store.pendingEvents(100)).slice(pendingBefore).map((e) => e.id), ['pev_p1'], 'the event only with the stored proposal');
      assert.deepEqual(await store.getProposal('ppr_1'), pr);
      const death: Proposal = { id: 'ppr_3', policyId: 'pol_t1', market: 'SE', kind: 'cancel-death', sourceEventId: 'aev_3', details: { deceasedOn: '2027-03-01' }, createdAt: at };
      await store.addProposal(death, []);
      assert.deepEqual((await store.listProposals({ pending: true })).map((p) => p.id), ['ppr_1', 'ppr_3']);

      const rejected = { outcome: 'rejected' as const, reason: 'Wrong animal', decidedBy: 'cs', decidedAt: at };
      await store.decideProposal('ppr_3', rejected);
      await assert.rejects(store.decideProposal('ppr_3', rejected), PolicyConflictError);

      const later = '2027-06-10T10:00:00.000Z';
      const tx: PolicyTransaction = {
        id: 'ptx_x1',
        policyId: 'pol_t1',
        type: 'transfer',
        steps: [{ step: 'issued', at: later }],
        requestedBy: 'cs',
        requestedAt: later,
        supersedes: ['pv_t1'],
        transfer: { fromPartyId: 'pty_anna', toPartyId: 'pty_bo', from: '2027-06-01', acceptance: { channel: 'web', acceptedAt: later }, premium: { amount: 1, currency: 'SEK' } },
      };
      const before: PolicyVersion = { ...t.version, id: 'pv_x1', validTo: '2027-06-01', sysFrom: later, transactionId: 'ptx_x1' };
      const afterV: PolicyVersion = { ...t.version, id: 'pv_x2', validFrom: '2027-06-01', policyholderPartyId: 'pty_bo', sysFrom: later, transactionId: 'ptx_x1' };
      const accepted = { outcome: 'accepted' as const, acceptance: { channel: 'web', acceptedAt: later }, transactionId: 'ptx_x1', decidedBy: 'cs', decidedAt: later };
      await store.apply('pol_t1', ['pv_t1'], [before, afterV], tx, [], { decision: { proposalId: 'ppr_1', decision: accepted } });
      assert.deepEqual((await store.getProposal('ppr_1'))!.decision, accepted);
      assert.deepEqual((await store.listProposals({ policyId: 'pol_t1', pending: false })).map((p) => p.id), ['ppr_1', 'ppr_3']);
      assert.deepEqual((await store.transactions('pol_t1')).at(-1), tx);
      assert.deepEqual(await store.findByPolicyholder('pty_bo'), ['pol_t1']);
      assert.equal(await store.getProposal('ppr_none'), null);
    });

    it('a change of a term is stored with the term, and versions point at it', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      const later = '2027-06-01T10:00:00.000Z';
      const tx: PolicyTransaction = {
        id: 'ptx_ch1',
        policyId: 'pol_t1',
        type: 'change',
        steps: [{ step: 'issued', at: later }],
        requestedBy: 'cs',
        requestedAt: later,
        supersedes: ['pv_t1'],
        change: { termNo: 1, changeNo: 1, from: '2027-06-01', annualLimit: 3_000_000, deductibleOption: 'high', premium: { amount: 292_000, currency: 'SEK' }, premiumAdjustment: -36_600, reason: 'x' },
      };
      const change = { changeNo: 1, from: '2027-06-01', vetCare: { ...t.term.vetCare, annualLimit: 3_000_000 }, deductibleOption: 'high', premium: 292_000, transactionId: 'ptx_ch1' };
      const cut: PolicyVersion = { ...t.version, id: 'pv_ch1', validTo: '2027-06-01', sysFrom: later, transactionId: 'ptx_ch1' };
      const next: PolicyVersion = { ...t.version, id: 'pv_ch2', validFrom: '2027-06-01', changeNo: 1, sysFrom: later, transactionId: 'ptx_ch1' };
      await store.apply('pol_t1', ['pv_t1'], [cut, next], tx, [], { changes: [{ ...change, policyId: 'pol_t1', termNo: 1 }] });
      const p = (await store.get('pol_t1'))!;
      assert.deepEqual(p.terms, [{ ...t.term, changes: [change] }]);
      assert.deepEqual(p.versions, [cut, next]);
      assert.deepEqual((await store.transactions('pol_t1')).at(-1), tx);
      assert.equal((await store.versionAt('pol_t1', '2027-07-01'))?.changeNo, 1);
    });

    it('a change keeps the life cover it set, or that it removed it (ADR 0043)', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      const at = (n: number) => `2027-0${n}-01T10:00:00.000Z`;
      const life = { sum: 2_000_000, coverFrom: '2026-12-01', coverTo: '2027-12-01', endsAtAgeYears: 10, waitingPeriodDays: 30, valueByAge: [{ fromYears: 0, bp: 10_000 }], raises: [{ from: '2027-06-01', previousSum: 1_000_000 }] };
      const changes = [
        { changeNo: 1, from: '2027-06-01', vetCare: t.term.vetCare, deductibleOption: t.term.deductibleOption, premium: 300_000, transactionId: 'ptx_l1', life },
        { changeNo: 2, from: '2027-07-01', vetCare: t.term.vetCare, deductibleOption: t.term.deductibleOption, premium: 280_000, transactionId: 'ptx_l2', lifeRemoved: true },
      ];
      let supersede = ['pv_t1'];
      for (const [i, c] of changes.entries()) {
        const tx: PolicyTransaction = { id: c.transactionId, policyId: 'pol_t1', type: 'change', steps: [{ step: 'issued', at: at(6 + i) }], requestedBy: 'cs', requestedAt: at(6 + i), supersedes: supersede,
          change: { termNo: 1, changeNo: c.changeNo, from: c.from, annualLimit: t.term.vetCare.annualLimit, deductibleOption: t.term.deductibleOption, premium: { amount: c.premium, currency: 'SEK' }, premiumAdjustment: 0, lifeSum: c.life?.sum ?? 0, reason: 'x' } };
        const cur = (await store.get('pol_t1'))!.versions.at(-1)!;
        const cut: PolicyVersion = { ...cur, id: `pv_l${i}a`, validTo: c.from, sysFrom: at(6 + i), transactionId: c.transactionId };
        const next: PolicyVersion = { ...cur, id: `pv_l${i}b`, validFrom: c.from, changeNo: c.changeNo, sysFrom: at(6 + i), transactionId: c.transactionId };
        await store.apply('pol_t1', [cur.id], [cut, next], tx, [], { changes: [{ ...c, policyId: 'pol_t1', termNo: 1 }] });
        supersede = [next.id];
      }
      assert.deepEqual((await store.get('pol_t1'))!.terms[0]!.changes, changes);
    });

    it('the term and a change keep their price fields (ADR 0045)', async (store) => {
      const t = issued();
      await store.issue(t.policy, { ...t.term, fields: { 'breeder-referral': true, service: 'police' } }, t.version, t.transaction, []);
      const change = { changeNo: 1, from: '2027-06-01', vetCare: t.term.vetCare, deductibleOption: t.term.deductibleOption, premium: 300_000, transactionId: 'ptx_f1', fields: { service: 'guide' } };
      const tx: PolicyTransaction = { id: 'ptx_f1', policyId: 'pol_t1', type: 'change', steps: [{ step: 'issued', at }], requestedBy: 'cs', requestedAt: at, supersedes: ['pv_t1'],
        change: { termNo: 1, changeNo: 1, from: change.from, annualLimit: t.term.vetCare.annualLimit, deductibleOption: t.term.deductibleOption, premium: { amount: 300_000, currency: 'SEK' }, premiumAdjustment: 0, reason: 'x' } };
      const cur = (await store.get('pol_t1'))!.versions[0]!;
      const later = '2027-06-01T10:00:00.000Z';
      const cut: PolicyVersion = { ...cur, id: 'pv_f0', validTo: change.from, sysFrom: later, transactionId: 'ptx_f1' };
      const next: PolicyVersion = { ...cur, id: 'pv_f1', validFrom: change.from, changeNo: 1, sysFrom: later, transactionId: 'ptx_f1' };
      await store.apply('pol_t1', [cur.id], [cut, next], { ...tx, requestedAt: later }, [], { changes: [{ ...change, policyId: 'pol_t1', termNo: 1 }] });
      const term = (await store.get('pol_t1'))!.terms[0]!;
      assert.deepEqual(term.fields, { 'breeder-referral': true, service: 'police' });
      assert.deepEqual(term.changes![0]!.fields, { service: 'guide' });
    });

    it('groups keep their members over time, and a policy is in one group at a time', async (store) => {
      const t = issued();
      await store.issue(t.policy, t.term, t.version, t.transaction, []);
      const g = { id: 'pgr_1', market: 'SE', kind: 'household' as const, holderPartyId: 'pty_anna', createdBy: 'cs', createdAt: at, members: [] };
      const litter = { ...g, id: 'pgr_2', kind: 'litter' as const, litterId: 'lit_1' };
      await store.createGroup(g);
      await store.createGroup(litter);
      const m = { policyId: 'pol_t1', from: '2026-12-01', addedBy: 'cs', addedAt: at };
      await store.addMember('pgr_1', m);
      await assert.rejects(store.addMember('pgr_2', { ...m, from: '2027-01-01' }), PolicyConflictError);
      assert.deepEqual(await store.getGroup('pgr_1'), { ...g, members: [m] });
      assert.deepEqual(await store.getGroup('pgr_2'), litter);
      const end = { to: '2027-06-01', endedBy: 'cs', endedAt: at, reason: 'Sold' };
      await store.endMember('pgr_1', 'pol_t1', end);
      await assert.rejects(store.endMember('pgr_1', 'pol_t1', end), PolicyConflictError);
      assert.deepEqual((await store.getGroup('pgr_1'))!.members, [{ ...m, to: '2027-06-01', endedBy: 'cs', endedAt: at, endReason: 'Sold' }]);
      await store.addMember('pgr_2', { ...m, from: '2027-06-01' }); // free again
      assert.deepEqual((await store.findGroups({ policyId: 'pol_t1' })).map((x) => x.id), ['pgr_1', 'pgr_2']);
      assert.deepEqual((await store.findGroups({ holderPartyId: 'pty_anna' })).map((x) => x.id), ['pgr_1', 'pgr_2']);
      assert.deepEqual(await store.findGroups({ holderPartyId: 'pty_bo' }), []);
      assert.equal(await store.getGroup('pgr_none'), null);
    });

    it('an animal is never insured twice for the same day', async (store) => {
      const a = issued(1);
      await store.issue(a.policy, a.term, a.version, a.transaction, []);
      const b = issued(2, { validFrom: '2027-06-01', validTo: '2028-06-01' });
      await assert.rejects(store.issue(b.policy, b.term, b.version, b.transaction, []), PolicyConflictError);
      assert.equal(await store.get('pol_t2'), null);
      const c = issued(3, { validFrom: '2027-12-01', validTo: '2028-12-01' }); // starts the day the first ends
      await store.issue(c.policy, c.term, c.version, c.transaction, []);
      const d = issued(4, { animalId: 'ani_bella' });
      await store.issue(d.policy, d.term, d.version, d.transaction, []);
      assert.deepEqual(await store.findByAnimal('ani_rex'), ['pol_t1', 'pol_t3']);
    });

    it('an application is stored alone, or with the policy it issued, and found by its filters (ADR 0031)', async (store) => {
      const referred = app('app_1');
      await store.addApplication(referred, [{ id: 'pev_a1', type: 'application.referred', applicationId: 'app_1', occurredAt: at, data: {} }]);
      assert.deepEqual(await store.getApplication('app_1'), referred);
      await assert.rejects(store.addApplication(referred, []), PolicyConflictError);

      const t = issued();
      t.transaction.issue = { acceptance: referred.acceptance, applicationId: 'app_2', paymentInterval: 'month' };
      const accepted = app('app_2', { status: 'accepted', policyId: 'pol_t1', animalId: 'ani_bella', groupId: 'pgr_1', campaignCode: 'PUPPY', paymentInterval: 'month' });
      const { vetCare: _v, ...noChoices } = app('app_3', { status: 'declined', policyholderPartyId: 'pty_bo', receivedAt: '2026-11-15T11:00:00.000Z' });
      await store.issue(t.policy, t.term, t.version, t.transaction, [{ id: 'pev_a2', type: 'policy.issued', policyId: 'pol_t1', occurredAt: at, data: { applicationId: 'app_2' } }], { application: accepted });
      await store.addApplication(noChoices, []);
      assert.deepEqual(await store.getApplication('app_2'), accepted);
      assert.deepEqual(await store.getApplication('app_3'), noChoices);
      assert.deepEqual((await store.transactions('pol_t1'))[0]!.issue, t.transaction.issue);
      assert.equal(await store.getApplication('app_none'), null);

      const ids = async (f: Parameters<PolicyStore['listApplications']>[0]) => (await store.listApplications(f)).map((a) => a.id);
      assert.deepEqual(await ids({}), ['app_1', 'app_2', 'app_3']);
      assert.deepEqual(await ids({ status: 'referred' }), ['app_1']);
      assert.deepEqual(await ids({ animalId: 'ani_bella' }), ['app_2']);
      assert.deepEqual(await ids({ policyholderPartyId: 'pty_bo' }), ['app_3']);
      assert.deepEqual(await ids({ market: 'DE' }), []);
      assert.deepEqual(
        (await store.pendingEvents(10)).map((e) => [e.id, e.policyId, e.applicationId]),
        [
          ['pev_a1', undefined, 'app_1'],
          ['pev_a2', 'pol_t1', undefined],
        ],
      );
    });

    it('a referred application gets one decision, which sets its status, and an acceptance issues the policy with it', async (store) => {
      await store.addApplication(app('app_1'), []);
      await store.addApplication(app('app_2', { animalId: 'ani_bella' }), []);
      await store.addApplication(app('app_3', { status: 'declined' }), []);
      const declined = { outcome: 'declined' as const, reason: 'ongoing-symptoms', note: 'The vet found an ongoing infection', decidedBy: 'uw', decidedAt: at };
      await store.decideApplication('app_1', declined, [{ id: 'pev_d1', type: 'application.declined', applicationId: 'app_1', occurredAt: at, data: {} }]);
      assert.deepEqual(await store.getApplication('app_1'), { ...app('app_1'), status: 'declined', decision: declined });
      await assert.rejects(store.decideApplication('app_1', { ...declined, outcome: 'withdrawn' }, []), PolicyConflictError);
      await assert.rejects(store.decideApplication('app_3', { outcome: 'withdrawn', decidedBy: 'web', decidedAt: at }, []), PolicyConflictError);

      const t = issued(1, { animalId: 'ani_bella' });
      const rider = { id: 'rdr_1', description: 'Ear', diagnosisCodes: ['ORA-OTIT'], validFrom: '2026-12-01', source: 'manual' as const, applicationId: 'app_2' };
      t.term.riders = [rider];
      const accepted = { outcome: 'accepted' as const, riders: [rider], note: 'Examined, healthy apart from the ear', policyId: 'pol_t1', decidedBy: 'uw', decidedAt: at };
      await store.issue(t.policy, t.term, t.version, t.transaction, [], { decision: { applicationId: 'app_2', decision: accepted } });
      const a2 = await store.getApplication('app_2');
      assert.deepEqual([a2?.status, a2?.policyId, a2?.decision], ['accepted', 'pol_t1', accepted]);
      assert.deepEqual((await store.get('pol_t1'))?.terms[0]?.riders, [rider]);
      // A second acceptance stores nothing: no second policy.
      const u = issued(2, { animalId: 'ani_other' });
      await assert.rejects(
        store.issue(u.policy, u.term, u.version, u.transaction, [], { decision: { applicationId: 'app_2', decision: { ...accepted, policyId: 'pol_t2' } } }),
        PolicyConflictError,
      );
      assert.equal(await store.get('pol_t2'), null);
      assert.deepEqual((await store.listApplications({ status: 'referred' })).map((x) => x.id), []);
      assert.deepEqual((await store.listApplications({ status: 'declined' })).map((x) => x.id), ['app_1', 'app_3']);
    });

    it('an offer is read back as stored, found by email in any case or by party, and ended once (ADR 0047)', async (store) => {
      const eva = ofr('ofr_1');
      const anna = ofr('ofr_2', { recipient: { partyId: 'pty_anna' }, campaignCode: 'SPRING', paymentInterval: 'month', hasUnderwriting: false, createdAt: '2026-11-16T23:30:00.000Z' });
      await store.addOffer(eva, [{ id: 'pev_o1', type: 'offer.created', offerId: 'ofr_1', occurredAt: at, data: { market: 'SE' } }]);
      await store.addOffer(anna, []);
      await assert.rejects(store.addOffer(eva, []), PolicyConflictError);
      assert.deepEqual(await store.getOffer('ofr_1'), eva);
      assert.deepEqual(await store.getOffer('ofr_2'), anna);
      assert.equal(await store.getOffer('ofr_none'), null);
      assert.deepEqual((await store.pendingEvents(10)).map((e) => [e.id, e.offerId, e.policyId, e.applicationId]), [['pev_o1', 'ofr_1', undefined, undefined]]);
      assert.deepEqual((await store.listOffers({ email: 'eva@example.TEST' })).map((x) => x.id), ['ofr_1']);
      assert.deepEqual((await store.listOffers({ partyId: 'pty_anna' })).map((x) => x.id), ['ofr_2']);
      // 23:30 UTC on 16 November is the 17th in Stockholm.
      assert.deepEqual((await store.listOffers({ from: '2026-11-17' })).map((x) => x.id), ['ofr_2']);
      assert.deepEqual((await store.listOffers({ from: '2026-11-18' })).map((x) => x.id), []);

      const end = { outcome: 'withdrawn' as const, reason: 'Asked by mistake', endedBy: 'cs', endedAt: at };
      await store.endOffer('ofr_1', end, [{ id: 'pev_o2', type: 'offer.withdrawn', offerId: 'ofr_1', occurredAt: at, data: {} }]);
      assert.deepEqual(await store.getOffer('ofr_1'), { ...eva, status: 'withdrawn', end });
      await assert.rejects(store.endOffer('ofr_1', { outcome: 'expired', endedBy: 'job', endedAt: at }, []), PolicyConflictError);
      await assert.rejects(store.endOffer('ofr_none', end, []), PolicyConflictError);
      assert.deepEqual((await store.listOffers({ status: 'open' })).map((x) => x.id), ['ofr_2']);
      assert.deepEqual((await store.listOffers({ status: 'withdrawn' })).map((x) => x.id), ['ofr_1']);
    });

    it('an offer is tied to a customer once, and accepted with the policy or application in one transaction, once (ADR 0047, O4)', async (store) => {
      await store.addOffer(ofr('ofr_1'), []);
      await store.addOffer(ofr('ofr_2'), []);
      await store.addOffer(ofr('ofr_3', { recipient: { partyId: 'pty_anna' } }), []);
      const link = { partyId: 'pty_bo', reason: 'Identified by personal identity number', linkedBy: 'cs', linkedAt: at };
      await store.linkOffer('ofr_1', link, []);
      assert.deepEqual((await store.getOffer('ofr_1'))?.link, link);
      await assert.rejects(store.linkOffer('ofr_1', { ...link, partyId: 'pty_cy' }, []), PolicyConflictError);
      await assert.rejects(store.linkOffer('ofr_3', link, []), PolicyConflictError, 'a party is the recipient');
      assert.deepEqual((await store.listOffers({ partyId: 'pty_bo' })).map((x) => x.id), ['ofr_1']);

      // Accepted with a policy: the policy names the offer, and the offer what it became.
      const t = issued(1);
      t.policy.offerId = 'ofr_1';
      const end = { outcome: 'accepted' as const, partyId: 'pty_bo', acceptedAs: { policyId: t.policy.id }, endedBy: 'cs', endedAt: at };
      await store.issue(t.policy, t.term, t.version, t.transaction, [{ id: 'pev_a1', type: 'offer.accepted', offerId: 'ofr_1', occurredAt: at, data: {} }], { offerEnd: { offerId: 'ofr_1', end } });
      assert.equal((await store.get(t.policy.id))?.offerId, 'ofr_1');
      const o1 = (await store.getOffer('ofr_1'))!;
      assert.deepEqual([o1.status, o1.end, o1.link?.partyId], ['accepted', end, 'pty_bo']);
      // Twice: nothing is stored.
      const u = issued(2, { animalId: 'ani_other' });
      await assert.rejects(store.issue(u.policy, u.term, u.version, u.transaction, [], { offerEnd: { offerId: 'ofr_1', end } }), PolicyConflictError);
      assert.equal(await store.get(u.policy.id), null);

      // Accepted with an application; the customer is found by the party who accepted.
      const a = app('app_9', { status: 'referred', offer: { offerId: 'ofr_2', priceHeld: false, differences: ['zone'] } });
      const byApp = { outcome: 'accepted' as const, partyId: 'pty_cy', acceptedAs: { applicationId: 'app_9' }, endedBy: 'cs', endedAt: at };
      await store.addApplication(a, [], { offerId: 'ofr_2', end: byApp });
      assert.deepEqual((await store.getApplication('app_9'))?.offer, { offerId: 'ofr_2', priceHeld: false, differences: ['zone'] });
      assert.deepEqual((await store.getOffer('ofr_2'))?.end, byApp);
      assert.deepEqual((await store.listOffers({ partyId: 'pty_cy' })).map((x) => x.id), ['ofr_2']);
      await assert.rejects(store.addApplication(app('app_10'), [], { offerId: 'ofr_2', end: byApp }), PolicyConflictError);
      assert.equal(await store.getApplication('app_10'), null);
      await assert.rejects(store.linkOffer('ofr_2', link, []), PolicyConflictError, 'not open');
    });

    it("an ended offer's personal data is erased once; what was offered stays (ADR 0047, O5)", async (store) => {
      const eva = ofr('ofr_1');
      await store.addOffer(eva, []);
      await store.addOffer(ofr('ofr_2', { recipient: { partyId: 'pty_anna' } }), []);
      await store.addOffer(ofr('ofr_3'), []);
      const erasure = { basis: 'erasure-request' as const, reason: 'Asked by email', erasedBy: 'dpo', erasedAt: at };
      await assert.rejects(store.eraseOffer('ofr_1', erasure, []), PolicyConflictError, 'open');
      await assert.rejects(store.eraseOffer('ofr_none', erasure, []), PolicyConflictError);
      const end = { outcome: 'expired' as const, endedBy: 'job', endedAt: at };
      await store.endOffer('ofr_1', end, []);
      await store.endOffer('ofr_2', end, []);
      await store.eraseOffer('ofr_1', erasure, [{ id: 'pev_e1', type: 'offer.erased', offerId: 'ofr_1', occurredAt: at, data: { basis: 'erasure-request' } }]);
      const { name: _name, ...animal } = eva.animal;
      assert.deepEqual(await store.getOffer('ofr_1'), { ...eva, recipient: { language: 'sv', erased: true }, animal, status: 'expired', end, erasure });
      await assert.rejects(store.eraseOffer('ofr_1', { ...erasure, basis: 'retention' }, []), PolicyConflictError, 'erased already');
      // A customer's offer keeps the party: the name is in the party.
      await store.eraseOffer('ofr_2', { ...erasure, basis: 'retention' }, []);
      assert.deepEqual((await store.getOffer('ofr_2'))?.recipient, { partyId: 'pty_anna' });
      assert.deepEqual((await store.listOffers({ email: 'eva@example.test' })).map((x) => x.id), ['ofr_3']);
      assert.deepEqual((await store.listOffers({ erased: true })).map((x) => x.id), ['ofr_1', 'ofr_2']);
      assert.deepEqual((await store.listOffers({ erased: false })).map((x) => x.id), ['ofr_3']);
      assert.deepEqual((await store.pendingEvents(10)).map((e) => [e.id, e.type, e.offerId]), [['pev_e1', 'offer.erased', 'ofr_1']]);
    });
  });
}
