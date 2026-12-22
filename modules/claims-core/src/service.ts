import { routingOf, type Routing } from './routing.ts';
import { CALCULATION_MODEL, assess, deductibleScope, validateClaim } from './assess.ts';
import { StoreConflictError, type ClaimsEvent, type ClaimsStore, type Clock, type IdGenerator, type PolicyPort, type RulesPort } from './ports.ts';
import type {
  ClaimFilter,
  ClaimLine,
  ClaimHistoryEntry,
  LimitOpening,
  ClaimSummary,
  Assessment,
  AssessmentInput,
  Claim,
  NewClaim,
  ClaimClosure,
  DismissalReason,
  ClaimDecision,
  ClaimsRules,
  DeductiblePeriod,
  DeviationReasonCode,
  DecisionEvidence,
  CurrencyCode,
  ISODate,
  LedgerJournal,
  MarketCode,
  MinorUnits,
  PolicySnapshot,
  ReviewRequest,
  DecisionProposal,
  Outcome,
  PayoutOrder,
  PayoutReduction,
  Timestamp,
  InformationItem,
  InformationRecipient,
  InformationRequest,
  ClaimCorrection,
  ClaimData,
  ClaimRevision,
  CorrectableField,
  ClaimAttachment,
  AttachmentKind,
  AttachmentRef,
} from './types.ts';
import { ATTACHMENT_KINDS, CORRECTABLE_FIELDS, INFORMATION_ITEMS } from './types.ts';
import { canonicalJson } from './util.ts';
import { addDays, assertDate, marketDate } from '@petvold/common';
import { MAX_INFORMATION_DAYS, basisCompleteAt, basisStart, daysBetween, dueAction, informationDates, informationMissing } from './information.ts';
import { accounts, type LimitKey } from './ledger.ts';
import { replay, type ReplayResult } from './replay.ts';
import { explainDecision, type DecisionExplanation } from './explain.ts';


export type DomainErrorCode = 'not_found' | 'validation' | 'conflict' | 'forbidden';

export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface DecideCommand {
  /** accept = decide as the assessment proposes; reject = reject the claim. */
  action: 'accept' | 'reject';
  decidedBy: string;
  reason?: string;
  /** Required, with reason, when the decision goes against the proposal (ADR 0018). */
  reasonCode?: DeviationReasonCode;
  /** Whether the caller may decide against the proposal (permission claims:override). */
  mayOverride?: boolean;
  /**
   * The caller's limits for deciding alone (ADR 0019). A payout above the limit in
   * the claim's currency becomes a proposal that someone else must approve.
   * Omitted or null: no limit.
   */
  decisionLimits?: AmountLimits | null;
  /**
   * inputHash from the assessment the handler looked at. If the basis has
   * changed since then (new policy version, another claim decided), the
   * decision is rejected with 'conflict' instead of being made on stale data.
   */
  expectedInputHash?: string;
}

/** Highest payout per currency, in the smallest unit. A currency that is missing has the limit 0. */
export type AmountLimits = Partial<Record<CurrencyCode, MinorUnits>>;

/** The limit in a currency. null or undefined limits mean no limit. */
export function limitIn(limits: AmountLimits | null | undefined, currency: CurrencyCode): number {
  return limits ? (limits[currency] ?? 0) : Number.POSITIVE_INFINITY;
}

/** A handler decision is made at once, or proposed for approval when it exceeds the handler's limit. */
export type DecideResult = { decision: ClaimDecision; proposal?: never } | { proposal: DecisionProposal; decision?: never };

export interface ApproveCommand {
  approvedBy: string;
  /** The approver's limits (ADR 0019). Omitted or null: no limit. */
  approvalLimits?: AmountLimits | null;
}

export interface ReturnProposalCommand {
  returnedBy: string;
  reason: string;
}

export interface ReviewRequestCommand {
  requestedBy: string;
  /** The customer's view, in their own words. */
  statement?: string;
}

export interface InformationRequestCommand {
  recipient: InformationRecipient;
  items: InformationItem[];
  /** What is missing, in the handler's words. */
  note: string;
  /** The last day to answer. Omitted: from the product's claims rules. */
  dueDate?: ISODate;
}

/** New details for a claim (ADR 0036). Fields left out keep their value. */
export interface CorrectionCommand extends Partial<ClaimData> {
  reason: string;
  /** The revision the person corrected. Another revision in between gives 'conflict'. */
  expectedRevision: number;
}

export interface CorrectionResult {
  correction: ClaimCorrection;
  claim: Claim;
  /** A new automated decision, when the latest was automated and the outcome changed. */
  decision: ClaimDecision | null;
}

export interface AttachmentCommand {
  kind: AttachmentKind;
  mediaType: string;
  size: number;
  sha256: string;
  url: string;
  informationRequestId?: string;
  replaces?: string;
}

export interface InformationAnswerCommand {
  /** When the information came in. Omitted: now. Never in the future or before the request. */
  receivedAt?: Timestamp;
  note?: string;
}

/** What the daily run did in a market (ADR 0036, 0037). Ids only, no personal data. */
export interface InformationRunResult {
  market: MarketCode;
  onDate: ISODate;
  dryRun: boolean;
  reminded: string[];
  expired: string[];
}

/**
 * A claim as the API shows it: with its closure, and where it stands against
 * FAL 7 kap. 1 § (ADR 0036). daysSinceBasisComplete counts to now.
 */
export type ClaimView = Claim & {
  revision: number;
  /** A correction reopened the decided claim: it waits for a new decision by a person. */
  reopened?: boolean;
  closure?: ClaimClosure;
  basisCompleteAt?: Timestamp;
  daysSinceBasisComplete?: number;
  informationMissing?: boolean;
};

export interface LimitsView {
  animalId: string;
  policyId: string;
  market: MarketCode;
  currency: CurrencyCode;
  coverage: 'vet_care';
  policyYearStart: ISODate;
  policyYearEnd: ISODate;
  annualLimit: MinorUnits;
  consumed: MinorUnits;
  remaining: MinorUnits;
}

export interface ClaimsServiceDeps {
  policies: PolicyPort;
  rules: RulesPort;
  store: ClaimsStore;
  clock: Clock;
  ids: IdGenerator;
  /** Petvold's version and commit, stored with every decision (ADR 0018). */
  engineVersion?: string;
  /** The claim number's prefix per market, e.g. { SE: 'S' } (ADR 0036). 'S' when a market has none. */
  claimNumberPrefix?: Readonly<Record<string, string>>;
}

/** An assessment together with exactly the input it was made from. */
interface Assessed {
  assessment: Assessment;
  input: AssessmentInput;
  /** The stretch of unbroken cover the claim began in (ADR 0044), for a period it opens. */
  coverKey?: string;
}

/** How a decision came about: the motivation when it deviates, whether a person judged it, and the review it answers. */
interface Motivation {
  reason?: string;
  reasonCode?: DeviationReasonCode;
  deviatesFromProposal: boolean;
  automated: boolean;
  reviewRequestId?: string;
  approvedBy?: string;
  proposalId?: string;
}

/** The rules for a claim without a policy: none of them are used, only the market is checked. */
function noPolicyRules(claim: Claim): ClaimsRules {
  return {
    rulesVersion: 'none',
    market: claim.market,
    vatReimbursable: false,
    nonReimbursableCategories: [],
    diagnosisGroups: {},
    autoSettleMax: 0,
  };
}

/** Outcome and payout of a decision with this action on this assessment. */
function decisionAmounts(assessment: Assessment, action: 'accept' | 'reject'): { outcome: Outcome; payout: MinorUnits } {
  const outcome = action === 'reject' ? 'rejected' : assessment.proposedOutcome;
  return { outcome, payout: outcome === 'rejected' ? 0 : (assessment.calculation?.payout ?? 0) };
}

const COVERAGE = 'vet_care';

/** What is wrong with an attachment's reference into the archive, or null. */
function attachmentProblem(a: { kind: string; mediaType: string; size: number; sha256: string; url: string }): string | null {
  if (!(ATTACHMENT_KINDS as readonly string[]).includes(a.kind)) return `kind is one of ${ATTACHMENT_KINDS.join(', ')}`;
  if (!/^[a-z]+\/[a-z0-9.+-]+$/i.test(a.mediaType ?? '')) return 'mediaType is a media type, e.g. application/pdf';
  if (!Number.isSafeInteger(a.size) || a.size < 1) return 'size is the number of bytes';
  if (!/^[0-9a-f]{64}$/.test(a.sha256 ?? '')) return 'sha256 is 64 lowercase hex digits';
  if (!/^(https:\/\/\S+|urn:[a-z0-9][a-z0-9-]{0,31}:\S+)$/i.test(a.url ?? '')) return 'url is an https address or a URN in the archive';
  return null;
}

const isTimestamp = (v: unknown): v is Timestamp => typeof v === 'string' && !Number.isNaN(Date.parse(v)) && /^\d{4}-\d{2}-\d{2}T/.test(v);

/** An open claim from the old system, as an import gives it (ADR 0049). */
export interface ImportClaimInput {
  policyId: string;
  /** The old system's claim number; it stays the number when it is free. */
  claimNo: string;
  currency: CurrencyCode;
  treatmentFrom: ISODate;
  treatmentTo: ISODate;
  diagnosisCode: string;
  lines: Omit<ClaimLine, 'id'>[];
  kind?: 'life';
  life?: Claim['life'];
  receivedAt: Timestamp;
  /** When the basis was complete in the old system. Omitted: it was not; counted from receivedAt. */
  basisCompleteAt?: Timestamp;
  /** The reserve the old system held, in minor units. 0: none. */
  reserve: MinorUnits;
  attachments?: { kind: AttachmentKind; mediaType: string; size: number; sha256: string; url: string }[];
  source: string;
}

const HISTORY_OUTCOMES: readonly ClaimHistoryEntry['outcome'][] = ['approved', 'partial', 'rejected', 'withdrawn'];
const isDate = (v: unknown): v is ISODate => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isAmount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const problemsOf = (p: Promise<unknown>): Promise<string[]> =>
  p.then(
    () => [],
    (e) => {
      if (e instanceof DomainError) return [e.message];
      throw e;
    },
  );

/** A claim settled in the old system, as an import gives it (ADR 0049). */
export interface ImportHistoryInput {
  policyId: string;
  claimNo: string;
  treatmentFrom: ISODate;
  diagnosisCode: string;
  currency: CurrencyCode;
  claimed: MinorUnits;
  paid: MinorUnits;
  outcome: ClaimHistoryEntry['outcome'];
  decidedOn: ISODate;
  source: string;
}

/** What the old system had paid of the vet care limit of one policy year (ADR 0049). */
export interface ImportLimitInput {
  policyId: string;
  /** The first day of the term: the policy year. */
  policyYearStart: ISODate;
  currency: CurrencyCode;
  amount: MinorUnits;
  source: string;
}

/** A deductible period open in the old system (ADR 0049). */
export interface ImportPeriodInput {
  policyId: string;
  /** The claim of the imported history that opened it. */
  openedBy: string;
  /** A diagnosis group of the product's rules, or '*' for the whole policy year. */
  diagnosisGroup: string;
  validFrom: ISODate;
  /** Exclusive. */
  validTo: ISODate;
  /** The fixed deductible it opened with. */
  fixed?: MinorUnits;
}

/** A policy in the same import's files, not stored yet: its market and terms. */
export interface PolicyFacts {
  market: MarketCode;
  terms: { startDate: ISODate; endDate: ISODate; productVersion: string }[];
}

interface ImportedPolicyDay {
  market: MarketCode;
  animalId?: string;
  currency?: CurrencyCode;
  policyYearStart: ISODate;
  policyYearEnd: ISODate;
  productVersion: string;
  annualLimit?: MinorUnits;
}

function limitKey(animalId: string, policy: PolicySnapshot): LimitKey {
  return { animalId, coverage: COVERAGE, policyYearStart: policy.policyYearStart, currency: policy.currency };
}

/**
 * A clash in the store means someone else got there first, e.g. two concurrent
 * decisions on the same claim. It becomes 'conflict' (409), not an internal error.
 */
async function asConflict<T>(op: Promise<T>): Promise<T> {
  try {
    return await op;
  } catch (e) {
    if (e instanceof StoreConflictError) throw new DomainError('conflict', e.message);
    throw e;
  }
}

/** The claims engine's application service. The only thing the HTTP layer talks to. */
export class ClaimsService {
  constructor(private readonly d: ClaimsServiceDeps) {}

  /**
   * Registers a claim, assesses it and settles it automatically if the rules
   * allow. Without an id or a claim number, the server gives them (ADR 0036);
   * they are given before the assessment, since the claim is part of its input.
   */
  async registerClaim(input: NewClaim): Promise<{ claim: Claim; assessment: Assessment; decision: ClaimDecision | null }> {
    const claim: Claim = { ...input, id: input.id ?? this.d.ids.next('clm'), claimNo: input.claimNo ?? '' };
    try {
      validateClaim(claim);
    } catch (e) {
      throw new DomainError('validation', (e as Error).message);
    }
    const existing = await this.d.store.getClaim(claim.id);
    if (existing) throw new DomainError('conflict', `Claim ${claim.id} already exists`);
    if (input.claimNo === undefined) claim.claimNo = await this.nextClaimNo(claim);
    else if (await this.d.store.claimNoTaken(claim.claimNo)) throw new DomainError('conflict', `Claim number ${claim.claimNo} is already in use`);

    // The claim is assessed before it is stored: the assessment never counts the
    // claim itself, so the result is the same, and a reserve can be booked with it.
    const assessed = await this.assessInternal(claim, undefined, claim.id);
    const { assessment } = assessed;
    const now = this.d.clock.now();
    const reserve = assessment.mode === 'manual' ? this.reserveJournal(claim, assessment, now) : null;
    await asConflict(this.d.store.saveClaim(claim, [{ type: 'claim.registered', occurredAt: now, claim }], reserve ? [reserve] : []));
    const decision =
      assessment.mode === 'auto'
        ? await this.commit(claim, assessed, assessment.proposedOutcome === 'rejected' ? 'reject' : 'accept', 'auto', {
            deviatesFromProposal: false,
            automated: true,
          })
        : null;
    return { claim: { ...claim, revision: 1 }, assessment, decision };
  }

  /**
   * The next free claim number, e.g. S-2026-000123: the prefix for the market,
   * the year the claim was received in the market's time zone, and the series.
   * A number a client already chose is skipped.
   */
  private async nextClaimNo(claim: Claim): Promise<string> {
    const year = Number(marketDate(claim.market, claim.receivedAt).slice(0, 4));
    const prefix = this.d.claimNumberPrefix?.[claim.market] ?? 'S';
    for (;;) {
      const n = await this.d.store.nextClaimNumber(year);
      const claimNo = `${prefix}-${year}-${String(n).padStart(6, '0')}`;
      if (!(await this.d.store.claimNoTaken(claimNo))) return claimNo;
    }
  }

  /** Assesses an existing claim without storing anything. */
  async assessClaim(claimId: string, knownAt?: Timestamp): Promise<Assessment> {
    const claim = await this.requireClaim(claimId);
    return (await this.assessInternal(claim, knownAt, claim.id)).assessment;
  }

  /** The assessment and why the claim needs a claims handler, from the rules in force. Not stored. */
  async assessWithRouting(claimId: string, knownAt?: Timestamp): Promise<Assessment & { routing: Routing }> {
    const claim = await this.requireClaim(claimId);
    const { assessment, input } = await this.assessInternal(claim, knownAt, claim.id);
    return { ...assessment, routing: routingOf(assessment, input.rules.autoSettleMax) };
  }

  /**
   * Pre-approval, e.g. at the clinic's checkout. The claim is not stored and
   * no deductible periods or amounts are reserved.
   */
  async preview(input: NewClaim): Promise<Assessment> {
    // Nothing is stored, so a preview gets no id or claim number of its own.
    const draft: Claim = { ...input, id: input.id ?? 'clm_preview', claimNo: input.claimNo ?? 'preview' };
    try {
      validateClaim(draft);
    } catch (e) {
      throw new DomainError('validation', (e as Error).message);
    }
    return (await this.assessInternal(draft, undefined, undefined)).assessment;
  }

  /**
   * Claims handler decision. If the claim has an open request for human review,
   * this decision is the review and closes the request (ADR 0018). If the payout
   * exceeds the handler's limit, nothing is decided: a proposal is stored for
   * someone else to approve (ADR 0019).
   */
  async decide(claimId: string, cmd: DecideCommand): Promise<DecideResult> {
    const claim = await this.requireClaim(claimId);
    if (await this.d.store.getClosure(claimId)) throw new DomainError('conflict', `Claim ${claimId} is closed and cannot be decided`);
    const assessed = await this.assessInternal(claim, undefined, claim.id);
    const { assessment } = assessed;
    if (cmd.expectedInputHash && cmd.expectedInputHash !== assessment.inputHash) {
      throw new DomainError('conflict', 'The basis has changed since the assessment. Fetch a new assessment and try again.');
    }
    if (cmd.action === 'accept' && assessment.proposedOutcome === 'rejected') {
      throw new DomainError('validation', 'The assessment proposes rejection and cannot be accepted. Reject, or correct the basis.');
    }
    // Rejecting a proposal to approve is a deviation (ADR 0018): it needs the
    // right to override and a motivation that can be followed up.
    const deviates = cmd.action === 'reject' && assessment.proposedOutcome !== 'rejected';
    if (deviates) {
      if (!cmd.mayOverride) throw new DomainError('forbidden', 'Deciding against the proposal requires the permission claims:override');
      if (!cmd.reasonCode || !cmd.reason?.trim()) {
        throw new DomainError('validation', 'Deciding against the proposal requires reasonCode and reason');
      }
    }
    await this.assertNoOpenProposal(claimId);
    await this.assertNoOpenInformationRequest(claimId);
    const motivation = {
      deviatesFromProposal: deviates,
      ...(cmd.reason ? { reason: cmd.reason } : {}),
      ...(deviates && cmd.reasonCode ? { reasonCode: cmd.reasonCode } : {}),
    };
    const { outcome, payout } = decisionAmounts(assessment, cmd.action);
    const limit = limitIn(cmd.decisionLimits, claim.currency);
    if (payout > limit) {
      const now = this.d.clock.now();
      const proposal: DecisionProposal = {
        id: this.d.ids.next('prp'),
        claimId,
        action: cmd.action,
        outcome,
        payout,
        currency: claim.currency,
        inputHash: assessment.inputHash,
        proposedBy: cmd.decidedBy,
        proposedAt: now,
        ...motivation,
        proposerLimit: limit,
        status: 'open',
      };
      await this.d.store.saveProposal(proposal, [{ type: 'claim.decision_proposed', occurredAt: now, proposal }]).catch((e: unknown) => {
        if (e instanceof StoreConflictError) throw new DomainError('conflict', 'The claim already has an open proposal');
        throw e;
      });
      return { proposal };
    }
    const review = await this.openReviewRequest(claimId);
    return {
      decision: await this.commit(claim, assessed, cmd.action, cmd.decidedBy, {
        ...motivation,
        automated: false,
        ...(review ? { reviewRequestId: review.id } : {}),
      }),
    };
  }

  /**
   * Approves an open proposal (ADR 0019): someone other than the proposer,
   * within the approver's limit, on exactly the basis the proposal was made on.
   * The approval becomes the decision, booked as usual.
   */
  async approveProposal(claimId: string, proposalId: string, cmd: ApproveCommand): Promise<ClaimDecision> {
    const claim = await this.requireClaim(claimId);
    const p = await this.requireOpenProposal(claimId, proposalId);
    if (cmd.approvedBy === p.proposedBy) throw new DomainError('forbidden', 'The proposer cannot approve their own proposal (four eyes)');
    if (p.payout > limitIn(cmd.approvalLimits, p.currency)) {
      throw new DomainError('forbidden', 'The payout exceeds the approver\'s limit');
    }
    const assessed = await this.assessInternal(claim, undefined, claim.id);
    if (assessed.assessment.inputHash !== p.inputHash) {
      throw new DomainError('conflict', 'The basis has changed since the proposal. Return it and make a new decision.');
    }
    const review = await this.openReviewRequest(claimId);
    return this.commit(claim, assessed, p.action, p.proposedBy, {
      deviatesFromProposal: p.deviatesFromProposal,
      ...(p.reason ? { reason: p.reason } : {}),
      ...(p.reasonCode ? { reasonCode: p.reasonCode } : {}),
      automated: false,
      ...(review ? { reviewRequestId: review.id } : {}),
      approvedBy: cmd.approvedBy,
      proposalId: p.id,
    });
  }

  /** Sends an open proposal back without a decision (ADR 0019). */
  async returnProposal(claimId: string, proposalId: string, cmd: ReturnProposalCommand): Promise<DecisionProposal> {
    const p = await this.requireOpenProposal(claimId, proposalId);
    const reason = cmd.reason.trim();
    if (!reason) throw new DomainError('validation', 'A returned proposal needs a reason');
    const now = this.d.clock.now();
    const returned: DecisionProposal = { ...p, status: 'returned', closedBy: cmd.returnedBy, closedAt: now, returnReason: reason };
    await this.d.store
      .returnProposal(p.id, cmd.returnedBy, now, reason, [{ type: 'claim.proposal_returned', occurredAt: now, proposal: returned }])
      .catch((e: unknown) => {
        if (e instanceof StoreConflictError) throw new DomainError('conflict', 'The proposal is no longer open');
        throw e;
      });
    return returned;
  }

  async getProposals(claimId: string): Promise<DecisionProposal[]> {
    await this.requireClaim(claimId);
    return this.d.store.getProposals(claimId);
  }

  /**
   * Reassessment, e.g. after a retroactive policy change. Creates a new decision
   * if the basis has changed; the ledger books only the difference. The new
   * decision follows the proposal without anyone judging it, so it is automated,
   * and it does not close an open review request.
   */
  async reassess(claimId: string, decidedBy: string, reason: string): Promise<ClaimDecision | null> {
    const claim = await this.requireClaim(claimId);
    const prev = await this.latestDecision(claimId);
    if (!prev) throw new DomainError('conflict', 'The claim has no decision to reassess');
    // A corrected claim waiting for a person is not decided by the machine meanwhile.
    if (await this.isReopened(claimId)) return null;
    const assessed = await this.assessInternal(claim, undefined, claim.id);
    if (assessed.assessment.inputHash === prev.assessment.inputHash) return null;
    const action = assessed.assessment.proposedOutcome === 'rejected' ? 'reject' : 'accept';
    return this.commit(claim, assessed, action, decidedBy, { reason, deviatesFromProposal: false, automated: true });
  }

  /**
   * After a change of the policy, e.g. a cancellation back in time (ADR 0029):
   * reassesses every claim whose latest decision was made on one of the
   * superseded versions. A claim whose basis did not change gets no new
   * decision. Safe to run twice for the same versions.
   */
  async reassessForPolicyChange(policyVersionIds: string[], reason: string, decidedBy: string): Promise<{ claimId: string; decision: ClaimDecision | null }[]> {
    const out: { claimId: string; decision: ClaimDecision | null }[] = [];
    for (const claimId of await this.d.store.claimsDecidedOnPolicyVersions(policyVersionIds)) {
      out.push({ claimId, decision: await this.reassess(claimId, decidedBy, reason) });
    }
    return out;
  }

  /** For retention (ADR 0028): whether a claim on the policy treated in [from, to) is still open, and the latest activity. */
  claimActivity(policyId: string, from: ISODate, to: ISODate): Promise<{ open: boolean; lastAt?: Timestamp }> {
    return this.d.store.claimActivity(policyId, from, to);
  }

  /** Claims for a list or a work queue, e.g. those awaiting a handler's decision. */
  listClaims(filter: ClaimFilter = {}): Promise<ClaimSummary[]> {
    return this.d.store.listClaims(filter);
  }

  /**
   * The claim, with its closure when it was withdrawn or dismissed, and when
   * its basis was complete (ADR 0036).
   */
  // -------------------------------------------------------------------------
  // Import from the old system (ADR 0049, I3): history and opening balances,
  // never decisions. Each check plans the same as the import, without storing.

  async checkHistoryImport(input: ImportHistoryInput, inFiles?: PolicyFacts): Promise<string[]> {
    return problemsOf(this.planHistory(input, 'check', inFiles));
  }

  /** Stores a claim settled in the old system as history on the animal and the policy (ADR 0049). */
  async importHistory(input: ImportHistoryInput, by: string): Promise<ClaimHistoryEntry> {
    const entry = await this.planHistory(input, by);
    await asConflict(this.d.store.importHistory(entry));
    return entry;
  }

  async claimHistory(filter: { animalId?: string; policyId?: string }): Promise<ClaimHistoryEntry[]> {
    return this.d.store.claimHistory(filter);
  }

  /** An entry of the imported claim history (ADR 0049), or null. */
  historyEntry(id: string): Promise<ClaimHistoryEntry | null> {
    return this.d.store.historyEntry(id);
  }

  /** An imported opening balance of a limit (ADR 0049), or null. */
  limitOpening(id: string): Promise<LimitOpening | null> {
    return this.d.store.limitOpening(id);
  }

  /** The reserve a claim holds now, in its currency: what the reserve journals booked and a decision has not released. */
  async openReserve(claimId: string): Promise<{ currency: CurrencyCode; amount: MinorUnits } | null> {
    const claim = await this.d.store.getClaim(claimId);
    if (!claim) return null;
    return { currency: claim.currency, amount: -(await this.d.store.getBalance(accounts.claimReserve(claim.currency, claim.id))) };
  }

  async checkLimitImport(input: ImportLimitInput, inFiles?: PolicyFacts): Promise<string[]> {
    return problemsOf(this.planLimit(input, 'check', inFiles));
  }

  /** Stores what the old system had paid of a policy year's annual limit, as its opening balance (ADR 0049). */
  async importLimit(input: ImportLimitInput, by: string): Promise<LimitOpening> {
    const opening = await this.planLimit(input, by);
    await asConflict(this.d.store.addLimitOpening(opening));
    return opening;
  }

  /** `inFiles`: the policy, or the claim that opened the period, is in the same import's files and not stored yet. */
  async checkPeriodImport(input: ImportPeriodInput, inFiles: { policy?: PolicyFacts; opener?: boolean } = {}): Promise<string[]> {
    return problemsOf(this.planPeriod(input, inFiles));
  }

  /** Stores a deductible period open in the old system, opened by a claim of the imported history (ADR 0049). */
  async importPeriod(input: ImportPeriodInput): Promise<DeductiblePeriod> {
    const period = await this.planPeriod(input);
    await asConflict(this.d.store.importDeductiblePeriod(period));
    return period;
  }

  async checkClaimImport(input: ImportClaimInput, inFiles?: PolicyFacts): Promise<string[]> {
    return problemsOf(this.planClaim(input, 'check', inFiles));
  }

  /**
   * Stores an open claim from the old system (ADR 0049): with the channel
   * `import`, its old number when it is free, its reserve and its attachments,
   * in one transaction. It is not assessed and tells no one: the first decision
   * is always a person's, and the time to pay counts from when its basis was
   * complete in the old system.
   */
  async importClaim(input: ImportClaimInput, by: string): Promise<Claim> {
    const { claim, journals, attachments } = await this.planClaim(input, by);
    if (input.claimNo && claim.claimNo !== input.claimNo.trim()) claim.claimNo = await this.nextClaimNo(claim);
    await asConflict(this.d.store.importClaim(claim, journals, attachments));
    return claim;
  }

  private async planClaim(input: ImportClaimInput, by: string, inFiles?: PolicyFacts): Promise<{ claim: Claim; journals: LedgerJournal[]; attachments: ClaimAttachment[] }> {
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    const now = this.d.clock.now();
    if (!input.claimNo?.trim()) fail('claimNo is required');
    if (!isTimestamp(input.receivedAt) || input.receivedAt > now) fail('receivedAt is a time, not in the future');
    if (input.basisCompleteAt !== undefined && (!isTimestamp(input.basisCompleteAt) || input.basisCompleteAt < input.receivedAt || input.basisCompleteAt > now)) {
      fail('basisCompleteAt is a time from receivedAt until now');
    }
    if (!isAmount(input.reserve)) fail('reserve is a whole amount in minor units');
    const policy = await this.importedPolicyOn(input.policyId, input.treatmentFrom, inFiles);
    if (!policy) return fail(`The policy ${input.policyId} did not apply on ${input.treatmentFrom}`);
    if (policy.currency && policy.currency !== input.currency) fail(`The policy is in ${policy.currency}, not ${input.currency}`);
    const id = this.d.ids.next('clm');
    const oldNo = input.claimNo.trim();
    const claim: Claim = {
      id,
      // The old number when it is free; else importClaim gives the next in the series (ADR 0049).
      claimNo: (await this.d.store.claimNoTaken(oldNo)) ? '' : oldNo,
      policyId: input.policyId,
      animalId: policy.animalId ?? 'ani_unknown',
      market: policy.market,
      currency: input.currency,
      channel: 'import',
      treatmentFrom: input.treatmentFrom,
      treatmentTo: input.treatmentTo,
      diagnosisCode: input.diagnosisCode,
      lines: input.lines.map((l, i) => ({ ...l, id: `l${i + 1}` })),
      ...(input.kind ? { kind: input.kind } : {}),
      ...(input.life ? { life: input.life } : {}),
      receivedAt: input.receivedAt,
      imported: { source: input.source, claimNo: oldNo, ...(input.basisCompleteAt ? { basisCompleteAt: input.basisCompleteAt } : {}) },
    };
    try {
      validateClaim({ ...claim, claimNo: claim.claimNo || oldNo });
    } catch (e) {
      fail((e as Error).message);
    }
    const attachments = (input.attachments ?? []).map((a, i) => {
      const problem = attachmentProblem(a);
      if (problem) fail(`attachment ${i + 1}: ${problem}`);
      return { id: this.d.ids.next('att'), claimId: id, kind: a.kind, mediaType: a.mediaType.toLowerCase(), size: a.size, sha256: a.sha256, url: a.url, addedBy: by, addedAt: now };
    });
    // The reserve the old system held for it, released by the first decision as any other.
    const journals: LedgerJournal[] =
      input.reserve > 0
        ? [
            {
              id: this.d.ids.next('jrn'),
              sourceType: 'claim_reserve',
              sourceId: id,
              claimId: id,
              currency: input.currency,
              bookedAt: now,
              lines: [
                { account: accounts.reserveExpense(input.currency, id), amount: input.reserve },
                { account: accounts.claimReserve(input.currency, id), amount: -input.reserve },
              ],
            },
          ]
        : [];
    return { claim, journals, attachments };
  }

  /** The policy on a day: as the policy module has it, or as the import's files give it. */
  private async importedPolicyOn(policyId: string, onDate: ISODate, inFiles?: PolicyFacts): Promise<ImportedPolicyDay | null> {
    if (inFiles) {
      const t = inFiles.terms.find((x) => x.startDate <= onDate && onDate < x.endDate);
      return t ? { market: inFiles.market, policyYearStart: t.startDate, policyYearEnd: t.endDate, productVersion: t.productVersion } : null;
    }
    const p = await this.d.policies.getPolicyAt(policyId, onDate);
    return p ? { market: p.market, animalId: p.animalId, currency: p.currency, policyYearStart: p.policyYearStart, policyYearEnd: p.policyYearEnd, productVersion: p.productVersion, ...(p.vetCare ? { annualLimit: p.vetCare.annualLimit } : {}) } : null;
  }

  private async planHistory(input: ImportHistoryInput, by: string, inFiles?: PolicyFacts): Promise<ClaimHistoryEntry> {
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    if (!isDate(input.treatmentFrom) || !isDate(input.decidedOn) || input.decidedOn < input.treatmentFrom) fail('treatmentFrom and decidedOn are dates, decidedOn not before treatmentFrom');
    if (!input.claimNo?.trim()) fail('claimNo is required');
    if (!isAmount(input.claimed) || !isAmount(input.paid) || input.paid > input.claimed) fail('claimed and paid are whole amounts in minor units, paid at most claimed');
    if ((input.outcome === 'rejected' || input.outcome === 'withdrawn') && input.paid !== 0) fail(`A claim ${input.outcome} has nothing paid`);
    if (!HISTORY_OUTCOMES.includes(input.outcome)) fail(`outcome is one of ${HISTORY_OUTCOMES.join(', ')}`);
    const policy = await this.importedPolicyOn(input.policyId, input.treatmentFrom, inFiles);
    if (!policy) return fail(`The policy ${input.policyId} did not apply on ${input.treatmentFrom}`);
    if (policy.currency && policy.currency !== input.currency) fail(`The policy is in ${policy.currency}, not ${input.currency}`);
    return {
      id: this.d.ids.next('chx'),
      market: policy.market,
      policyId: input.policyId,
      animalId: policy.animalId ?? '',
      claimNo: input.claimNo.trim(),
      treatmentFrom: input.treatmentFrom,
      diagnosisCode: input.diagnosisCode,
      currency: input.currency,
      claimed: input.claimed,
      paid: input.paid,
      outcome: input.outcome,
      decidedOn: input.decidedOn,
      source: input.source,
      importedBy: by,
      importedAt: this.d.clock.now(),
    };
  }

  private async planLimit(input: ImportLimitInput, by: string, inFiles?: PolicyFacts): Promise<LimitOpening> {
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    if (!isDate(input.policyYearStart)) fail('policyYearStart is a date');
    if (!isAmount(input.amount) || input.amount === 0) fail('amount is a whole amount in minor units above 0');
    const policy = await this.importedPolicyOn(input.policyId, input.policyYearStart, inFiles);
    if (!policy || policy.policyYearStart !== input.policyYearStart) return fail(`${input.policyYearStart} is not the first day of a term of the policy ${input.policyId}`);
    if (policy.currency && policy.currency !== input.currency) fail(`The policy is in ${policy.currency}, not ${input.currency}`);
    if (policy.annualLimit !== undefined && input.amount > policy.annualLimit) fail(`amount is more than the annual limit ${policy.annualLimit}`);
    return {
      id: this.d.ids.next('lop'),
      limit: { animalId: policy.animalId ?? '', coverage: COVERAGE, policyYearStart: input.policyYearStart, currency: input.currency },
      policyId: input.policyId,
      amount: input.amount,
      source: input.source,
      importedBy: by,
      importedAt: this.d.clock.now(),
    };
  }

  private async planPeriod(input: ImportPeriodInput, inFiles: { policy?: PolicyFacts; opener?: boolean } = {}): Promise<DeductiblePeriod> {
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    if (!isDate(input.validFrom) || !isDate(input.validTo) || input.validTo <= input.validFrom) fail('validFrom and validTo are dates, validTo after validFrom');
    if (input.fixed !== undefined && !isAmount(input.fixed)) fail('fixed is a whole amount in minor units');
    const last = addDays(input.validTo, -1);
    const policy = (await this.importedPolicyOn(input.policyId, input.validFrom, inFiles.policy)) ?? (await this.importedPolicyOn(input.policyId, last, inFiles.policy));
    if (!policy) return fail(`The policy ${input.policyId} applies on neither ${input.validFrom} nor ${last}`);
    if (input.diagnosisGroup !== '*') {
      const rules = await this.d.rules.getRules(policy.productVersion, policy.policyYearStart);
      if (rules && !Object.values(rules.diagnosisGroups).includes(input.diagnosisGroup)) fail(`${policy.productVersion} has no diagnosis group '${input.diagnosisGroup}'`);
    }
    let animalId = policy.animalId ?? '';
    if (!inFiles.opener) {
      const opener = await this.d.store.historyEntry(input.openedBy);
      if (!opener) return fail(`The claim ${input.openedBy} that opened the period is not in the claim history`);
      if (opener.policyId !== input.policyId) fail(`The claim ${opener.claimNo} that opened the period is on another policy`);
      animalId = opener.animalId;
    }
    // The stretch of unbroken cover the period belongs to (ADR 0044), as a period opened here would have it.
    const coverStart = !inFiles.policy && this.d.policies.coverStart ? await this.d.policies.coverStart(input.policyId, input.validFrom) : null;
    return {
      id: this.d.ids.next('dp'),
      animalId,
      diagnosisGroup: input.diagnosisGroup,
      validFrom: input.validFrom,
      validTo: input.validTo,
      openedByClaimId: input.openedBy,
      ...(coverStart ? { coverKey: `${input.policyId}@${coverStart}` } : {}),
      ...(input.fixed !== undefined ? { fixed: input.fixed } : {}),
    };
  }

  async getClaim(claimId: string): Promise<ClaimView> {
    const claim = await this.requireClaim(claimId);
    const closure = await this.d.store.getClosure(claimId);
    const requests = await this.d.store.getInformationRequests(claimId);
    const complete = basisCompleteAt(basisStart(claim), requests);
    const reopened = await this.isReopened(claimId);
    return {
      ...claim,
      revision: claim.revision ?? 1,
      ...(reopened ? { reopened: true } : {}),
      ...(closure ? { closure } : {}),
      ...(complete ? { basisCompleteAt: complete, daysSinceBasisComplete: daysBetween(complete, this.d.clock.now()) } : {}),
      ...(informationMissing(requests) ? { informationMissing: true } : {}),
    };
  }

  /**
   * Corrects the claim's details (ADR 0036): the claim gets a new revision, and
   * earlier ones are kept. Policy, animal, market and currency cannot change.
   * After a decision:
   * - by a person: the claim is reopened and waits for a new decision by a person
   * - automated: it is assessed again. Same outcome and payout: the decision
   *   stands. Another outcome within the rules for automatic settlement: a new
   *   automated decision books the difference. Otherwise it is reopened.
   * Not on a closed claim or one with an open proposal.
   */
  async correctClaim(claimId: string, cmd: CorrectionCommand, by: string): Promise<CorrectionResult> {
    const claim = await this.requireClaim(claimId);
    const reason = (cmd.reason ?? '').trim();
    if (!reason) throw new DomainError('validation', 'A reason is required');
    if (!Number.isInteger(cmd.expectedRevision) || cmd.expectedRevision < 1) throw new DomainError('validation', 'expectedRevision is the revision corrected');
    for (const k of Object.keys(cmd)) {
      if (k !== 'reason' && k !== 'expectedRevision' && !CORRECTABLE_FIELDS.includes(k as CorrectableField)) {
        throw new DomainError('validation', `${k} cannot be corrected: dismiss the claim and register it anew`);
      }
    }
    if (await this.d.store.getClosure(claimId)) throw new DomainError('conflict', `Claim ${claimId} is closed`);
    await this.assertNoOpenProposal(claimId);
    const current = claim.revision ?? 1;
    if (cmd.expectedRevision !== current) throw new DomainError('conflict', `The claim is at revision ${current}, not ${cmd.expectedRevision}. Fetch it and try again.`);

    const data: ClaimData = {
      channel: cmd.channel ?? claim.channel,
      treatmentFrom: cmd.treatmentFrom ?? claim.treatmentFrom,
      treatmentTo: cmd.treatmentTo ?? claim.treatmentTo,
      diagnosisCode: cmd.diagnosisCode ?? claim.diagnosisCode,
      lines: cmd.lines ?? claim.lines,
    };
    // An imported claim stays imported, and no other claim becomes one (ADR 0049).
    if ((data.channel === 'import') !== (claim.channel === 'import')) throw new DomainError('validation', 'The channel import is only for a claim from the old system, and stays on it');
    const fields = CORRECTABLE_FIELDS.filter((f) => canonicalJson(data[f]) !== canonicalJson(claim[f]));
    if (!fields.length) throw new DomainError('validation', 'The correction changes nothing');
    const next: Claim = { ...claim, ...data, revision: current + 1 };
    try {
      validateClaim(next);
    } catch (e) {
      throw new DomainError('validation', (e as Error).message);
    }

    // What happens to the decision. A new automated one is made right after the
    // correction is stored. Should that fail, a reassessment makes it later.
    const latest = await this.latestDecision(claimId);
    let reopens = false;
    let redecide: Assessed | null = null;
    if (latest && !latest.automated) reopens = true;
    else if (latest) {
      const assessed = await this.assessInternal(next, undefined, claim.id);
      const action = assessed.assessment.proposedOutcome === 'rejected' ? 'reject' : 'accept';
      const { outcome, payout } = decisionAmounts(assessed.assessment, action);
      if (assessed.assessment.mode === 'manual') reopens = true;
      else if (outcome !== latest.outcome || payout !== latest.payout) redecide = assessed;
    }
    const now = this.d.clock.now();
    const correction: ClaimCorrection = { id: this.d.ids.next('cor'), claimId, revision: current + 1, fields, reason, correctedBy: by, correctedAt: now, reopens };
    await asConflict(this.d.store.correctClaim(correction, data, [{ type: 'claim.corrected', occurredAt: now, correction }]));
    const decision = redecide
      ? await this.commit(next, redecide, redecide.assessment.proposedOutcome === 'rejected' ? 'reject' : 'accept', 'auto', {
          reason,
          deviatesFromProposal: false,
          automated: true,
        })
      : null;
    return { correction, claim: next, decision };
  }

  /**
   * Adds a document to the claim as a reference to the insurer's archive (ADR
   * 0036). It never changes; a new one may replace it. Not on a closed claim.
   */
  async addAttachment(claimId: string, cmd: AttachmentCommand, by: string): Promise<ClaimAttachment> {
    await this.requireClaim(claimId);
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    const problem = attachmentProblem(cmd);
    if (problem) fail(problem);
    if (await this.d.store.getClosure(claimId)) throw new DomainError('conflict', `Claim ${claimId} is closed`);
    const existing = await this.d.store.getAttachments(claimId);
    if (cmd.replaces !== undefined) {
      if (!existing.some((a) => a.id === cmd.replaces)) fail(`Attachment ${cmd.replaces} is not on the claim`);
      if (existing.some((a) => a.replaces === cmd.replaces)) throw new DomainError('conflict', `Attachment ${cmd.replaces} is replaced already`);
    }
    if (cmd.informationRequestId !== undefined && !(await this.d.store.getInformationRequests(claimId)).some((r) => r.id === cmd.informationRequestId)) {
      fail(`Request ${cmd.informationRequestId} is not on the claim`);
    }
    const now = this.d.clock.now();
    const attachment: ClaimAttachment = {
      id: this.d.ids.next('att'),
      claimId,
      kind: cmd.kind,
      mediaType: cmd.mediaType.toLowerCase(),
      size: cmd.size,
      sha256: cmd.sha256,
      url: cmd.url,
      ...(cmd.informationRequestId ? { informationRequestId: cmd.informationRequestId } : {}),
      ...(cmd.replaces ? { replaces: cmd.replaces } : {}),
      addedBy: by,
      addedAt: now,
    };
    await asConflict(this.d.store.saveAttachment(attachment, [{ type: 'claim.attachment_added', occurredAt: now, attachment }]));
    return attachment;
  }

  async getAttachments(claimId: string): Promise<ClaimAttachment[]> {
    await this.requireClaim(claimId);
    return this.d.store.getAttachments(claimId);
  }

  /** The attachments in force, not replaced, as a decision's evidence names them. */
  private async attachmentsInForce(claimId: string): Promise<AttachmentRef[]> {
    const all = await this.d.store.getAttachments(claimId);
    const replaced = new Set(all.flatMap((a) => (a.replaces ? [a.replaces] : [])));
    return all.filter((a) => !replaced.has(a.id)).map((a) => ({ id: a.id, sha256: a.sha256 }));
  }

  /** The claim's revisions, oldest first (ADR 0036). */
  async getRevisions(claimId: string): Promise<ClaimRevision[]> {
    await this.requireClaim(claimId);
    return this.d.store.getRevisions(claimId);
  }

  /** A correction after the latest decision reopened the claim for a person (ADR 0036). */
  private async isReopened(claimId: string): Promise<boolean> {
    const latest = await this.latestDecision(claimId);
    if (!latest) return false;
    const decidedOn = latest.claimRevision ?? 1;
    return (await this.d.store.getRevisions(claimId)).some((r) => r.revision > decidedOn && r.correction?.reopens);
  }

  /**
   * Asks the customer or the clinic for more information (ADR 0036). The claim
   * waits until it is answered, cancelled or expires. Not on a closed claim or
   * one with an open proposal, and one open request per recipient.
   */
  async requestInformation(claimId: string, cmd: InformationRequestCommand, by: string): Promise<InformationRequest> {
    const claim = await this.requireClaim(claimId);
    const fail = (m: string): never => {
      throw new DomainError('validation', m);
    };
    if (cmd.recipient !== 'customer' && cmd.recipient !== 'clinic') fail('recipient is customer or clinic');
    const items = [...new Set(cmd.items ?? [])];
    if (!items.length || items.some((i) => !INFORMATION_ITEMS.includes(i))) fail(`items lists one or more of ${INFORMATION_ITEMS.join(', ')}`);
    const note = (cmd.note ?? '').trim();
    if (!note) fail('A note says what is missing');
    if (await this.d.store.getClosure(claimId)) throw new DomainError('conflict', `Claim ${claimId} is closed`);
    await this.assertNoOpenProposal(claimId);
    const now = this.d.clock.now();
    const today = marketDate(claim.market, now);
    if (cmd.dueDate !== undefined) {
      try {
        assertDate(cmd.dueDate, 'dueDate');
      } catch (e) {
        fail((e as Error).message);
      }
      if (cmd.dueDate <= today) fail('dueDate is after today');
      if (cmd.dueDate > addDays(today, MAX_INFORMATION_DAYS)) fail(`dueDate is at most ${MAX_INFORMATION_DAYS} days ahead`);
    }
    const rules = await this.informationRules(claim);
    const request: InformationRequest = {
      id: this.d.ids.next('inf'),
      claimId,
      recipient: cmd.recipient,
      items,
      note,
      ...informationDates(today, rules?.informationRequest, cmd.dueDate),
      rulesVersion: rules?.rulesVersion ?? 'default',
      requestedBy: by,
      requestedAt: now,
      status: 'open',
    };
    await this.d.store.saveInformationRequest(request, [{ type: 'claim.information_requested', occurredAt: now, request }]).catch((e: unknown) => {
      if (e instanceof StoreConflictError) {
        throw new DomainError('conflict', e.reason === 'information_open' ? `The claim already has an open request to the ${cmd.recipient}` : e.message);
      }
      throw e;
    });
    return request;
  }

  /**
   * The information came in (ADR 0036): closes the request, and the claim goes
   * back to the queue. Also after the due date, since a late answer still
   * completes the basis.
   */
  async answerInformationRequest(claimId: string, requestId: string, cmd: InformationAnswerCommand, by: string): Promise<InformationRequest> {
    const r = await this.requireInformationRequest(claimId, requestId);
    if (r.status !== 'open' && r.status !== 'expired') throw new DomainError('conflict', `Request ${requestId} is ${r.status}`);
    const now = this.d.clock.now();
    if (cmd.receivedAt !== undefined && Number.isNaN(Date.parse(cmd.receivedAt))) throw new DomainError('validation', 'receivedAt is not a point in time');
    const receivedAt = cmd.receivedAt === undefined ? now : new Date(cmd.receivedAt).toISOString();
    if (receivedAt > now) throw new DomainError('validation', 'receivedAt is not in the future');
    if (receivedAt < r.requestedAt) throw new DomainError('validation', 'receivedAt is not before the request');
    const note = cmd.note?.trim();
    const next: InformationRequest = { ...r, status: 'answered', receivedAt, closedBy: by, closedAt: now, ...(note ? { closingNote: note } : {}) };
    return this.updateInformation(next, ['open', 'expired'], 'claim.information_received', now);
  }

  /** The request is no longer needed, e.g. the handler got the information another way. */
  async cancelInformationRequest(claimId: string, requestId: string, cmd: { reason: string }, by: string): Promise<InformationRequest> {
    const r = await this.requireInformationRequest(claimId, requestId);
    const reason = (cmd.reason ?? '').trim();
    if (!reason) throw new DomainError('validation', 'A reason is required');
    if (r.status !== 'open') throw new DomainError('conflict', `Request ${requestId} is ${r.status}`);
    const now = this.d.clock.now();
    return this.updateInformation({ ...r, status: 'cancelled', closedBy: by, closedAt: now, closingNote: reason }, ['open'], 'claim.information_cancelled', now);
  }

  async getInformationRequests(claimId: string): Promise<InformationRequest[]> {
    await this.requireClaim(claimId);
    return this.d.store.getInformationRequests(claimId);
  }

  /**
   * The daily run for a market (ADR 0036, 0037): reminds open requests on their
   * reminder day, and lets those past their due date expire. An expired request
   * never rejects the claim; it goes back to a handler. Safe to run twice: a
   * request another server already handled is skipped.
   */
  async informationRequestRun(cmd: { market: MarketCode; onDate: ISODate; dryRun?: boolean }, by: string): Promise<InformationRunResult> {
    const dryRun = cmd.dryRun ?? false;
    const out: InformationRunResult = { market: cmd.market, onDate: cmd.onDate, dryRun, reminded: [], expired: [] };
    for (const r of await this.d.store.informationRequestsDue(cmd.market, cmd.onDate)) {
      const action = dueAction(r, cmd.onDate);
      if (!action) continue;
      if (dryRun) {
        (action === 'remind' ? out.reminded : out.expired).push(r.id);
        continue;
      }
      const now = this.d.clock.now();
      try {
        if (action === 'remind') {
          await this.d.store.updateInformationRequest({ ...r, remindedAt: now }, { statuses: ['open'], notReminded: true }, [
            { type: 'claim.information_reminded', occurredAt: now, request: { ...r, remindedAt: now } },
          ]);
          out.reminded.push(r.id);
        } else {
          const next: InformationRequest = { ...r, status: 'expired', closedBy: by, closedAt: now };
          await this.d.store.updateInformationRequest(next, { statuses: ['open'] }, [{ type: 'claim.information_expired', occurredAt: now, request: next }]);
          out.expired.push(r.id);
        }
      } catch (e) {
        if (!(e instanceof StoreConflictError)) throw e;
      }
    }
    return out;
  }

  private async updateInformation(
    next: InformationRequest,
    from: InformationRequest['status'][],
    type: 'claim.information_received' | 'claim.information_cancelled',
    now: Timestamp,
  ): Promise<InformationRequest> {
    await asConflict(this.d.store.updateInformationRequest(next, { statuses: from }, [{ type, occurredAt: now, request: next }]));
    return next;
  }

  private async requireInformationRequest(claimId: string, requestId: string): Promise<InformationRequest> {
    await this.requireClaim(claimId);
    const r = (await this.d.store.getInformationRequests(claimId)).find((x) => x.id === requestId);
    if (!r) throw new DomainError('not_found', `Request ${requestId} does not exist`);
    return r;
  }

  /** The claims rules for the claim's policy, for the days of a request. null without a policy or rules: the defaults apply. */
  private async informationRules(claim: Claim): Promise<ClaimsRules | null> {
    const policy = await this.d.policies.getPolicyAt(claim.policyId, claim.treatmentFrom);
    return policy ? this.d.rules.getRules(policy.productVersion, claim.treatmentFrom) : null;
  }

  private async assertNoOpenInformationRequest(claimId: string): Promise<void> {
    if ((await this.d.store.getInformationRequests(claimId)).some((r) => r.status === 'open')) {
      throw new DomainError('conflict', 'The claim awaits information: register the answer or cancel the request first');
    }
  }

  /** The customer withdraws the claim before it is decided (ADR 0036). */
  async withdraw(claimId: string, cmd: { reason: string }, by: string): Promise<ClaimClosure> {
    return this.close(claimId, { kind: 'withdrawn', reason: cmd.reason }, by);
  }

  /**
   * The claim is dismissed before it is decided, e.g. as a duplicate (ADR 0036).
   * Not a rejection: no decision, explanation or review.
   */
  async dismiss(claimId: string, cmd: { reasonCode: DismissalReason; reason: string; duplicateOf?: string }, by: string): Promise<ClaimClosure> {
    if (cmd.reasonCode === 'duplicate') {
      if (!cmd.duplicateOf) throw new DomainError('validation', 'A duplicate names the claim it duplicates (duplicateOf)');
      if (cmd.duplicateOf === claimId) throw new DomainError('validation', 'A claim cannot duplicate itself');
      if (!(await this.d.store.getClaim(cmd.duplicateOf))) throw new DomainError('validation', `Claim ${cmd.duplicateOf} does not exist`);
    } else if (cmd.duplicateOf) {
      throw new DomainError('validation', 'duplicateOf is only for reasonCode duplicate');
    }
    return this.close(claimId, { kind: 'dismissed', reasonCode: cmd.reasonCode, reason: cmd.reason, ...(cmd.duplicateOf ? { duplicateOf: cmd.duplicateOf } : {}) }, by);
  }

  /**
   * Closes a claim without a decision: open proposals go back with the reason,
   * and the reserve is released, in one transaction. Nothing of the limit is
   * consumed and no deductible period opens.
   */
  private async close(claimId: string, what: Pick<ClaimClosure, 'kind' | 'reasonCode' | 'reason' | 'duplicateOf'>, by: string): Promise<ClaimClosure> {
    const claim = await this.requireClaim(claimId);
    const reason = what.reason.trim();
    if (!reason) throw new DomainError('validation', 'A reason is required');
    if (await this.d.store.getClosure(claimId)) throw new DomainError('conflict', `Claim ${claimId} is closed already`);
    if ((await this.d.store.getDecisions(claimId)).length) throw new DomainError('conflict', `Claim ${claimId} has a decision: correct or reassess it instead`);
    const now = this.d.clock.now();
    const closure: ClaimClosure = { id: this.d.ids.next('cls'), claimId, ...what, reason, closedBy: by, closedAt: now };
    const journals: LedgerJournal[] = [];
    const reserved = -(await this.d.store.getBalance(accounts.claimReserve(claim.currency, claim.id)));
    if (reserved !== 0) {
      journals.push({
        id: this.d.ids.next('jrn'),
        sourceType: 'claim_reserve',
        sourceId: closure.id,
        claimId,
        currency: claim.currency,
        bookedAt: now,
        lines: [
          { account: accounts.claimReserve(claim.currency, claim.id), amount: reserved },
          { account: accounts.reserveExpense(claim.currency, claim.id), amount: -reserved },
        ],
      });
    }
    const returned = (await this.d.store.getProposals(claimId))
      .filter((p) => p.status === 'open')
      .map((p): ClaimsEvent => ({ type: 'claim.proposal_returned', occurredAt: now, proposal: { ...p, status: 'returned', closedBy: by, closedAt: now, returnReason: reason } }));
    const cancelled = (await this.d.store.getInformationRequests(claimId))
      .filter((r) => r.status === 'open')
      .map((r): ClaimsEvent => ({ type: 'claim.information_cancelled', occurredAt: now, request: { ...r, status: 'cancelled', closedBy: by, closedAt: now, closingNote: reason } }));
    await asConflict(this.d.store.closeClaim(closure, [...returned, ...cancelled, { type: closure.kind === 'withdrawn' ? 'claim.withdrawn' : 'claim.dismissed', occurredAt: now, closure }], journals));
    return closure;
  }

  async getDecisions(claimId: string): Promise<ClaimDecision[]> {
    await this.requireClaim(claimId);
    return this.d.store.getDecisions(claimId);
  }

  /** The evidence for a decision (ADR 0018). */
  async getEvidence(claimId: string, seq: number): Promise<DecisionEvidence> {
    return (await this.decisionWithEvidence(claimId, seq)).evidence;
  }

  /** Recalculates a stored decision from its evidence and compares (ADR 0018). Stores nothing. */
  async replayDecision(claimId: string, seq: number): Promise<ReplayResult> {
    const { decision, evidence } = await this.decisionWithEvidence(claimId, seq);
    return replay(evidence, decision.assessment, this.d.engineVersion ?? 'unknown');
  }

  /**
   * Stored decisions with their evidence, for simulating rules (ADR 0018): each
   * claim's latest decision made in [from, to). At most `limit`.
   */
  async decisionsForSimulation(from: Timestamp, to: Timestamp, limit = 5_000) {
    if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to)) || from >= to) {
      throw new DomainError('validation', 'from and to must be points in time with from before to');
    }
    return this.d.store.latestDecisionsWithEvidence(new Date(from).toISOString(), new Date(to).toISOString(), limit);
  }

  /** Explanation of a stored decision for the customer, the handler or an auditor (ADR 0018). */
  async explainDecision(claimId: string, seq: number): Promise<DecisionExplanation> {
    const decisions = await this.getDecisions(claimId);
    const decision = decisions.find((d) => d.seq === seq);
    if (!decision) throw new DomainError('not_found', `Decision ${claimId}#${seq} does not exist`);
    return explainDecision(decision, {
      evidence: await this.d.store.getEvidence(decision.id),
      isLatest: decisions.every((d) => d.seq <= seq),
      reviewRequests: await this.d.store.getReviewRequests(claimId),
    });
  }

  /**
   * The customer asks for a person to review an automated decision (ADR 0018,
   * GDPR art. 22). Only the latest decision, only if it is automated, and one
   * open request per claim. The review is the next handler decision.
   */
  async requestReview(claimId: string, seq: number, cmd: ReviewRequestCommand): Promise<ReviewRequest> {
    const decisions = await this.getDecisions(claimId);
    const decision = decisions.find((d) => d.seq === seq);
    if (!decision) throw new DomainError('not_found', `Decision ${claimId}#${seq} does not exist`);
    if (decisions.some((d) => d.seq > seq)) throw new DomainError('conflict', 'A later decision has replaced this one');
    if (!decision.automated) throw new DomainError('conflict', 'The decision was made by a person and is not open for review here');
    const now = this.d.clock.now();
    const statement = cmd.statement?.trim();
    const request: ReviewRequest = {
      id: this.d.ids.next('rvw'),
      claimId,
      decisionId: decision.id,
      decisionSeq: decision.seq,
      requestedBy: cmd.requestedBy,
      ...(statement ? { statement } : {}),
      requestedAt: now,
    };
    await this.d.store
      .saveReviewRequest(request, [{ type: 'claim.review_requested', occurredAt: now, request }])
      .catch((e: unknown) => {
        if (e instanceof StoreConflictError) throw new DomainError('conflict', 'The claim already has an open review request');
        throw e;
      });
    return request;
  }

  async getReviewRequests(claimId: string): Promise<ReviewRequest[]> {
    await this.requireClaim(claimId);
    return this.d.store.getReviewRequests(claimId);
  }

  private async decisionWithEvidence(claimId: string, seq: number): Promise<{ decision: ClaimDecision; evidence: DecisionEvidence }> {
    const decision = (await this.getDecisions(claimId)).find((d) => d.seq === seq);
    const evidence = decision ? await this.d.store.getEvidence(decision.id) : null;
    if (!decision || !evidence) throw new DomainError('not_found', `No evidence for decision ${claimId}#${seq}`);
    return { decision, evidence };
  }

  /** The annual limit of the policy's animal on a date. A policy covers one animal (ADR 0007). */
  async getLimits(policyId: string, onDate: ISODate): Promise<LimitsView> {
    try {
      assertDate(onDate, 'onDate');
    } catch (e) {
      throw new DomainError('validation', (e as Error).message);
    }
    const policy = await this.d.policies.getPolicyAt(policyId, onDate);
    if (!policy || !policy.vetCare) {
      throw new DomainError('not_found', 'No vet care cover in force for the animal on that date');
    }
    const animalId = policy.animalId;
    const consumed = await this.d.store.getConsumed(limitKey(animalId, policy));
    return {
      animalId,
      policyId,
      market: policy.market,
      currency: policy.currency,
      coverage: COVERAGE,
      policyYearStart: policy.policyYearStart,
      policyYearEnd: policy.policyYearEnd,
      annualLimit: policy.vetCare.annualLimit,
      consumed,
      remaining: Math.max(0, policy.vetCare.annualLimit - consumed),
    };
  }

  // -------------------------------------------------------------------------

  private async assessInternal(claim: Claim, knownAt: Timestamp | undefined, ownClaimId: string | undefined): Promise<Assessed> {
    const policy = await this.d.policies.getPolicyAt(claim.policyId, claim.treatmentFrom, knownAt);
    // Without a policy the claim is rejected before any product rule is used.
    const rules = policy ? await this.d.rules.getRules(policy.productVersion, claim.treatmentFrom) : noPolicyRules(claim);
    if (!rules) {
      throw new DomainError('conflict', `No published rules for ${policy!.productVersion} on ${claim.treatmentFrom}`);
    }
    const group = rules.diagnosisGroups[claim.diagnosisCode] ?? null;
    const scope = policy ? deductibleScope(claim, policy, group) : null;
    // The stretch of unbroken cover the treatment began in, and whether it lasts to its end (ADR 0044).
    const coverStart = policy && this.d.policies.coverStart ? await this.d.policies.coverStart(claim.policyId, claim.treatmentFrom, knownAt) : null;
    const coverKey = coverStart ? `${claim.policyId}@${coverStart}` : undefined;
    const coveredThroughTreatment =
      coverStart && claim.treatmentTo > claim.treatmentFrom ? (await this.d.policies.coverStart!(claim.policyId, claim.treatmentTo, knownAt)) === coverStart : undefined;
    const openDeductiblePeriod = scope
      ? await this.d.store.findDeductiblePeriod(claim.animalId, scope.diagnosisGroup, claim.treatmentFrom, ownClaimId, coverKey)
      : null;
    // A raise of the fixed deductible is paid once per period (ADR 0044).
    const raisePaidInPeriod = openDeductiblePeriod && policy?.vetCare?.deductible.raiseInOpenPeriod ? await this.d.store.raisePaid(openDeductiblePeriod.openedByClaimId, ownClaimId) : false;
    // A life claim uses nothing of the vet care annual limit (ADR 0043).
    const consumedBefore = policy && claim.kind !== 'life' ? await this.d.store.getConsumed(limitKey(claim.animalId, policy), ownClaimId) : 0;
    // The revision is not something the rules read: leaving it out keeps the inputHash of an unchanged basis.
    const { revision: _revision, ...assessed } = claim;
    const input: AssessmentInput = {
      claim: assessed,
      policy,
      rules,
      openDeductiblePeriod,
      consumedBefore,
      ...(coveredThroughTreatment !== undefined ? { coveredThroughTreatment } : {}),
      ...(raisePaidInPeriod ? { raisePaidInPeriod } : {}),
    };
    return { assessment: assess(input), input, ...(coverKey ? { coverKey } : {}) };
  }

  private async commit(
    claim: Claim,
    assessed: Assessed,
    action: 'accept' | 'reject',
    decidedBy: string,
    motivation: Motivation,
  ): Promise<ClaimDecision> {
    const { assessment, input } = assessed;
    const prev = await this.latestDecision(claim.id);
    const now = this.d.clock.now();
    const { outcome, payout } = decisionAmounts(assessment, action);

    const decision: ClaimDecision = {
      id: this.d.ids.next('dec'),
      claimId: claim.id,
      seq: (prev?.seq ?? 0) + 1,
      outcome,
      payout,
      assessment,
      decidedBy,
      decidedAt: now,
      ...(motivation.reason ? { reason: motivation.reason } : {}),
      deviatesFromProposal: motivation.deviatesFromProposal,
      ...(motivation.reasonCode ? { reasonCode: motivation.reasonCode } : {}),
      automated: motivation.automated,
      ...(motivation.reviewRequestId ? { reviewRequestId: motivation.reviewRequestId } : {}),
      ...(motivation.approvedBy ? { approvedBy: motivation.approvedBy } : {}),
      ...(motivation.proposalId ? { proposalId: motivation.proposalId } : {}),
      ...((claim.revision ?? 1) > 1 ? { claimRevision: claim.revision } : {}),
    };
    const evidence: DecisionEvidence = {
      decisionId: decision.id,
      input,
      calculationModel: CALCULATION_MODEL,
      engineVersion: this.d.engineVersion ?? 'unknown',
      attachments: await this.attachmentsInForce(claim.id),
    };

    const journals: LedgerJournal[] = [];
    const diff = payout - (prev?.payout ?? 0);
    const policy = await this.d.policies.getPolicyAt(claim.policyId, claim.treatmentFrom);
    if (diff !== 0) {
      if (!policy) throw new DomainError('conflict', 'The policy could not be read when booking');
      const cur = claim.currency;
      // One currency per journal: a claim in another currency than the policy is
      // rejected by the assessment and never gets here with an amount.
      if (policy.currency !== cur) throw new DomainError('conflict', 'The claim and the policy have different currencies');
      const limit = limitKey(claim.animalId, policy);
      journals.push({
        id: this.d.ids.next('jrn'),
        sourceType: 'claim_decision',
        sourceId: decision.id,
        claimId: claim.id,
        currency: cur,
        bookedAt: now,
        lines: [
          // A life payout is not part of the vet care annual limit (ADR 0043).
          ...(claim.kind === 'life'
            ? []
            : [
                { account: accounts.limitConsumed(limit), amount: diff },
                { account: accounts.limitAvailable(limit), amount: -diff },
              ]),
          { account: accounts.claimExpense(cur, claim.id), amount: diff },
          { account: accounts.claimPayable(cur, claim.id), amount: -diff },
        ],
      });
    }

    // The decision releases whatever reserve is open, in the same transaction.
    const reserved = -(await this.d.store.getBalance(accounts.claimReserve(claim.currency, claim.id)));
    if (reserved !== 0) {
      const cur = claim.currency;
      journals.push({
        id: this.d.ids.next('jrn'),
        sourceType: 'claim_reserve',
        sourceId: decision.id,
        claimId: claim.id,
        currency: cur,
        bookedAt: now,
        lines: [
          { account: accounts.claimReserve(cur, claim.id), amount: reserved },
          { account: accounts.reserveExpense(cur, claim.id), amount: -reserved },
        ],
      });
    }

    let deductiblePeriod: DeductiblePeriod | null = null;
    const calc = assessment.calculation;
    const scope = policy ? deductibleScope(claim, policy, assessment.diagnosisGroup) : null;
    if (outcome !== 'rejected' && calc?.opensDeductiblePeriod && scope) {
      deductiblePeriod = {
        id: this.d.ids.next('dp'),
        animalId: claim.animalId,
        ...scope,
        openedByClaimId: claim.id,
        ...(assessed.coverKey ? { coverKey: assessed.coverKey } : {}),
        ...(policy?.vetCare ? { fixed: policy.vetCare.deductible.fixed } : {}),
      };
    }
    const deductibleRaise =
      outcome !== 'rejected' && calc?.deductibleRaise && input.openDeductiblePeriod ? { openedByClaimId: input.openDeductiblePeriod.openedByClaimId, amount: calc.deductibleRaise } : null;

    const events: ClaimsEvent[] = [{ type: 'claim.decided', occurredAt: now, decision }];
    // An increase in the payout is ordered for payment (ADR 0019). A decrease is not a negative order.
    if (diff > 0 && policy) {
      const order: PayoutOrder = {
        id: this.d.ids.next('po'),
        claimId: claim.id,
        decisionId: decision.id,
        policyId: claim.policyId,
        amount: diff,
        currency: claim.currency,
        channel: claim.channel,
        ...(claim.clinicId ? { clinicId: claim.clinicId } : {}),
      };
      events.push({ type: 'claim.payout_ordered', occurredAt: now, order });
    }
    // A decrease is a reduction, for billing to propose recovery (ADR 0040, punkt 8). Nothing is drawn back by itself.
    if (diff < 0 && policy) {
      const reduction: PayoutReduction = {
        id: this.d.ids.next('pr'),
        claimId: claim.id,
        decisionId: decision.id,
        policyId: claim.policyId,
        amount: -diff,
        currency: claim.currency,
        channel: claim.channel,
        ...(claim.clinicId ? { clinicId: claim.clinicId } : {}),
      };
      events.push({ type: 'claim.payout_reduced', occurredAt: now, reduction });
    }
    await asConflict(
      this.d.store.commitDecision({
        decision,
        journals,
        deductiblePeriod,
        deductibleRaise,
        evidence,
        events,
        ...(motivation.reviewRequestId ? { closesReviewRequestId: motivation.reviewRequestId } : {}),
        ...(motivation.proposalId ? { closesProposalId: motivation.proposalId } : {}),
      }),
    );
    return decision;
  }

  /**
   * The reserve for a claim that goes to a handler: the payout the assessment
   * expects. None when the assessment proposes rejection.
   */
  private reserveJournal(claim: Claim, assessment: Assessment, at: Timestamp): LedgerJournal | null {
    const amount = assessment.proposedOutcome === 'rejected' ? 0 : (assessment.calculation?.payout ?? 0);
    if (amount <= 0) return null;
    const cur = claim.currency;
    return {
      id: this.d.ids.next('jrn'),
      sourceType: 'claim_reserve',
      sourceId: claim.id,
      claimId: claim.id,
      currency: cur,
      bookedAt: at,
      lines: [
        { account: accounts.reserveExpense(cur, claim.id), amount },
        { account: accounts.claimReserve(cur, claim.id), amount: -amount },
      ],
    };
  }

  private async requireOpenProposal(claimId: string, proposalId: string): Promise<DecisionProposal> {
    await this.requireClaim(claimId);
    const p = (await this.d.store.getProposals(claimId)).find((x) => x.id === proposalId);
    if (!p) throw new DomainError('not_found', `Proposal ${proposalId} does not exist`);
    if (p.status !== 'open') throw new DomainError('conflict', `Proposal ${proposalId} is ${p.status}`);
    return p;
  }

  private async assertNoOpenProposal(claimId: string): Promise<void> {
    if ((await this.d.store.getProposals(claimId)).some((p) => p.status === 'open')) {
      throw new DomainError('conflict', 'The claim has an open proposal awaiting approval');
    }
  }

  private async openReviewRequest(claimId: string): Promise<ReviewRequest | undefined> {
    return (await this.d.store.getReviewRequests(claimId)).find((r) => !r.closedAt);
  }

  private async latestDecision(claimId: string): Promise<ClaimDecision | null> {
    const all = await this.d.store.getDecisions(claimId);
    return all.length ? all.reduce((a, b) => (b.seq > a.seq ? b : a)) : null;
  }

  private async requireClaim(claimId: string): Promise<Claim> {
    const claim = await this.d.store.getClaim(claimId);
    if (!claim) throw new DomainError('not_found', `Claim ${claimId} does not exist`);
    return claim;
  }
}
