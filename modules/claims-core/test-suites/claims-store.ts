/**
 * Shared test suite for ClaimsStore (layer 4, ADR 0012).
 *
 * Every implementation (memory, Postgres …) runs the same suite with its own factory:
 *
 *   claimsStoreSuite('InMemoryClaimsStore', async () => ({ store: new InMemoryClaimsStore() }));
 *
 * The suite is the `ClaimsStore` port expressed as tests. What it states holds
 * for every implementation, and a new implementation is done when it passes.
 * Timestamps are given in canonical form (`Date#toISOString`) and must come back unchanged.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { StoreConflictError, type ClaimsEvent, type ClaimsOutbox, type ClaimsStore, type DecisionCommit } from '../src/ports.ts';
import type { Assessment, Claim, ClaimClosure, ClaimDecision, ClaimsRules, CurrencyCode, DecisionEvidence, DeductiblePeriod, LedgerJournal, PolicySnapshot, ReviewRequest, DecisionProposal, InformationRequest, ClaimCorrection, ClaimData, ClaimAttachment } from '../src/types.ts';
import { accounts, type LimitKey } from '../src/ledger.ts';

/** A store that also exposes its outbox, as every implementation must. */
export type StoreWithOutbox = ClaimsStore & ClaimsOutbox;

export interface StoreHarness {
  store: StoreWithOutbox;
  /** Runs after each test, e.g. to close a connection. */
  cleanup?: () => Promise<void>;
}

/** Creates a new, empty store for each test. */
export type StoreFactory = () => Promise<StoreHarness>;

// ---------------------------------------------------------------------------
// Made-up test data
// ---------------------------------------------------------------------------

const YEAR = '2026-04-01';

function claim(id: string, overrides: Partial<Claim> = {}): Claim {
  return {
    id,
    claimNo: `S-${id}`,
    policyId: 'pol_suite',
    animalId: 'ani_suite',
    market: 'SE',
    currency: 'SEK',
    channel: 'customer',
    treatmentFrom: '2026-10-01',
    treatmentTo: '2026-10-02',
    diagnosisCode: 'ORA-OTIT',
    lines: [
      { id: 'l1', description: 'Examination', category: 'examination', amount: 65_000, vat: 13_000 },
      { id: 'l2', description: 'Medication', category: 'medication', amount: 35_000, diagnosisCode: 'ORA-OTIT' },
    ],
    receivedAt: '2026-10-02T09:15:00.000Z',
    ...overrides,
  };
}

function assessment(claimId: string): Assessment {
  return {
    claimId,
    market: 'SE',
    currency: 'SEK',
    policyVersionId: 'pv_suite',
    productVersion: 'SE-HUND-SUITE@1',
    rulesVersion: 'SE-HUND-SUITE.1',
    rules: [{ code: 'POLICY_ACTIVE', status: 'pass', reason: 'policy.active', params: { policyId: 'pol_suite' } }],
    calculation: null,
    proposedOutcome: 'approved',
    mode: 'auto',
    diagnosisGroup: 'ora',
    inputHash: `hash-${claimId}`,
  };
}

function decision(claimId: string, seq: number, payout: number, overrides: Partial<ClaimDecision> = {}): ClaimDecision {
  return {
    id: `dec_${claimId}_${seq}`,
    claimId,
    seq,
    outcome: 'approved',
    payout,
    assessment: assessment(claimId),
    decidedBy: 'auto',
    decidedAt: `2026-10-0${2 + seq}T10:00:00.000Z`,
    deviatesFromProposal: false,
    automated: (overrides.decidedBy ?? 'auto') === 'auto',
    ...overrides,
  };
}

const RULES: ClaimsRules = {
  rulesVersion: 'SE-HUND-SUITE.1',
  market: 'SE',
  vatReimbursable: true,
  nonReimbursableCategories: ['food'],
  diagnosisGroups: { 'ORA-OTIT': 'ora' },
  autoSettleMax: 1_000_000,
};

const POLICY: PolicySnapshot = {
  policyId: 'pol_suite',
  policyVersionId: 'pv_suite',
  market: 'SE',
  currency: 'SEK',
  animalId: 'ani_suite',
  animalBirthDate: '2019-03-14',
  productVersion: 'SE-HUND-SUITE@1',
  status: 'active',
  validFrom: YEAR,
  inceptionDate: '2024-04-01',
  policyYearStart: YEAR,
  policyYearEnd: '2027-04-01',
  vetCare: {
    code: 'vet_care',
    annualLimit: 6_000_000,
    deductible: { fixed: 200_000, fixedPer: 'period', periodDays: 125, variableBp: 2500, variableBpByAge: [{ fromAgeYears: 8, bp: 3500 }] },
    waitingPeriodDays: 30,
  },
  riders: [{ id: 'rid_1', description: 'Lameness, right hind leg', diagnosisCodes: ['ORT-HALTA-HB-H'], validFrom: '2025-09-12' }],
};

/** Evidence as the service stores it: the full input, model and engine version. */
function evidenceFor(d: ClaimDecision, overrides: Partial<DecisionEvidence> = {}): DecisionEvidence {
  return {
    decisionId: d.id,
    input: {
      claim: claim(d.claimId),
      policy: POLICY,
      rules: RULES,
      openDeductiblePeriod: period(`dp_open_${d.id}`, 'clm_earlier', '2026-09-01', '2027-01-04'),
      consumedBefore: 123_456,
    },
    calculationModel: 'vet-care.v1',
    engineVersion: '0.1.0+suite',
    ...overrides,
  };
}

function limit(animalId = 'ani_suite', policyYearStart = YEAR, currency: CurrencyCode = 'SEK'): LimitKey {
  return { animalId, coverage: 'vet_care', policyYearStart, currency };
}

/** Journal consuming `amount` of the limit, as the service books it. */
function consumption(d: ClaimDecision, amount: number, key: LimitKey = limit()): LedgerJournal {
  const cur = key.currency;
  return {
    id: `jrn_${d.id}`,
    sourceType: 'claim_decision',
    sourceId: d.id,
    claimId: d.claimId,
    currency: cur,
    bookedAt: d.decidedAt,
    lines: [
      { account: accounts.limitConsumed(key), amount },
      { account: accounts.limitAvailable(key), amount: -amount },
      { account: accounts.claimExpense(cur, d.claimId), amount },
      { account: accounts.claimPayable(cur, d.claimId), amount: -amount },
    ],
  };
}

function period(id: string, openedByClaimId: string, validFrom: string, validTo: string, overrides: Partial<DeductiblePeriod> = {}): DeductiblePeriod {
  return { id, animalId: 'ani_suite', diagnosisGroup: 'ora', validFrom, validTo, openedByClaimId, ...overrides };
}

function registered(c: Claim): ClaimsEvent[] {
  return [{ type: 'claim.registered', occurredAt: c.receivedAt, claim: c }];
}

function reviewRequest(d: ClaimDecision, overrides: Partial<ReviewRequest> = {}): ReviewRequest {
  return {
    id: `rvw_${d.id}`,
    claimId: d.claimId,
    decisionId: d.id,
    decisionSeq: d.seq,
    requestedBy: 'customer-portal',
    statement: 'The vet says this is a new illness.',
    requestedAt: '2026-10-05T08:00:00.000Z',
    ...overrides,
  };
}

function proposal(claimId: string, overrides: Partial<DecisionProposal> = {}): DecisionProposal {
  return {
    id: `prp_${claimId}`,
    claimId,
    action: 'accept',
    outcome: 'partial',
    payout: 1_216_500,
    currency: 'SEK',
    inputHash: `hash-${claimId}`,
    proposedBy: 'handlaggare@example.test',
    proposedAt: '2026-10-03T08:00:00.000Z',
    deviatesFromProposal: false,
    proposerLimit: 1_000_000,
    status: 'open',
    ...overrides,
  };
}

function proposed(p: DecisionProposal): ClaimsEvent[] {
  return [{ type: 'claim.decision_proposed', occurredAt: p.proposedAt, proposal: p }];
}

function reviewRequested(request: ReviewRequest): ClaimsEvent[] {
  return [{ type: 'claim.review_requested', occurredAt: request.requestedAt, request }];
}

/** The reserve journal the service books when a claim goes to a handler. A negative amount releases it. */
function reserve(claimId: string, amount: number): LedgerJournal {
  return {
    id: `jrn_reserve_${claimId}`,
    sourceType: 'claim_reserve',
    sourceId: claimId,
    claimId,
    currency: 'SEK',
    bookedAt: '2026-10-02T09:15:00.000Z',
    lines: [
      { account: accounts.reserveExpense('SEK', claimId), amount },
      { account: accounts.claimReserve('SEK', claimId), amount: -amount },
    ],
  };
}

function decided(d: ClaimDecision): ClaimsEvent[] {
  return [{ type: 'claim.decided', occurredAt: d.decidedAt, decision: d }];
}

/** Stores a claim the way the service does: with its registered event. */
const save = (store: ClaimsStore, c: Claim): Promise<void> => store.saveClaim(c, registered(c));

function commit(d: ClaimDecision, journals: LedgerJournal[] = [], deductiblePeriod: DeductiblePeriod | null = null): DecisionCommit {
  return { decision: d, journals, deductiblePeriod, evidence: evidenceFor(d), events: decided(d) };
}

const pendingTypes = async (store: ClaimsOutbox) => (await store.pendingEvents(100)).map((e) => e.event.type);

const isConflict = (reason: StoreConflictError['reason']) => (e: unknown) =>
  e instanceof StoreConflictError && e.reason === reason;

// ---------------------------------------------------------------------------
// The suite
// ---------------------------------------------------------------------------

export function claimsStoreSuite(name: string, factory: StoreFactory): void {
  describe(`ClaimsStore: ${name}`, () => {
    /** Runs a test against a new, empty store. */
    const it = (title: string, fn: (store: StoreWithOutbox) => Promise<void>) =>
      test(title, async () => {
        const h = await factory();
        try {
          await fn(h.store);
        } finally {
          await h.cleanup?.();
        }
      });

    // Claims -----------------------------------------------------------------

    it('a stored claim is read back unchanged', async (store) => {
      const c = claim('clm_a');
      await save(store, c);
      assert.deepEqual(await store.getClaim('clm_a'), c);
    });

    it('a life claim is read back with its kind and facts, and without lines (ADR 0043)', async (store) => {
      const c: Claim = { ...claim('clm_life'), kind: 'life', life: { cause: 'accident', euthanized: true, vetStatement: true }, lines: [], treatmentTo: claim('clm_life').treatmentFrom };
      await save(store, c);
      assert.deepEqual(await store.getClaim('clm_life'), c);
    });

    it('the submitting clinic is read back, and a claim without one has none', async (store) => {
      const fromClinic = claim('clm_a', { channel: 'clinic_direct', clinicId: 'clinic_001' });
      await save(store, fromClinic);
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      assert.deepEqual(await store.getClaim('clm_a'), fromClinic);
      assert.equal(Object.hasOwn((await store.getClaim('clm_b'))!, 'clinicId'), false);
    });

    it('the claim number series counts per year, and a number in use is known (ADR 0036)', async (store) => {
      assert.deepEqual([await store.nextClaimNumber(2026), await store.nextClaimNumber(2026), await store.nextClaimNumber(2027)], [1, 2, 1]);
      assert.equal(await store.claimNoTaken('S-2026-000001'), false);
      await save(store, claim('clm_a', { claimNo: 'S-2026-000001' }));
      assert.equal(await store.claimNoTaken('S-2026-000001'), true);
    });

    it('two callers at once never get the same number', async (store) => {
      const numbers = await Promise.all(Array.from({ length: 10 }, () => store.nextClaimNumber(2026)));
      assert.deepEqual([...numbers].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    });

    it('a claim can be stored with its reserve journal; balances are read per account', async (store) => {
      const c = claim('clm_a');
      await store.saveClaim(c, registered(c), [reserve('clm_a', 500_000)]);
      assert.equal(await store.getBalance(accounts.claimReserve('SEK', 'clm_a')), -500_000);
      assert.equal(await store.getBalance(accounts.reserveExpense('SEK', 'clm_a')), 500_000);
      assert.equal(await store.getBalance('claim_reserve:SEK:clm_none'), 0);
    });

    it('a claim with an unbalanced reserve is not stored at all', async (store) => {
      const c = claim('clm_a');
      const bad = reserve('clm_a', 500_000);
      bad.lines[1]!.amount = -400_000;
      await assert.rejects(store.saveClaim(c, registered(c), [bad]));
      assert.equal(await store.getClaim('clm_a'), null);
      assert.equal(await store.getBalance(accounts.reserveExpense('SEK', 'clm_a')), 0);
      assert.deepEqual(await pendingTypes(store), []);
    });

    it('a decision can release the reserve in the same commit', async (store) => {
      const c = claim('clm_a');
      await store.saveClaim(c, registered(c), [reserve('clm_a', 500_000)]);
      const d = decision('clm_a', 1, 500_000, { decidedBy: 'handlaggare@example.test' });
      const release: LedgerJournal = {
        ...reserve('clm_a', -500_000),
        id: `jrn_release_${d.id}`,
        sourceId: d.id,
        bookedAt: d.decidedAt,
      };
      await store.commitDecision(commit(d, [consumption(d, 500_000), release]));
      assert.equal(await store.getBalance(accounts.claimReserve('SEK', 'clm_a')), 0);
    });

    it('an unknown claim gives null', async (store) => {
      assert.equal(await store.getClaim('clm_finns_inte'), null);
    });

    it('a claim with the same id cannot be stored twice', async (store) => {
      await save(store, claim('clm_a'));
      await assert.rejects(save(store, claim('clm_a', { diagnosisCode: 'GI-ENTERIT' })), isConflict('claim_exists'));
      assert.equal((await store.getClaim('clm_a'))?.diagnosisCode, 'ORA-OTIT');
    });

    it('changes to a read object do not affect the store', async (store) => {
      await save(store, claim('clm_a'));
      const read = (await store.getClaim('clm_a'))!;
      read.lines[0]!.amount = 1;
      assert.equal((await store.getClaim('clm_a'))?.lines[0]?.amount, 65_000);
    });

    // Decisions ---------------------------------------------------------------

    it('a claim without decisions has an empty list', async (store) => {
      await save(store, claim('clm_a'));
      assert.deepEqual(await store.getDecisions('clm_a'), []);
    });

    it('decisions are read back unchanged and in order', async (store) => {
      await save(store, claim('clm_a'));
      const first = decision('clm_a', 1, 50_000);
      const second = decision('clm_a', 2, 30_000, { decidedBy: 'handlaggare@example.test', reason: 'Reassessment' });
      await store.commitDecision(commit(first, [consumption(first, 50_000)]));
      await store.commitDecision(commit(second, [consumption(second, -20_000)]));
      assert.deepEqual(await store.getDecisions('clm_a'), [first, second]);
    });

    it('the same sequence number cannot be decided twice', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      const again = decision('clm_a', 1, 70_000, { id: 'dec_annat' });
      await assert.rejects(store.commitDecision(commit(again, [consumption(again, 70_000)])), isConflict('decision_exists'));
      assert.deepEqual(await store.getDecisions('clm_a'), [d]);
      assert.equal(await store.getConsumed(limit()), 50_000);
    });

    it('a deviating decision keeps its reason code and reason', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 0, {
        outcome: 'rejected',
        decidedBy: 'handlaggare@example.test',
        deviatesFromProposal: true,
        reasonCode: 'pre_existing_condition',
        reason: 'Symptoms noted before the policy started',
      });
      await store.commitDecision(commit(d));
      assert.deepEqual(await store.getDecisions('clm_a'), [d]);
    });

    // Evidence (ADR 0018) -------------------------------------------------------

    it('the evidence is stored with the decision and read back unchanged', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      assert.deepEqual(await store.getEvidence(d.id), evidenceFor(d));
    });

    it('unknown decisions have no evidence', async (store) => {
      assert.equal(await store.getEvidence('dec_finns_inte'), null);
    });

    it('evidence for another decision is rejected and nothing is stored', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      const wrong = { ...commit(d, [consumption(d, 50_000)]), evidence: evidenceFor(decision('clm_a', 2, 0)) };
      await assert.rejects(store.commitDecision(wrong));
      assert.deepEqual(await store.getDecisions('clm_a'), []);
      assert.equal(await store.getEvidence(d.id), null);
      assert.equal(await store.getConsumed(limit()), 0);
    });

    it('a decision requires a stored claim', async (store) => {
      await assert.rejects(store.commitDecision(commit(decision('clm_saknas', 1, 0))));
    });

    // Ledger ------------------------------------------------------------------

    it('an unbalanced journal is rejected and nothing is stored', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      const bad = consumption(d, 50_000);
      bad.lines[1]!.amount = -49_999;
      await assert.rejects(store.commitDecision(commit(d, [bad], period('dp_a', 'clm_a', '2026-10-01', '2027-02-03'))));
      assert.deepEqual(await store.getDecisions('clm_a'), []);
      assert.equal(await store.getEvidence(d.id), null);
      assert.equal(await store.getConsumed(limit()), 0);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-11-01'), null);
    });

    it('the consumed limit is the sum of the claims\' journals for animal and policy year', async (store) => {
      for (const id of ['clm_a', 'clm_b', 'clm_annat_djur', 'clm_annat_ar']) await save(store, claim(id));
      const a1 = decision('clm_a', 1, 50_000);
      const a2 = decision('clm_a', 2, 30_000);
      const b = decision('clm_b', 1, 10_000);
      const other = decision('clm_annat_djur', 1, 99_000);
      const otherYear = decision('clm_annat_ar', 1, 88_000);
      await store.commitDecision(commit(a1, [consumption(a1, 50_000)]));
      await store.commitDecision(commit(a2, [consumption(a2, -20_000)])); // reassessment books the difference
      await store.commitDecision(commit(b, [consumption(b, 10_000)]));
      await store.commitDecision(commit(other, [consumption(other, 99_000, limit('ani_annat'))]));
      await store.commitDecision(commit(otherYear, [consumption(otherYear, 88_000, limit('ani_suite', '2025-04-01'))]));

      assert.equal(await store.getConsumed(limit()), 40_000);
      assert.equal(await store.getConsumed(limit(), 'clm_a'), 10_000);
      assert.equal(await store.getConsumed(limit('ani_suite', '2025-04-01')), 88_000);
      assert.equal(await store.getConsumed(limit('ani_okant')), 0);
    });

    it('an imported opening balance counts as consumed, once per limit, also when a claim is left out (ADR 0049)', async (store) => {
      await save(store, claim('clm_a'));
      const a1 = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(a1, [consumption(a1, 50_000)]));
      const opening = { id: 'lop_1', limit: limit(), policyId: 'pol_suite', amount: 700_000, source: 'limits L-1', importedBy: 'migrator', importedAt: '2026-12-20T10:00:00.000Z' };
      await store.addLimitOpening(opening);
      assert.equal(await store.getConsumed(limit()), 750_000);
      assert.equal(await store.getConsumed(limit(), 'clm_a'), 700_000);
      assert.equal(await store.getConsumed(limit('ani_suite', '2025-04-01')), 0);
      await assert.rejects(store.addLimitOpening({ ...opening, id: 'lop_2' }), (e: unknown) => e instanceof StoreConflictError && e.reason === 'opening_exists');
      assert.deepEqual(await store.limitOpening('lop_1'), opening);
      assert.equal(await store.limitOpening('lop_2'), null);
    });

    it('a claim from the old system is kept as history, and may open an imported deductible period (ADR 0049)', async (store) => {
      const entry = {
        id: 'chx_1', market: 'SE', policyId: 'pol_suite', animalId: 'ani_suite', claimNo: 'GS-42', treatmentFrom: '2026-05-10', diagnosisCode: 'ORA-OTIT',
        currency: 'SEK', claimed: 400_000, paid: 150_000, outcome: 'partial' as const, decidedOn: '2026-05-20', source: 'claim-history S-42', importedBy: 'migrator', importedAt: '2026-12-20T10:00:00.000Z',
      };
      await store.importHistory(entry);
      await store.importHistory({ ...entry, id: 'chx_2', treatmentFrom: '2026-01-10', decidedOn: '2026-01-11', policyId: 'pol_other' });
      assert.deepEqual(await store.historyEntry('chx_1'), entry);
      assert.deepEqual((await store.claimHistory({ animalId: 'ani_suite' })).map((h) => h.id), ['chx_2', 'chx_1']);
      assert.deepEqual((await store.claimHistory({ policyId: 'pol_suite' })).map((h) => h.id), ['chx_1']);
      await assert.rejects(store.importHistory(entry), (e: unknown) => e instanceof StoreConflictError && e.reason === 'claim_exists');

      const period: DeductiblePeriod = { id: 'dp_imp', animalId: 'ani_suite', diagnosisGroup: 'ora', validFrom: '2026-05-10', validTo: '2026-09-12', openedByClaimId: 'chx_1', coverKey: 'pol_suite@2024-04-01', fixed: 200_000 };
      await store.importDeductiblePeriod(period);
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-06-01', undefined, 'pol_suite@2024-04-01'), period);
      await assert.rejects(store.importDeductiblePeriod({ ...period, id: 'dp_imp2', validFrom: '2026-09-01', validTo: '2026-10-01' }), (e: unknown) => e instanceof StoreConflictError && e.reason === 'period_overlaps');
    });

    it('an open claim from the old system is stored with its reserve and attachments at once, and found by its old number (ADR 0049)', async (store) => {
      const c = claim('clm_imp', { claimNo: 'S-2026-000900', channel: 'import', imported: { source: 'claims S-77', claimNo: 'GS-77', basisCompleteAt: '2026-10-05T08:00:00.000Z' } });
      const reserve: LedgerJournal = {
        id: 'jrn_imp', sourceType: 'claim_reserve', sourceId: 'clm_imp', claimId: 'clm_imp', currency: 'SEK', bookedAt: '2026-12-20T10:00:00.000Z',
        lines: [{ account: accounts.reserveExpense('SEK', 'clm_imp'), amount: 40_000 }, { account: accounts.claimReserve('SEK', 'clm_imp'), amount: -40_000 }],
      };
      const att: ClaimAttachment = { id: 'att_imp', claimId: 'clm_imp', kind: 'invoice', mediaType: 'application/pdf', size: 1200, sha256: 'a'.repeat(64), url: 'urn:oldarchive:doc-77', addedBy: 'migrator', addedAt: '2026-12-20T10:00:00.000Z' };
      await store.importClaim(c, [reserve], [att]);
      assert.deepEqual(await store.getClaim('clm_imp'), c);
      assert.equal(await store.getBalance(accounts.claimReserve('SEK', 'clm_imp')), -40_000);
      assert.deepEqual(await store.getAttachments('clm_imp'), [att]);
      const [found] = await store.listClaims({ claimNo: 'GS-77' });
      assert.deepEqual([found?.id, found?.basisCompleteAt, found?.channel], ['clm_imp', '2026-10-05T08:00:00.000Z', 'import']);
      assert.equal((await store.listClaims({ claimNo: 'S-2026-000900' })).length, 1);
      assert.equal((await store.pendingEvents(10)).length, 0, 'no events');
      // A number taken stores nothing, not even the attachments.
      await assert.rejects(store.importClaim({ ...c, id: 'clm_imp2' }, [], [{ ...att, id: 'att_imp2', claimId: 'clm_imp2' }]), (e: unknown) => e instanceof StoreConflictError && e.reason === 'claim_exists');
      assert.equal(await store.getClaim('clm_imp2'), null);
    });

    it('the consumed limit counts only amounts in the limit\'s currency', async (store) => {
      await save(store, claim('clm_sek'));
      await save(store, claim('clm_eur', { market: 'DE', currency: 'EUR' }));
      const sek = decision('clm_sek', 1, 50_000);
      const eur = decision('clm_eur', 1, 7_000);
      await store.commitDecision(commit(sek, [consumption(sek, 50_000)]));
      await store.commitDecision(commit(eur, [consumption(eur, 7_000, limit('ani_suite', YEAR, 'EUR'))]));

      assert.equal(await store.getConsumed(limit()), 50_000);
      assert.equal(await store.getConsumed(limit('ani_suite', YEAR, 'EUR')), 7_000);
    });

    // Deductible periods ----------------------------------------------------

    it('a deductible period applies from its first day to the day before its end date', async (store) => {
      await save(store, claim('clm_a'));
      const p = period('dp_a', 'clm_a', '2026-10-01', '2027-02-03');
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], p));
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-10-01'), p);
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2027-02-02'), p);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2027-02-03'), null);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-09-30'), null);
    });

    it('deductible periods apply only to the same animal and diagnosis group', async (store) => {
      await save(store, claim('clm_a'));
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], period('dp_a', 'clm_a', '2026-10-01', '2027-02-03')));
      assert.equal(await store.findDeductiblePeriod('ani_annat', 'ora', '2026-11-01'), null);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'mag-tarm', '2026-11-01'), null);
    });

    it('periods of different stretches of cover may overlap, and each is found only in its own; one without a key everywhere (ADR 0044)', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b'));
      await save(store, claim('clm_c'));
      const a = { ...period('dp_a', 'clm_a', '2026-10-01', '2027-02-03'), coverKey: 'pol_1@2026-04-01' };
      const b = { ...period('dp_b', 'clm_b', '2026-12-01', '2027-04-05'), coverKey: 'pol_1@2026-11-15' };
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], a));
      await store.commitDecision(commit(decision('clm_b', 1, 0), [], b));
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-12-10', undefined, 'pol_1@2026-11-15'), b);
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-12-10', undefined, 'pol_1@2026-04-01'), a);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-12-10', undefined, 'pol_2@2026-12-01'), null);
      await assert.rejects(store.commitDecision(commit(decision('clm_c', 1, 0), [], { ...period('dp_c', 'clm_c', '2027-01-01', '2027-03-01'), coverKey: 'pol_1@2026-11-15' })), /clash/);
    });

    it("a period keeps its fixed deductible, and a claim's raise in it is kept once and replaced by its next decision (ADR 0044)", async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b'));
      const p = { ...period('dp_a', 'clm_a', '2026-10-01', '2027-02-03'), fixed: 200_000 };
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], p));
      assert.equal((await store.findDeductiblePeriod('ani_suite', 'ora', '2026-11-01'))?.fixed, 200_000);
      assert.equal(await store.raisePaid('clm_a'), false);
      await store.commitDecision({ ...commit(decision('clm_b', 1, 0), [], null), deductibleRaise: { openedByClaimId: 'clm_a', amount: 100_000 } });
      assert.deepEqual([await store.raisePaid('clm_a'), await store.raisePaid('clm_a', 'clm_b')], [true, false]);
      await store.commitDecision({ ...commit(decision('clm_b', 2, 0), [], null), deductibleRaise: null });
      assert.equal(await store.raisePaid('clm_a'), false, 'replaced by the next decision');
    });

    it('periods opened by the claim itself can be excluded', async (store) => {
      await save(store, claim('clm_a'));
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], period('dp_a', 'clm_a', '2026-10-01', '2027-02-03')));
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-11-01', 'clm_a'), null);
      assert.notEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-11-01', 'clm_annat'), null);
    });

    it('a new decision replaces the period the claim opened, and null removes it', async (store) => {
      await save(store, claim('clm_a'));
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], period('dp_1', 'clm_a', '2026-10-01', '2027-02-03')));
      const moved = period('dp_2', 'clm_a', '2026-10-05', '2027-02-07');
      await store.commitDecision(commit(decision('clm_a', 2, 0), [], moved));
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2027-02-05'), moved);
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-10-02'), null);

      await store.commitDecision(commit(decision('clm_a', 3, 0), [], null));
      assert.equal(await store.findDeductiblePeriod('ani_suite', 'ora', '2026-11-01'), null);
    });

    it('periods for the same animal and group must not overlap, and nothing is stored', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b'));
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], period('dp_a', 'clm_a', '2026-10-01', '2027-02-03')));
      const b = decision('clm_b', 1, 10_000);
      await assert.rejects(
        store.commitDecision(commit(b, [consumption(b, 10_000)], period('dp_b', 'clm_b', '2027-02-02', '2027-06-07'))),
        isConflict('period_overlaps'),
      );
      assert.deepEqual(await store.getDecisions('clm_b'), []);
      assert.equal(await store.getConsumed(limit()), 0);
    });

    it('a period may start on the day another ends', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b'));
      await store.commitDecision(commit(decision('clm_a', 1, 0), [], period('dp_a', 'clm_a', '2026-10-01', '2027-02-03')));
      const next = period('dp_b', 'clm_b', '2027-02-03', '2027-06-08');
      await store.commitDecision(commit(decision('clm_b', 1, 0), [], next));
      assert.deepEqual(await store.findDeductiblePeriod('ani_suite', 'ora', '2027-02-03'), next);
    });
    it('for simulation: each claim\'s latest decision in the period, with its evidence, oldest first', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      await save(store, claim('clm_c', { claimNo: 'S-c' }));
      const a1 = decision('clm_a', 1, 50_000); // 2026-10-03
      const a2 = decision('clm_a', 2, 30_000, { decidedBy: 'h1' }); // 2026-10-04: replaces a1
      const b1 = decision('clm_b', 1, 70_000); // 2026-10-03
      const c1 = decision('clm_c', 1, 10_000, { decidedAt: '2026-11-01T10:00:00.000Z' }); // outside
      for (const d of [a1, a2, b1, c1]) await store.commitDecision(commit(d));
      const got = await store.latestDecisionsWithEvidence('2026-10-01T00:00:00.000Z', '2026-10-31T00:00:00.000Z', 10);
      assert.deepEqual(got.map((x) => x.decision.id), [b1.id, a2.id]);
      assert.deepEqual(got[1]!.evidence, evidenceFor(a2));
      assert.equal((await store.latestDecisionsWithEvidence('2026-10-01T00:00:00.000Z', '2026-10-31T00:00:00.000Z', 1)).length, 1);
      assert.deepEqual(await store.latestDecisionsWithEvidence('2026-10-03T10:00:00.000Z', '2026-10-03T10:00:00.000Z', 10), []);
    });

    it('claim activity on a policy for retention: open until decided, open again during a review', async (store) => {
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01'), { open: false });
      await save(store, claim('clm_a')); // treated 2026-10-01, received 2026-10-02
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01'), { open: true, lastAt: '2026-10-02T09:15:00.000Z' });
      const d = decision('clm_a', 1, 50_000); // decided 2026-10-03
      await store.commitDecision(commit(d));
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01'), { open: false, lastAt: d.decidedAt });
      // Treated outside the period, or on another policy: not counted.
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-10-02', '2027-01-01'), { open: false });
      assert.deepEqual(await store.claimActivity('pol_other', '2026-01-01', '2027-01-01'), { open: false });
      const req = reviewRequest(d);
      await store.saveReviewRequest(req, reviewRequested(req));
      assert.equal((await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01')).open, true);
    });

    it('claims are listed for work queues by state, oldest first', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b', receivedAt: '2026-10-01T09:00:00.000Z' }));
      await save(store, claim('clm_c', { claimNo: 'S-c', animalId: 'ani_other' }));
      const d = decision('clm_c', 1, 70_000);
      await store.commitDecision(commit(d));
      const all = await store.listClaims({});
      assert.deepEqual(all.map((x) => [x.id, x.state]), [['clm_b', 'awaiting-decision'], ['clm_a', 'awaiting-decision'], ['clm_c', 'decided']]);
      assert.deepEqual(all[2]!.latestDecision, { seq: 1, outcome: 'approved', payout: 70_000, decidedAt: d.decidedAt });
      assert.ok(!("lines" in all[0]!));
      assert.deepEqual((await store.listClaims({ state: 'awaiting-decision' })).map((x) => x.id), ['clm_b', 'clm_a']);
      assert.deepEqual((await store.listClaims({ animalId: 'ani_other' })).map((x) => x.id), ['clm_c']);
      assert.deepEqual(await store.listClaims({ market: 'NO' }), []);
      const req = reviewRequest(d);
      await store.saveReviewRequest(req, reviewRequested(req));
      assert.deepEqual((await store.listClaims({ state: 'review-requested' })).map((x) => x.id), ['clm_c']);
    });

    it('claims whose latest decision was made on given policy versions', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      const a1 = decision('clm_a', 1, 50_000);
      const a2 = decision('clm_a', 2, 30_000, { assessment: { ...assessment('clm_a'), policyVersionId: 'pv_new' } });
      const b1 = decision('clm_b', 1, 70_000);
      for (const d of [a1, a2, b1]) await store.commitDecision(commit(d));
      assert.deepEqual(await store.claimsDecidedOnPolicyVersions(['pv_suite']), ['clm_b']); // clm_a's latest is on pv_new
      assert.deepEqual(await store.claimsDecidedOnPolicyVersions(['pv_suite', 'pv_new']), ['clm_a', 'clm_b']);
      assert.deepEqual(await store.claimsDecidedOnPolicyVersions(['pv_none']), []);
    });

    // Review requests (ADR 0018) ------------------------------------------------

    it('the automated flag and the answered review are read back with the decision', async (store) => {
      await save(store, claim('clm_a'));
      const auto = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(auto, [consumption(auto, 50_000)]));
      const req = reviewRequest(auto);
      await store.saveReviewRequest(req, reviewRequested(req));
      const human = decision('clm_a', 2, 50_000, { decidedBy: 'handlaggare@example.test', reviewRequestId: req.id });
      await store.commitDecision({ ...commit(human), closesReviewRequestId: req.id });
      assert.deepEqual(await store.getDecisions('clm_a'), [auto, human]);
      assert.equal(auto.automated, true);
      assert.equal(human.automated, false);
    });

    it('a review request is read back unchanged, and a claim without requests has an empty list', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      const d = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      const req = reviewRequest(d);
      await store.saveReviewRequest(req, reviewRequested(req));
      assert.deepEqual(await store.getReviewRequests('clm_a'), [req]);
      assert.deepEqual(await store.getReviewRequests('clm_b'), []);
    });

    it('a claim has at most one open review request, and nothing is stored on conflict', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      const first = reviewRequest(d);
      await store.saveReviewRequest(first, reviewRequested(first));
      const second = reviewRequest(d, { id: 'rvw_second' });
      await assert.rejects(store.saveReviewRequest(second, reviewRequested(second)), isConflict('review_open'));
      assert.deepEqual(await store.getReviewRequests('clm_a'), [first]);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.decided', 'claim.review_requested']);
    });

    it('a review request for a decision made by a person is rejected', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000, { decidedBy: 'handlaggare@example.test' });
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      await assert.rejects(store.saveReviewRequest(reviewRequest(d), []));
      assert.deepEqual(await store.getReviewRequests('clm_a'), []);
    });

    it('the human decision closes the request in the same transaction, and a new request can then be made', async (store) => {
      await save(store, claim('clm_a'));
      const auto = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(auto, [consumption(auto, 50_000)]));
      const req = reviewRequest(auto);
      await store.saveReviewRequest(req, reviewRequested(req));
      const human = decision('clm_a', 2, 50_000, { decidedBy: 'handlaggare@example.test', reviewRequestId: req.id });
      await store.commitDecision({ ...commit(human), closesReviewRequestId: req.id });
      assert.deepEqual(await store.getReviewRequests('clm_a'), [{ ...req, closedByDecisionId: human.id, closedAt: human.decidedAt }]);

      const again = decision('clm_a', 3, 50_000, { decidedAt: '2026-10-06T10:00:00.000Z' });
      await store.commitDecision(commit(again));
      const next = reviewRequest(again, { id: 'rvw_next', requestedAt: '2026-10-07T10:00:00.000Z' });
      await store.saveReviewRequest(next, reviewRequested(next));
      assert.equal((await store.getReviewRequests('clm_a')).length, 2);
    });

    it('closing a request needs the human decision that answers it, else nothing is stored', async (store) => {
      await save(store, claim('clm_a'));
      const auto = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(auto, [consumption(auto, 50_000)]));
      const req = reviewRequest(auto);
      await store.saveReviewRequest(req, reviewRequested(req));
      const automated = decision('clm_a', 2, 50_000, { reviewRequestId: req.id });
      await assert.rejects(store.commitDecision({ ...commit(automated), closesReviewRequestId: req.id }));
      const unknown = decision('clm_a', 2, 50_000, { decidedBy: 'handlaggare@example.test', reviewRequestId: 'rvw_unknown' });
      await assert.rejects(store.commitDecision({ ...commit(unknown), closesReviewRequestId: 'rvw_unknown' }));
      assert.deepEqual(await store.getDecisions('clm_a'), [auto]);
      assert.deepEqual(await store.getReviewRequests('clm_a'), [req]);
    });

    // Closing without a decision (ADR 0036) -----------------------------------------

    const closure = (claimId: string, overrides: Partial<ClaimClosure> = {}): ClaimClosure => ({
      id: `cls_${claimId}`,
      claimId,
      kind: 'withdrawn',
      reason: 'The customer withdrew the claim',
      closedBy: 'handlaggare@example.test',
      closedAt: '2026-10-04T10:00:00.000Z',
      ...overrides,
    });
    const closed = (k: ClaimClosure): ClaimsEvent[] => [{ type: k.kind === 'withdrawn' ? 'claim.withdrawn' : 'claim.dismissed', occurredAt: k.closedAt, closure: k }];

    it('a closure is read back, returns the open proposal, releases the reserve and makes the claim withdrawn', async (store) => {
      const c = claim('clm_a');
      await store.saveClaim(c, registered(c), [reserve('clm_a', 500_000)]);
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      const k = closure('clm_a');
      await store.closeClaim(k, closed(k), [{ ...reserve('clm_a', -500_000), id: 'jrn_release_clm_a', sourceId: k.id }]);
      assert.deepEqual(await store.getClosure('clm_a'), k);
      assert.equal(await store.getClosure('clm_unknown'), null);
      const [returned] = await store.getProposals('clm_a');
      assert.deepEqual([returned!.status, returned!.closedBy, returned!.returnReason], ['returned', k.closedBy, k.reason]);
      assert.equal(await store.getBalance(accounts.claimReserve('SEK', 'clm_a')), 0);
      assert.deepEqual((await store.listClaims({})).map((x) => x.state), ['withdrawn']);
      assert.deepEqual((await store.listClaims({ state: 'withdrawn' })).length, 1);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.decision_proposed', 'claim.withdrawn']);
    });

    it('a dismissal as a duplicate names the claim, and a closed claim is no longer open for retention', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      const k = closure('clm_b', { kind: 'dismissed', reasonCode: 'duplicate', duplicateOf: 'clm_a' });
      await store.closeClaim(k, closed(k), []);
      assert.deepEqual(await store.getClosure('clm_b'), k);
      assert.deepEqual((await store.listClaims({ state: 'dismissed' })).map((x) => x.id), ['clm_b']);
      await store.closeClaim(closure('clm_a'), [], []);
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01'), { open: false, lastAt: k.closedAt });
    });

    it('a claim is closed once, never after a decision, and a closed claim cannot be decided', async (store) => {
      await save(store, claim('clm_a'));
      await store.closeClaim(closure('clm_a'), [], []);
      await assert.rejects(store.closeClaim(closure('clm_a', { id: 'cls_again' }), [], []), isConflict('claim_closed'));
      const d = decision('clm_a', 1, 0);
      await assert.rejects(store.commitDecision(commit(d)), isConflict('claim_closed'));

      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      await store.commitDecision(commit(decision('clm_b', 1, 0)));
      await assert.rejects(store.closeClaim(closure('clm_b'), [], []), isConflict('claim_decided'));
      assert.equal(await store.getClosure('clm_b'), null);
    });

    // Attachments (ADR 0036) ------------------------------------------------------

    const attachment = (claimId: string, id: string, overrides: Partial<ClaimAttachment> = {}): ClaimAttachment => ({
      id,
      claimId,
      kind: 'invoice',
      mediaType: 'application/pdf',
      size: 184_320,
      sha256: 'a'.repeat(64),
      url: `https://archive.example.test/${id}`,
      addedBy: 'handlaggare@example.test',
      addedAt: '2026-10-03T08:00:00.000Z',
      ...overrides,
    });

    it('an attachment is read back with its event, and one replaces another once', async (store) => {
      await save(store, claim('clm_a'));
      const first = attachment('clm_a', 'att_1');
      await store.saveAttachment(first, [{ type: 'claim.attachment_added', occurredAt: first.addedAt, attachment: first }]);
      const better = attachment('clm_a', 'att_2', { replaces: 'att_1', sha256: 'b'.repeat(64), addedAt: '2026-10-04T08:00:00.000Z' });
      await store.saveAttachment(better, []);
      assert.deepEqual(await store.getAttachments('clm_a'), [first, better]);
      await assert.rejects(store.saveAttachment(attachment('clm_a', 'att_3', { replaces: 'att_1' }), []), isConflict('attachment_replaced'));
      assert.deepEqual(await store.getAttachments('clm_unknown'), []);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.attachment_added']);
    });

    it('a closed claim gets no attachments, and a decision keeps the attachments in its evidence', async (store) => {
      await save(store, claim('clm_a'));
      await store.closeClaim(closure('clm_a'), [], []);
      await assert.rejects(store.saveAttachment(attachment('clm_a', 'att_1'), []), isConflict('claim_closed'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      const d = decision('clm_b', 1, 0);
      const c = commit(d);
      await store.commitDecision({ ...c, evidence: { ...c.evidence, attachments: [{ id: 'att_x', sha256: 'c'.repeat(64) }] } });
      assert.deepEqual((await store.getEvidence(d.id))!.attachments, [{ id: 'att_x', sha256: 'c'.repeat(64) }]);
    });

    // Corrections (ADR 0036) -----------------------------------------------------

    const correction = (claimId: string, revision: number, overrides: Partial<ClaimCorrection> = {}): ClaimCorrection => ({
      id: `cor_${claimId}_${revision}`,
      claimId,
      revision,
      fields: ['diagnosisCode'],
      reason: 'Wrong code',
      correctedBy: 'handlaggare@example.test',
      correctedAt: `2026-10-0${revision + 2}T10:00:00.000Z`,
      reopens: false,
      ...overrides,
    });
    const corrected = (k: ClaimCorrection): ClaimsEvent[] => [{ type: 'claim.corrected', occurredAt: k.correctedAt, correction: k }];

    it('a correction makes a new revision: the claim reads as corrected, and every revision is kept', async (store) => {
      const c = claim('clm_a');
      await save(store, c);
      const data: ClaimData = { channel: 'clinic_direct', treatmentFrom: '2026-09-30', treatmentTo: '2026-10-02', diagnosisCode: 'ORT-KORSBAND-V', lines: [c.lines[0]!] };
      const k = correction('clm_a', 2, { fields: ['channel', 'treatmentFrom', 'diagnosisCode', 'lines'] });
      await store.correctClaim(k, data, corrected(k));
      assert.deepEqual(await store.getClaim('clm_a'), { ...c, ...data, revision: 2 });
      const [listed] = await store.listClaims({});
      assert.deepEqual([listed!.treatmentFrom, listed!.diagnosisCode, listed!.channel], ['2026-09-30', 'ORT-KORSBAND-V', 'clinic_direct']);
      const revisions = await store.getRevisions('clm_a');
      assert.deepEqual(revisions.map((r) => r.revision), [1, 2]);
      assert.deepEqual(revisions[0], { revision: 1, data: { channel: c.channel, treatmentFrom: c.treatmentFrom, treatmentTo: c.treatmentTo, diagnosisCode: c.diagnosisCode, lines: c.lines } });
      assert.deepEqual(revisions[1], { revision: 2, data, correction: k });
      assert.deepEqual(await store.getRevisions('clm_unknown'), []);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.corrected']);
    });

    it('revisions follow each other: a correction of an old revision or of a closed claim is refused, and nothing is stored', async (store) => {
      const c = claim('clm_a');
      await save(store, c);
      const data: ClaimData = { channel: c.channel, treatmentFrom: c.treatmentFrom, treatmentTo: c.treatmentTo, diagnosisCode: 'ORT-KORSBAND-V', lines: c.lines };
      await store.correctClaim(correction('clm_a', 2), data, []);
      await assert.rejects(store.correctClaim(correction('clm_a', 2, { id: 'cor_again' }), data, corrected(correction('clm_a', 2))), isConflict('revision_changed'));
      await assert.rejects(store.correctClaim(correction('clm_a', 4), data, []), isConflict('revision_changed'));
      await store.correctClaim(correction('clm_a', 3), { ...data, diagnosisCode: 'ORA-OTIT' }, []);
      assert.equal((await store.getClaim('clm_a'))!.revision, 3);

      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      await store.closeClaim(closure('clm_b'), [], []);
      await assert.rejects(store.correctClaim(correction('clm_b', 2), data, []), isConflict('claim_closed'));
      assert.deepEqual((await store.getRevisions('clm_b')).length, 1);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.registered']);
    });

    it('a decision keeps its revision, and a reopening correction after it puts the claim back to awaiting-decision', async (store) => {
      const c = claim('clm_a');
      await save(store, c);
      const d1 = decision('clm_a', 1, 0, { decidedBy: 'handlaggare@example.test' });
      await store.commitDecision(commit(d1));
      const data: ClaimData = { channel: c.channel, treatmentFrom: c.treatmentFrom, treatmentTo: c.treatmentTo, diagnosisCode: 'ORT-KORSBAND-V', lines: c.lines };
      await store.correctClaim(correction('clm_a', 2, { reopens: true }), data, []);
      assert.equal((await store.listClaims({}))[0]!.state, 'awaiting-decision');
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01').then((a) => a.open), true);
      const d2 = decision('clm_a', 2, 0, { decidedBy: 'handlaggare@example.test', claimRevision: 2 });
      await store.commitDecision(commit(d2));
      assert.deepEqual((await store.getDecisions('clm_a')).map((d) => d.claimRevision), [undefined, 2]);
      assert.equal((await store.listClaims({}))[0]!.state, 'decided');
      // A correction that does not reopen leaves the decision standing.
      await store.correctClaim(correction('clm_a', 3), { ...data, treatmentTo: '2026-10-03' }, []);
      assert.equal((await store.listClaims({}))[0]!.state, 'decided');
    });

    // Requests for information (ADR 0036) --------------------------------------

    const infoRequest = (claimId: string, overrides: Partial<InformationRequest> = {}): InformationRequest => ({
      id: `inf_${claimId}`,
      claimId,
      recipient: 'clinic',
      items: ['itemised-invoice', 'medical-record'],
      note: 'The specified invoice and the record',
      dueDate: '2026-11-03',
      remindOn: '2026-10-18',
      rulesVersion: 'SE-HUND-VV@1',
      requestedBy: 'handlaggare@example.test',
      requestedAt: '2026-10-04T08:00:00.000Z',
      status: 'open',
      ...overrides,
    });
    const requested = (r: InformationRequest): ClaimsEvent[] => [{ type: 'claim.information_requested', occurredAt: r.requestedAt, request: r }];

    it('a request for information is read back, writes its event and makes the claim await information', async (store) => {
      await save(store, claim('clm_a'));
      const r = infoRequest('clm_a');
      await store.saveInformationRequest(r, requested(r));
      assert.deepEqual(await store.getInformationRequests('clm_a'), [r]);
      assert.deepEqual(await store.getInformationRequests('clm_unknown'), []);
      const [listed] = await store.listClaims({ state: 'awaiting-information' });
      assert.equal(listed!.id, 'clm_a');
      assert.equal(Object.hasOwn(listed!, 'basisCompleteAt'), false);
      assert.deepEqual(await store.claimActivity('pol_suite', '2026-01-01', '2027-01-01'), { open: true, lastAt: claim('clm_a').receivedAt });
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.information_requested']);
    });

    it('one open request per recipient, none on a closed claim, and nothing is stored on conflict', async (store) => {
      await save(store, claim('clm_a'));
      await store.saveInformationRequest(infoRequest('clm_a'), []);
      await assert.rejects(store.saveInformationRequest(infoRequest('clm_a', { id: 'inf_second' }), requested(infoRequest('clm_a'))), isConflict('information_open'));
      await store.saveInformationRequest(infoRequest('clm_a', { id: 'inf_customer', recipient: 'customer' }), []);
      assert.equal((await store.getInformationRequests('clm_a')).length, 2);

      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      await store.closeClaim(closure('clm_b'), [], []);
      await assert.rejects(store.saveInformationRequest(infoRequest('clm_b'), []), isConflict('claim_closed'));
      assert.deepEqual(await store.getInformationRequests('clm_b'), []);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.registered']);
    });

    it('an answer closes the request and sets when the basis was complete; it moves only from the states given', async (store) => {
      await save(store, claim('clm_a'));
      const r = infoRequest('clm_a');
      await store.saveInformationRequest(r, []);
      const reminded = { ...r, remindedAt: '2026-10-18T05:00:00.000Z' };
      await store.updateInformationRequest(reminded, { statuses: ['open'], notReminded: true }, []);
      await assert.rejects(store.updateInformationRequest(reminded, { statuses: ['open'], notReminded: true }, []), isConflict('information_closed'));
      const answered: InformationRequest = {
        ...reminded,
        status: 'answered',
        receivedAt: '2026-10-20T07:00:00.000Z',
        closedBy: 'handlaggare@example.test',
        closedAt: '2026-10-21T09:00:00.000Z',
        closingNote: 'Came by mail',
      };
      await store.updateInformationRequest(answered, { statuses: ['open', 'expired'] }, [{ type: 'claim.information_received', occurredAt: answered.closedAt!, request: answered }]);
      assert.deepEqual(await store.getInformationRequests('clm_a'), [answered]);
      await assert.rejects(store.updateInformationRequest({ ...answered, status: 'cancelled' }, { statuses: ['open'] }, []), isConflict('information_closed'));
      const [listed] = await store.listClaims({});
      assert.deepEqual([listed!.state, listed!.basisCompleteAt, Object.hasOwn(listed!, 'informationMissing')], ['awaiting-decision', answered.receivedAt, false]);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.information_received']);
    });

    it('an expired request marks the information as missing until a late answer', async (store) => {
      await save(store, claim('clm_a'));
      const r = infoRequest('clm_a');
      await store.saveInformationRequest(r, []);
      const expired: InformationRequest = { ...r, status: 'expired', closedBy: 'scheduler', closedAt: '2026-11-04T05:00:00.000Z' };
      await store.updateInformationRequest(expired, { statuses: ['open'] }, []);
      let [listed] = await store.listClaims({});
      assert.deepEqual([listed!.state, listed!.basisCompleteAt, listed!.informationMissing], ['awaiting-decision', expired.closedAt, true]);
      const late: InformationRequest = { ...expired, status: 'answered', receivedAt: '2026-11-05T08:00:00.000Z', closedBy: 'h', closedAt: '2026-11-05T09:00:00.000Z' };
      await store.updateInformationRequest(late, { statuses: ['open', 'expired'] }, []);
      [listed] = await store.listClaims({});
      assert.deepEqual([listed!.basisCompleteAt, Object.hasOwn(listed!, 'informationMissing')], [late.receivedAt, false]);
    });

    it('the daily run finds open requests due for a reminder or past their due date, in the market', async (store) => {
      await save(store, claim('clm_a'));
      await save(store, claim('clm_b', { claimNo: 'S-b' }));
      await save(store, claim('clm_n', { claimNo: 'S-n', market: 'NO', currency: 'NOK' }));
      await store.saveInformationRequest(infoRequest('clm_a'), []);
      await store.saveInformationRequest(infoRequest('clm_b', { remindOn: '2026-10-25', requestedAt: '2026-10-05T08:00:00.000Z' }), []);
      await store.saveInformationRequest(infoRequest('clm_n'), []);
      const ids = async (onDate: string) => (await store.informationRequestsDue('SE', onDate)).map((r) => r.id);
      assert.deepEqual(await ids('2026-10-17'), []);
      assert.deepEqual(await ids('2026-10-18'), ['inf_clm_a']);
      await store.updateInformationRequest({ ...infoRequest('clm_a'), remindedAt: '2026-10-18T05:00:00.000Z' }, { statuses: ['open'], notReminded: true }, []);
      assert.deepEqual(await ids('2026-10-25'), ['inf_clm_b']);
      assert.deepEqual(await ids('2026-11-03'), ['inf_clm_b']);
      assert.deepEqual(await ids('2026-11-04'), ['inf_clm_a', 'inf_clm_b']);
    });

    it('closing a claim cancels its open requests', async (store) => {
      await save(store, claim('clm_a'));
      await store.saveInformationRequest(infoRequest('clm_a'), []);
      const k = closure('clm_a');
      await store.closeClaim(k, closed(k), []);
      const [r] = await store.getInformationRequests('clm_a');
      assert.deepEqual([r!.status, r!.closedBy, r!.closedAt, r!.closingNote], ['cancelled', k.closedBy, k.closedAt, k.reason]);
    });

    // Decision proposals (ADR 0019) ----------------------------------------------

    it('a proposal is read back unchanged and writes its event', async (store) => {
      await save(store, claim('clm_a'));
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      assert.deepEqual(await store.getProposals('clm_a'), [p]);
      assert.deepEqual(await store.getProposals('clm_unknown'), []);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.decision_proposed']);
    });

    it('a claim has at most one open proposal, and nothing is stored on conflict', async (store) => {
      await save(store, claim('clm_a'));
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      const second = proposal('clm_a', { id: 'prp_second' });
      await assert.rejects(store.saveProposal(second, proposed(second)), isConflict('proposal_open'));
      assert.deepEqual(await store.getProposals('clm_a'), [p]);
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.decision_proposed']);
    });

    it('the approving decision closes the proposal in the same transaction', async (store) => {
      await save(store, claim('clm_a'));
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      const d = decision('clm_a', 1, 1_216_500, { decidedBy: p.proposedBy, approvedBy: 'approver@example.test', proposalId: p.id });
      await store.commitDecision({ ...commit(d, [consumption(d, 1_216_500)]), closesProposalId: p.id });
      assert.deepEqual(await store.getDecisions('clm_a'), [d]);
      assert.deepEqual(await store.getProposals('clm_a'), [
        { ...p, status: 'approved', closedBy: 'approver@example.test', closedAt: d.decidedAt, decisionId: d.id },
      ]);
    });

    it('the proposer cannot approve, and nothing is stored', async (store) => {
      await save(store, claim('clm_a'));
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      const d = decision('clm_a', 1, 1_216_500, { decidedBy: p.proposedBy, approvedBy: p.proposedBy, proposalId: p.id });
      await assert.rejects(store.commitDecision({ ...commit(d, [consumption(d, 1_216_500)]), closesProposalId: p.id }));
      assert.deepEqual(await store.getDecisions('clm_a'), []);
      assert.equal(await store.getConsumed(limit()), 0);
      assert.equal((await store.getProposals('clm_a'))[0]!.status, 'open');
    });

    it('a returned proposal cannot be approved or returned again, and a new one can be made', async (store) => {
      await save(store, claim('clm_a'));
      const p = proposal('clm_a');
      await store.saveProposal(p, proposed(p));
      await store.returnProposal(p.id, 'approver@example.test', '2026-10-04T08:00:00.000Z', 'Check the invoice', []);
      assert.deepEqual(await store.getProposals('clm_a'), [
        { ...p, status: 'returned', closedBy: 'approver@example.test', closedAt: '2026-10-04T08:00:00.000Z', returnReason: 'Check the invoice' },
      ]);
      await assert.rejects(store.returnProposal(p.id, 'approver@example.test', '2026-10-04T09:00:00.000Z', 'Again', []), isConflict('proposal_closed'));
      const d = decision('clm_a', 1, 1_216_500, { decidedBy: p.proposedBy, approvedBy: 'approver@example.test', proposalId: p.id });
      await assert.rejects(store.commitDecision({ ...commit(d, [consumption(d, 1_216_500)]), closesProposalId: p.id }), isConflict('proposal_closed'));
      assert.deepEqual(await store.getDecisions('clm_a'), []);
      const next = proposal('clm_a', { id: 'prp_next', proposedAt: '2026-10-05T08:00:00.000Z' });
      await store.saveProposal(next, proposed(next));
      assert.equal((await store.getProposals('clm_a')).length, 2);
    });

    // Outbox ------------------------------------------------------------------

    it('a stored claim writes its event to the outbox', async (store) => {
      const c = claim('clm_a');
      await save(store, c);
      const pending = await store.pendingEvents(10);
      assert.equal(pending.length, 1);
      assert.deepEqual(pending[0]!.event, registered(c)[0]);
    });

    it('a decision writes its event in the same transaction', async (store) => {
      await save(store, claim('clm_a'));
      const d = decision('clm_a', 1, 50_000);
      await store.commitDecision(commit(d, [consumption(d, 50_000)]));
      const pending = await store.pendingEvents(10);
      assert.deepEqual(pending.map((e) => e.event.type), ['claim.registered', 'claim.decided']);
      assert.deepEqual(pending[1]!.event, decided(d)[0]);
    });

    it('a rejected claim or decision writes no event', async (store) => {
      await save(store, claim('clm_a'));
      await assert.rejects(save(store, claim('clm_a')));
      const d = decision('clm_a', 1, 50_000);
      const bad = consumption(d, 50_000);
      bad.lines[0]!.amount = 1;
      await assert.rejects(store.commitDecision(commit(d, [bad])));
      await save(store, claim('clm_b'));
      await store.commitDecision(commit(decision('clm_b', 1, 0), [], period('dp_b', 'clm_b', '2026-10-01', '2027-02-03')));
      const clash = decision('clm_a', 1, 0);
      await assert.rejects(store.commitDecision(commit(clash, [], period('dp_a', 'clm_a', '2026-11-01', '2027-03-01'))));
      assert.deepEqual(await pendingTypes(store), ['claim.registered', 'claim.registered', 'claim.decided']);
    });

    it('pending events come oldest first and respect the limit', async (store) => {
      for (const id of ['clm_1', 'clm_2', 'clm_3']) await save(store, claim(id));
      const two = await store.pendingEvents(2);
      assert.deepEqual(
        two.map((e) => (e.event.type === 'claim.registered' ? e.event.claim.id : '')),
        ['clm_1', 'clm_2'],
      );
    });

    it('published events are no longer pending', async (store) => {
      for (const id of ['clm_1', 'clm_2']) await save(store, claim(id));
      const [first] = await store.pendingEvents(1);
      await store.markPublished([first!.id], '2026-10-03T08:00:00.000Z');
      await store.markPublished([first!.id, 'unknown'], '2026-10-03T08:01:00.000Z');
      const rest = await store.pendingEvents(10);
      assert.equal(rest.length, 1);
      assert.notEqual(rest[0]!.id, first!.id);
    });
  });
}
