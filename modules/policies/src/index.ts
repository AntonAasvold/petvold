/**
 * Policies (ADR 0029): one animal, one policyholder, one product, and the whole
 * history.
 *
 * - A **term** is a period of insurance with its product version, chosen
 *   options, vet care terms and premium. It never changes.
 * - A **version** says who the policyholder is and whether the policy is in
 *   force for a validity period (valid time), as known from a point in time
 *   (system time, ADR 0006). A change never overwrites a version: it ends the
 *   old one in system time and adds new ones.
 * - A **transaction** records each change with its steps and who made it.
 *
 * Policies are issued, changed, renewed, transferred and cancelled, and a
 * cancellation can be reversed. A change of the choices during a term is a
 * TermChange from a date; the versions from that date point at it. Events from the animal register become proposals: a
 * transfer when the animal is sold, a cancellation when it dies. Every change writes events to an outbox in
 * the same transaction (ADR 0008).
 * A product with underwriting rules is applied for (ADR 0031): the application
 * is stored with its evidence, and an accepted one issues the policy in the
 * same transaction.
 * The module reads products, animals and parties only through ports (ADR 0001),
 * and implements the claims engine's PolicyPort.
 */
import type { ISODate, PolicyPort, PolicySnapshot, Rider, Timestamp, VetCareTerms } from '@petvold/claims-core';
import { MARKET_LANGUAGES, marketDate, priceFieldValueProblems, sortedFieldValues, type PriceField, type PriceFieldValues } from '@petvold/common';
import {
  ageInYears,
  channelGives,
  factCatalog,
  PricingError,
  price,
  valueProblem,
  type Facts,
  type FactValue,
  type PriceInput,
  type PriceResult,
  type PriceTermsContent,
  type PriceTermsV2Content,
  type StoredPrice,
  type TariffContent,
  type TariffRef,
  type TariffV2Content,
} from '@petvold/pricing-core';
import {
  underwrite,
  UnderwritingError,
  type Answer,
  type UnderwritingContent,
  type UnderwritingInput,
  type UnderwritingRef,
  type UnderwritingResult,
} from '@petvold/underwriting-core';

export type { ISODate };

/**
 * The law that applies per market (ADR 0029), shipped with Petvold. A product
 * can choose within it but never weaken it.
 */
export interface MarketProfile {
  market: string;
  /** The longest term without special reasons. */
  maxTermMonths: number;
  /** A policy never starts before the day it is issued. */
  retroactiveStart: false;
  /** Days the customer may withdraw from a contract made at a distance. */
  withdrawalDays: number;
  /** The insurer's notice before the term ends, to end the policy then. */
  insurerTermEndNoticeMonths: number;
  /** Days from sending until the insurer's cancellation during a term takes effect. */
  insurerMidTermNoticeDays: number;
  /** Days from sending until a cancellation for unpaid premium takes effect. */
  unpaidPremiumNoticeDays: number;
  sources: string[];
}

export const MARKET_PROFILES: Record<string, MarketProfile> = {
  SE: {
    market: 'SE',
    maxTermMonths: 12,
    retroactiveStart: false,
    withdrawalDays: 14,
    insurerTermEndNoticeMonths: 1,
    insurerMidTermNoticeDays: 14,
    unpaidPremiumNoticeDays: 14,
    sources: [
      'Insurance Contracts Act (2005:104) chapter 3 section 2: a term of at most one year',
      'Insurance Contracts Act chapter 3 section 3: the customer may cancel at the end of the term at any time; the insurer gives notice at least a month before',
      'Insurance Contracts Act chapter 3 section 6: the customer may cancel early when the need for insurance ceases; effect the day after notice',
      'Insurance Contracts Act chapter 3 section 7: the insurer may cancel during the term only on serious breach or exceptional reasons, fourteen days after sending',
      'Insurance Contracts Act chapter 5 section 2: unpaid premium, fourteen days after sending',
      'Insurance Contracts Act chapter 5 section 6: premium only for the time the insurer was liable',
      'Distance Contracts Act (2005:59) chapter 3 sections 13, 17 and 20: withdrawal within 14 days, paying for the time covered',
    ],
  },
};

/** Why a policy ends early or at the end of a term (ADR 0029). */
export const CANCELLATION_REASONS = [
  /** The customer, at the end of the term (always allowed). */
  'customer-term-end',
  /** The customer, the day after notice, with the rest of the premium refunded, if the product allows it. */
  'customer-immediate',
  /** Withdrawal within the withdrawal period (always allowed). */
  'withdrawal',
  /** The need for insurance ceased, e.g. the animal died. From that day, possibly in the past (always allowed). */
  'need-ceased',
  /** The insurer, at the end of the term, with notice. */
  'insurer-term-end',
  /** The insurer during the term, after serious breach or for exceptional reasons. */
  'insurer-breach',
  /** The insurer, for unpaid premium. */
  'unpaid-premium',
] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

/** Whether an imported cancellation comes before a change it would cut off: the old system would not have made that change. */
const cancelledEarly = (input: ImportPolicyInput, effectiveDate: ISODate) => input.terms.some((t) => (t.changes ?? []).some((c) => c.from >= effectiveDate));

/**
 * A policy from the insurer's old system (ADR 0049): its first day, every term
 * known there in order, and a cancellation. `source` says where it came from,
 * e.g. the import and the old system's id; it is kept on the transactions.
 */
export interface ImportPolicyInput {
  market: string;
  animalId: string;
  policyholderPartyId: string;
  /** The first day of the first term ever, which may be before the first term imported. The waiting period counts from it. */
  inceptionDate: ISODate;
  terms: {
    startDate: ISODate;
    /** Exclusive: the next term starts this day. */
    endDate: ISODate;
    productVersion: string;
    vetCare?: { annualLimit?: number; deductible?: string };
    /** The term's premium in the old system, in minor units. */
    premium: number;
    riders?: { description: string; diagnosisCodes: string[]; validFrom: ISODate; validTo?: ISODate }[];
    /** Changes of choices within the term, in order; each holds from its day to the next or the term's end. */
    changes?: { from: ISODate; vetCare?: { annualLimit?: number; deductible?: string }; premium: number }[];
  }[];
  cancellation?: { effectiveDate: ISODate; reason: string };
  source: string;
}

export interface Policy {
  id: string;
  market: string;
  animalId: string;
  /** The first day of the first term. The waiting period counts from it. */
  inceptionDate: ISODate;
  /** The offer it was taken out from (ADR 0047). */
  offerId?: string;
  createdBy: string;
  createdAt: Timestamp;
}

/** A policy in the list of those taken out: enough to filter and order it before it is read. */
export interface IssuedPolicy {
  id: string;
  market: string;
  createdAt: Timestamp;
}

export interface Term {
  policyId: string;
  /** 1, 2, 3 … */
  termNo: number;
  startDate: ISODate;
  /** Exclusive. */
  endDate: ISODate;
  /** e.g. SE-HUND-VV-LIV@2026.2 (ADR 0023). */
  productVersion: string;
  currency: string;
  vetCare: VetCareTerms;
  /** The chosen deductible option, for display. */
  deductibleOption: string;
  /** The premium for the whole term, in minor units of `currency`. */
  premium: number;
  riders: Rider[];
  transactionId: string;
  /** Changes of the choices during the term, oldest first (ADR 0029). Each never changes. */
  changes?: TermChange[];
  /** How the premium was priced: by the tariff, if the product has one (ADR 0030), or taken from the old system (ADR 0049). */
  pricing?: TermPricing | ImportedPricing;
  /** Life cover in the term (ADR 0043). Omitted: none. */
  life?: LifeTerms;
  /** The insurer's price fields about the policy (ADR 0045), field -> value. Omitted: none. */
  fields?: PriceFieldValues;
}

/**
 * Life cover on a term (ADR 0043): the sum, when it started and ends, and the
 * product's terms for it, copied when the term was made, so a claim is assessed
 * with the terms the term had.
 */
export interface LifeTerms {
  sum: number;
  /** The day life cover was first added; the waiting period counts from it, across renewals. */
  coverFrom: ISODate;
  /** The day it ends, exclusive: the term's end, or the day the animal reaches the age if before. */
  coverTo: ISODate;
  /** The age it ends at, for this animal's breed. */
  endsAtAgeYears: number;
  waitingPeriodDays: number;
  /** The share of the sum paid by age in whole years on the day of death. */
  valueByAge: { fromYears: number; bp: number }[];
  /**
   * Raises of the sum during a term, oldest first (ADR 0043): an illness within
   * the waiting period from `from` gets the sum before it, `previousSum`.
   */
  raises?: { from: ISODate; previousSum: number }[];
}

/**
 * The evidence for a premium (ADR 0030): the tariff's price with its inputs,
 * without the postal code (only its zone), so it can be recomputed. A manual
 * price keeps the computed one next to it.
 */
export interface TermPricing {
  result: PriceResult;
  /** What the price was computed from; the zone instead of the postal code. */
  input: Omit<PriceInput, 'postalCode'> & { zone: string };
  override?: { computedPremium: number; reason: string; by: string };
}

/**
 * A premium taken over from the insurer's old system (ADR 0049, punkt 2): no
 * tariff priced it, so there is nothing to recompute or simulate. The first
 * renewal in Petvold prices with the tariff.
 */
export interface ImportedPricing {
  source: 'import';
  /** The import part and the old system's id. */
  from: string;
}

/** Whether a term's pricing is the tariff's evidence, not a premium from an import. */
export const isTariffPricing = (p: TermPricing | ImportedPricing | undefined): p is TermPricing => !!p && !('source' in p && p.source === 'import');

/** The tariff's evidence for a term or change, or undefined when it has none or its premium came from an import. */
export const tariffOf = (p: TermPricing | ImportedPricing | undefined): TermPricing | undefined => (isTariffPricing(p) ? p : undefined);

/** New choices from a day during a term. The versions from that day carry its changeNo. */
export interface TermChange {
  /** 1, 2, 3 … within the term. */
  changeNo: number;
  from: ISODate;
  vetCare: VetCareTerms;
  deductibleOption: string;
  /** The premium for a whole term at the new choices; the days from `from` are charged at this rate. */
  premium: number;
  transactionId: string;
  pricing?: TermPricing | ImportedPricing;
  /** New life cover from `from` (ADR 0043). Omitted with lifeRemoved unset: the life cover is as before. */
  life?: LifeTerms;
  /** The life cover ends from `from`. */
  lifeRemoved?: boolean;
  /** The price fields about the policy from `from`, all of them (ADR 0045). Omitted: none. */
  fields?: PriceFieldValues;
}

export interface PolicyVersion {
  id: string;
  policyId: string;
  /** Valid time, validTo exclusive. */
  validFrom: ISODate;
  validTo: ISODate;
  /** System time: when the version became known, and when it was superseded. */
  sysFrom: Timestamp;
  sysTo?: Timestamp;
  policyholderPartyId: string;
  status: 'active' | 'cancelled';
  termNo: number;
  /** The change of the term this version follows, if any. */
  changeNo?: number;
  transactionId: string;
}

export const TRANSACTION_STEPS = ['draft', 'priced', 'underwritten', 'issued'] as const;

export interface PolicyTransaction {
  id: string;
  policyId: string;
  type: 'issue' | 'cancel' | 'reinstate' | 'renew' | 'transfer' | 'change';
  steps: { step: (typeof TRANSACTION_STEPS)[number]; at: Timestamp; note?: string }[];
  requestedBy: string;
  requestedAt: Timestamp;
  /** The versions this transaction ended in system time. */
  supersedes?: string[];
  cancellation?: {
    reason: CancellationReason;
    /** The day the notice reached the insurer, or the insurer sent it. */
    receivedOn: ISODate;
    /** The first day the policy no longer applies. */
    effectiveDate: ISODate;
    /** Premium for the days that no longer apply, to be paid back (M5). */
    refund: { amount: number; currency: string };
    note?: string;
  };
  renewal?: {
    termNo: number;
    productVersion: string;
    premium: { amount: number; currency: string };
  };
  /** How the customer accepted at issue (ADR 0031), and the application it came from. Omitted: issued before ADR 0031. */
  issue?: { acceptance: Acceptance; applicationId?: string; paymentInterval?: string; offer?: OfferUse };
  transfer?: {
    fromPartyId: string;
    toPartyId: string;
    /** The first day the new policyholder holds the policy: the day of sale. */
    from: ISODate;
    acceptance: Acceptance;
    /** Premium for the days from the sale: back to the previous policyholder, and due from the new one (M5). */
    premium: { amount: number; currency: string };
  };
  change?: {
    termNo: number;
    changeNo: number;
    from: ISODate;
    annualLimit: number;
    deductibleOption: string;
    premium: { amount: number; currency: string };
    /** What the change costs for the rest of the term: positive to pay, negative to refund (M5). */
    premiumAdjustment: number;
    /**
     * Later changes this one came before (ADR 0006): each is laid on top again
     * from its day as a new change, keeping what it changed. `as` is its new number.
     */
    rebased?: { changeNo: number; from: ISODate; as: number }[];
    /** The life sum after the change, when it changed it; 0: removed (ADR 0043). */
    lifeSum?: number;
    reason: string;
  };
  /** A reinstatement: the cancellation it reverses. */
  reverses?: string;
  note?: string;
}

/**
 * Policies grouped for a litter or a household (ADR 0007): one policyholder,
 * later one invoice and a group discount. A group never affects claims.
 */
export interface PolicyGroup {
  id: string;
  market: string;
  kind: 'litter' | 'household';
  /** Every member's policyholder while it is a member. */
  holderPartyId: string;
  /** For a litter: the litter in the animal register. */
  litterId?: string;
  createdBy: string;
  createdAt: Timestamp;
  members: GroupMembership[];
}

export interface GroupMembership {
  policyId: string;
  from: ISODate;
  /** The first day it is no longer a member. Omitted: still a member. */
  to?: ISODate;
  addedBy: string;
  addedAt: Timestamp;
  endedBy?: string;
  endedAt?: Timestamp;
  endReason?: string;
}

/** What a change stores besides versions, transaction and events, in the same transaction. */
export interface ApplyExtra {
  terms?: Term[];
  decision?: { proposalId: string; decision: ProposalDecision };
  changes?: (TermChange & { policyId: string; termNo: number })[];
  endMemberships?: { groupId: string; policyId: string; to: ISODate; endedBy: string; endedAt: Timestamp; reason: string }[];
}

/** How the policyholder accepted the terms (ADR 0029, 0031). */
export interface Acceptance {
  /** e.g. 'web', 'app', 'phone', 'paper'. */
  channel: string;
  /** e.g. a signing or recording reference in the channel. */
  reference?: string;
  /** When the customer accepted: as the channel says at issue, when Petvold recorded it at a transfer. */
  acceptedAt: Timestamp;
  /** At issue: when Petvold received it. */
  receivedAt?: Timestamp;
  /** The product's documents the channel showed the customer (ADR 0032). */
  documents?: AcceptedDocument[];
}

/** A product document the customer was shown, as the product version lists it (ADR 0032). */
export interface AcceptedDocument {
  /** terms, pre-contract or ipid. */
  type: string;
  /** ISO 639-1. */
  language: string;
  /** The document's checksum in the product version. */
  sha256: string;
}

/** The customer's acceptance as the channel gives it at issue (ADR 0031). */
export interface AcceptanceInput {
  channel: string;
  reference?: string;
  acceptedAt: Timestamp;
  /** Required for a product with documents: at least the terms and the pre-contract information (ADR 0032). */
  documents?: AcceptedDocument[];
}

/** The documents an acceptance must name for a product with documents (ADR 0032). */
export const REQUIRED_ACCEPTED_DOCUMENTS = ['terms', 'pre-contract'] as const;

/** accepted, referred or declined by the rules; a referred one becomes accepted, declined, withdrawn or expired by its decision. */
export type ApplicationStatus = 'accepted' | 'referred' | 'declined' | 'withdrawn' | 'expired';

/** What became of a referred application (ADR 0031): a person's decision, the channel's withdrawal or expiry. It never changes. */
export interface ApplicationDecision {
  outcome: 'accepted' | 'declined' | 'withdrawn' | 'expired';
  /** accepted: the riders the policy got. */
  riders?: Rider[];
  /** declined: the reason code the channel explains (FAL 7 kap. 6 §). */
  reason?: string;
  /** The person's grounds, or why it was withdrawn or expired. */
  note?: string;
  /** accepted: the policy issued. */
  policyId?: string;
  decidedBy: string;
  decidedAt: Timestamp;
}

/** A person's decision on a referred application. */
export interface ApplicationDecisionInput {
  outcome: 'accept' | 'decline';
  /** The grounds. Required. */
  note: string;
  /** decline: a reason code, e.g. 'ongoing-symptoms'. */
  reason?: string;
  /** accept: the riders, replacing the ones the rules proposed. Omitted: the rules' proposals. */
  riders?: { diagnosisCodes: string[]; description: string }[];
  /** accept: a later start, when the start applied for has passed. */
  startDate?: ISODate;
}

/**
 * An application for a policy on a product with underwriting rules (ADR 0031),
 * stored with what the rules were run on and what they gave, so the outcome can
 * be shown and recomputed (ADR 0018). It never changes.
 */
export interface Application {
  id: string;
  market: string;
  animalId: string;
  policyholderPartyId: string;
  productVersion: string;
  startDate: ISODate;
  /** The customer's choices as given. */
  vetCare?: { annualLimit?: number; deductible?: string };
  groupId?: string;
  campaignCode?: string;
  /** How often the customer chose to pay (ADR 0040). */
  paymentInterval?: string;
  /** The price fields about the policy (ADR 0045). */
  fields?: PriceFieldValues;
  /** The offer it was applied for from (ADR 0047), and whether its price held. */
  offer?: OfferUse;
  acceptance: Acceptance;
  /** The premium for the term the customer applied at. */
  premium: { amount: number; currency: string };
  /** The current status: the decision's outcome, else what the rules gave. */
  status: ApplicationStatus;
  /** A referred application: the last day for a decision. After it, the expiry run ends it. */
  deadline?: ISODate;
  decision?: ApplicationDecision;
  /** The evidence: the input with the answers, the result with every check, and the engine. */
  underwriting: { input: UnderwritingInput; result: UnderwritingResult; engineVersion: string };
  /** The policy it led to, at once or by a person's decision. */
  policyId?: string;
  receivedBy: string;
  receivedAt: Timestamp;
}

/** What an issue stores besides the policy, in the same transaction (ADR 0031). */
export interface IssueExtra {
  /** The application accepted at once. */
  application?: Application;
  /** A person's acceptance of a referred application. */
  decision?: { applicationId: string; decision: ApplicationDecision };
  /** The offer it accepts (ADR 0047): ended as accepted in the same transaction. */
  offerEnd?: { offerId: string; end: OfferEnd };
}

export interface ApplicationFilter {
  status?: ApplicationStatus;
  market?: string;
  animalId?: string;
  policyholderPartyId?: string;
}

export type OfferStatus = 'open' | 'accepted' | 'expired' | 'withdrawn';
export type OfferRequestedVia = 'phone' | 'email' | 'web' | 'other';
export const OFFER_REQUESTED_VIA: readonly OfferRequestedVia[] = ['phone', 'email', 'web', 'other'];

/** Who an offer is for: a party, or someone who is not a customer (ADR 0047). */
export type OfferRecipient = { partyId: string } | { name: string; email: string; language: string } | { language: string; erased: true };
/** As given: the language may be left out for the market's first. */
export type OfferRecipientInput = { partyId: string } | { name: string; email: string; language?: string };

/** The animal as the offer describes it. It is not registered. */
export interface OfferAnimal {
  species: string;
  breed?: string;
  birthDate: ISODate;
  name?: string;
}

export interface OfferInput {
  market: string;
  productVersion: string;
  startDate: ISODate;
  animal: OfferAnimal;
  /** The zone's postal code, for a recipient who is not a party. Used for the price and never stored. */
  postalCode?: string;
  vetCare?: { annualLimit?: number; deductible?: string };
  life?: { sum: number };
  campaignCode?: string;
  paymentInterval?: string;
  /** Facts from the catalog for the price, as in a price indication (ADR 0045). */
  facts?: Record<string, FactValue>;
  recipient: OfferRecipientInput;
  /** How the person asked for the offer (GDPR art. 6.1 b). */
  requestedVia: OfferRequestedVia;
}

/**
 * An offer to a prospective customer (ADR 0047): what was offered and the price,
 * which holds until `validUntil`. The price is stored with its evidence and the
 * zone, never the postal code (ADR 0018). It never changes; its end is stored
 * beside it.
 */
export interface Offer {
  id: string;
  market: string;
  productVersion: string;
  startDate: ISODate;
  endDate: ISODate;
  vetCare: VetCareTerms;
  deductibleOption: string;
  life?: LifeTerms;
  campaignCode?: string;
  paymentInterval: string;
  animal: OfferAnimal;
  price: PriceResult;
  /** The premium for the first term. */
  premium: { amount: number; currency: string };
  /** The product has health questions: answering them may give riders or a decline. */
  hasUnderwriting: boolean;
  recipient: OfferRecipient;
  requestedVia: OfferRequestedVia;
  /** The last day the price holds. */
  validUntil: ISODate;
  status: OfferStatus;
  end?: OfferEnd;
  /** Tied to a customer after it was made (POST /v1/offers/{id}/party-links). */
  link?: OfferLink;
  /** Its personal data erased (ADR 0047 §6): the recipient's name and email address and the animal's name. */
  erasure?: OfferErasure;
  createdBy: string;
  createdAt: Timestamp;
}

export interface OfferEnd {
  outcome: 'expired' | 'withdrawn' | 'accepted';
  reason?: string;
  /** accepted: the customer who took it out. */
  partyId?: string;
  /** accepted: what it became. An application accepted at once has its policy too. */
  acceptedAs?: { policyId?: string; applicationId?: string };
  endedBy: string;
  endedAt: Timestamp;
}

/**
 * Why an offer's personal data was erased (ADR 0047 §6): its retention after
 * validUntil ended, the person asked for it (found by email address), or its
 * customer was anonymized (ADR 0028).
 */
export type OfferErasureBasis = 'retention' | 'erasure-request' | 'party-anonymized';
export const OFFER_ERASURE_BASES: readonly OfferErasureBasis[] = ['retention', 'erasure-request', 'party-anonymized'];

export interface OfferErasure {
  basis: OfferErasureBasis;
  reason: string;
  erasedBy: string;
  erasedAt: Timestamp;
}

export interface OfferFilter {
  status?: OfferStatus;
  market?: string;
  /** The recipient's email address, any case. */
  email?: string;
  partyId?: string;
  /** Made on or after this day. */
  from?: ISODate;
  /** Only offers whose personal data is erased (true) or kept (false). */
  erased?: boolean;
}

/** An offer tied to a customer by a person who identified them (ADR 0047), with the reason. Never changes. */
export interface OfferLink {
  partyId: string;
  reason: string;
  linkedBy: string;
  linkedAt: Timestamp;
}

/** How a policy or application used its offer (ADR 0047): whether the offer's price held, and if not, why. */
export interface OfferUse {
  offerId: string;
  priceHeld: boolean;
  /** Why the price did not hold: product-version, choices, animal, zone or group. */
  differences?: string[];
}

/** The customer an offer is for: the recipient party, the party it was tied to, or who accepted it. */
export function offerPartyOf(o: Pick<Offer, 'recipient' | 'link' | 'end'>): string | undefined {
  return 'partyId' in o.recipient ? o.recipient.partyId : (o.link?.partyId ?? o.end?.partyId);
}

/** The longest an offer may be valid (ADR 0047). */
export const MAX_OFFER_VALID_DAYS = 90;

/** What the policy module proposes after an event from the animal register (ADR 0029). */
export interface Proposal {
  id: string;
  policyId: string;
  market: string;
  kind: 'transfer' | 'cancel-death';
  sourceEventId: string;
  details: { fromPartyId: string; toPartyId: string; from: ISODate } | { deceasedOn: ISODate };
  /** A transfer the new owner has not accepted by this day ends the policy from the day of sale. */
  deadline?: ISODate;
  createdAt: Timestamp;
  decision?: ProposalDecision;
}

export interface ProposalDecision {
  outcome: 'accepted' | 'rejected' | 'expired';
  acceptance?: Acceptance;
  reason?: string;
  /** The change it led to, if any. */
  transactionId?: string;
  decidedBy: string;
  decidedAt: Timestamp;
}

/** An event from the animal register, as the policy module reads it. */
export interface AnimalEventInput {
  id: string;
  type: string;
  animalId: string;
  data: Record<string, unknown>;
}

/** What the policy module tells others, written in the same transaction as the change (ADR 0008). */
export interface PolicyEvent {
  id: string;
  type:
    | 'policy.issued'
    | 'policy.changed'
    | 'policy.renewed'
    | 'policy.transferred'
    | 'policy.cancelled'
    | 'policy.reinstated'
    | 'policy.version_superseded'
    | 'proposal.created'
    | 'application.received'
    | 'application.referred'
    | 'application.accepted'
    | 'application.declined'
    | 'application.withdrawn'
    | 'application.expired'
    | 'offer.created'
    | 'offer.accepted'
    | 'offer.expired'
    | 'offer.withdrawn'
    | 'offer.erased';
  /** Omitted for an application that has not led to a policy, and for an offer. */
  policyId?: string;
  applicationId?: string;
  offerId?: string;
  occurredAt: Timestamp;
  data: Record<string, unknown>;
  /** Its position in the module's outbox, set when read from it. Increasing, with gaps where a transaction rolled back. */
  sequence?: number;
}

/** A policy with its terms and current versions (what is known now). */
export interface PolicyRecord extends Policy {
  terms: Term[];
  versions: PolicyVersion[];
}

export interface PolicyStore {
  get(id: string): Promise<PolicyRecord | null>;
  /** Every version, superseded ones too, ordered by sysFrom then validFrom. */
  history(id: string): Promise<PolicyVersion[]>;
  transactions(id: string): Promise<PolicyTransaction[]>;
  /** The version valid on the date as known at `knownAt` (omitted: now). */
  versionAt(id: string, onDate: ISODate, knownAt?: Timestamp): Promise<PolicyVersion | null>;
  /** Policy ids for the animal, and for the policyholder in any current version. */
  findByAnimal(animalId: string): Promise<string[]>;
  findByPolicyholder(partyId: string): Promise<string[]>;
  /**
   * Stores a new policy with its first term, version and transaction, and the
   * application it came from, all or nothing. Throws PolicyConflictError if the
   * animal already has a policy whose current versions overlap the new one.
   */
  issue(policy: Policy, term: Term, version: PolicyVersion, tx: PolicyTransaction, events: PolicyEvent[], extra?: IssueExtra): Promise<void>;
  /** Stores the decision on a referred application with its events. Throws PolicyConflictError if it is already decided. */
  decideApplication(applicationId: string, decision: ApplicationDecision, events: PolicyEvent[]): Promise<void>;
  /** Stores an application that did not lead to a policy, with its events. */
  /** With offerEnd: the offer it accepts ends as accepted in the same transaction, or PolicyConflictError if it is not open. */
  addApplication(a: Application, events: PolicyEvent[], offerEnd?: { offerId: string; end: OfferEnd }): Promise<void>;
  getApplication(id: string): Promise<Application | null>;
  /** Oldest first. */
  listApplications(filter: ApplicationFilter): Promise<Application[]>;
  /** Stores an offer with its events (ADR 0047). */
  addOffer(o: Offer, events: PolicyEvent[]): Promise<void>;
  getOffer(id: string): Promise<Offer | null>;
  /** Oldest first. */
  listOffers(filter: OfferFilter): Promise<Offer[]>;
  /** Ends an open offer with its events. Throws PolicyConflictError if it is not open. */
  endOffer(offerId: string, end: OfferEnd, events: PolicyEvent[]): Promise<void>;
  /** Ties an offer to a customer. PolicyConflictError if it has a customer already. */
  linkOffer(offerId: string, link: OfferLink, events: PolicyEvent[]): Promise<void>;
  /**
   * Erases an ended offer's personal data once (ADR 0047 §6): the recipient's
   * name and email address and the animal's name. PolicyConflictError if it is
   * open or erased already.
   */
  eraseOffer(offerId: string, erasure: OfferErasure, events: PolicyEvent[]): Promise<void>;
  /**
   * Ends `supersede` in system time at tx.requestedAt and adds `add`, all or
   * nothing. Throws PolicyConflictError if any of them is no longer current.
   */
  apply(
    policyId: string,
    supersede: string[],
    add: PolicyVersion[],
    tx: PolicyTransaction,
    events: PolicyEvent[],
    extra?: ApplyExtra,
  ): Promise<void>;
  /** Stores a proposal unless one for the same source event exists. Returns whether it was stored. */
  /** Stores a proposal and its events in one transaction. false, and no events, if its source event already gave one. */
  addProposal(p: Proposal, events: PolicyEvent[]): Promise<boolean>;
  getProposal(id: string): Promise<Proposal | null>;
  /** Oldest first. */
  listProposals(filter: { policyId?: string; pending?: boolean }): Promise<Proposal[]>;
  /** Stores a decision that changes no policy. Throws PolicyConflictError if it is already decided. */
  decideProposal(proposalId: string, decision: ProposalDecision): Promise<void>;
  createGroup(group: PolicyGroup): Promise<void>;
  getGroup(id: string): Promise<PolicyGroup | null>;
  /** Groups for a policyholder, or with the policy as a member now or before. */
  findGroups(filter: { holderPartyId?: string; policyId?: string }): Promise<PolicyGroup[]>;
  /** Throws PolicyConflictError if the policy is already a member of a group. */
  addMember(groupId: string, m: GroupMembership): Promise<void>;
  /** Ends the open membership. Throws PolicyConflictError if there is none. */
  endMember(groupId: string, policyId: string, end: { to: ISODate; endedBy: string; endedAt: Timestamp; reason: string }): Promise<void>;
  /**
   * Policies with a current active version ending in [from, to] that no current
   * version follows: the ones that are up for renewal.
   */
  endingBetween(from: ISODate, to: ISODate): Promise<string[]>;
  /**
   * The policies with a current version valid from a day in [from, to): a term
   * or a change of a term that starts then. For simulating prices (ADR 0018).
   */
  startingBetween(from: ISODate, to: ISODate): Promise<string[]>;
  /**
   * The policies taken out in Petvold, newest first, with when and in which
   * market. `from` and `to` are UTC days, both inclusive, a day wider than
   * asked: the service keeps those in the market's days.
   */
  listIssued(filter: { markets?: string[]; from?: ISODate; to?: ISODate }): Promise<IssuedPolicy[]>;
  /** Events not yet published, oldest first. */
  pendingEvents(limit: number): Promise<PolicyEvent[]>;
  markPublished(ids: string[], at: Timestamp): Promise<void>;
}

export class PolicyConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PolicyConflictError';
  }
}

export type PolicyErrorCode = 'not_found' | 'validation' | 'conflict' | 'forbidden';

export class PolicyError extends Error {
  constructor(
    public readonly code: PolicyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'PolicyError';
  }
}

/** What the policy module needs to know about a product version on a date. */
export interface ProductOffer {
  /** The product, e.g. SE-HUND-VV-LIV, without the version. */
  product: string;
  market: string;
  currency: string;
  species: string[];
  onSale: boolean;
  /** Days a new owner has to accept a transferred policy. */
  transferAcceptanceDays: number;
  /** Days an application referred to a person may wait before it expires (ADR 0031). Omitted: 30. */
  applicationExpiryDays?: number;
  /** Days an offer's price holds, counted from the day it is made (ADR 0047). Omitted: 30. */
  offerValidDays?: number;
  /** How many days after the day of issue a new policy may start. Omitted: 90. */
  maxStartAheadDays?: number;
  /** The tariff series that prices it (ADR 0030). Omitted: no tariff, the premium is given by hand. */
  tariffSeries?: string;
  /** The price terms series (ADR 0030). */
  priceTermsSeries?: string;
  /** The underwriting rules series (ADR 0031). Omitted: policies are issued directly, without questions. */
  underwritingSeries?: string;
  /** The product version's documents (ADR 0032). Omitted or empty: the acceptance names none. */
  documents?: AcceptedDocument[];
  /** The product's setting for the customer's cancellation during a term (ADR 0029). */
  midTermCancellation: 'term-end' | 'immediate';
  /** The length of a term in months. */
  termMonths: number;
  /** Days before a term ends that it is renewed. */
  renewalLeadDays: number;
  /** The payment intervals a customer may choose (ADR 0040). Omitted: ['year']. */
  paymentIntervals?: string[];
  /** The interval when none is chosen. Omitted: 'year'. */
  defaultPaymentInterval?: string;
  /** Throws on an option the product does not offer. */
  vetCareTermsFor(choice: { annualLimit?: number; deductible?: string }): VetCareTerms & { deductibleOption: string };
  /** Life cover the product offers (ADR 0043). Omitted: none. */
  life?: {
    sums: number[];
    maxEntryAgeYears: number;
    endsAtAgeYears: number;
    endsAtAgeByBreed?: Record<string, number>;
    valueByAge: { fromYears: number; bp: number }[];
    waitingPeriodDays: number;
  };
}

export interface ProductPort {
  /** The product version, e.g. SE-HUND-VV-LIV@2026.2, as offered on the date, or null if it does not exist. */
  offer(productVersion: string, onDate: ISODate): Promise<ProductOffer | null>;
  /** The version of the product on sale on the date, e.g. SE-HUND-VV-LIV@2027.1, or null. */
  versionOnSale(product: string, onDate: ISODate): Promise<string | null>;
}

/** Why the renewal run did not renew a policy that is up for renewal, so someone decides. */
export type RenewalIssue =
  | 'product-not-on-sale'
  | 'option-not-offered'
  | 'species-not-covered'
  | 'term-too-long'
  | 'animal-died'
  | 'policyholder-unavailable'
  | 'price-not-available';

export interface RenewalRunResult {
  onDate: ISODate;
  dryRun: boolean;
  checked: number;
  renewed: { policyId: string; termNo: number; startDate: ISODate; endDate: ISODate; productVersion: string; premium: number; transactionId?: string }[];
  /** Not renewed because a cancellation applies at the end of the term. */
  cancelled: number;
  /** Up for renewal later, by the product's lead time. */
  notYet: number;
  needsDecision: { policyId: string; issue: RenewalIssue; detail: string }[];
}

export interface AnimalPort {
  /** The animal; sex, neutering and the price fields are what a price may read of it besides (ADR 0045). */
  get(animalId: string): Promise<{
    market: string;
    species: string;
    breed?: string;
    birthDate: ISODate;
    deceasedOn?: ISODate;
    sex?: string;
    neutered?: boolean;
    fields?: PriceFieldValues;
  } | null>;
  /** A litter from the animal register (ADR 0027): its breeder and animals. null if there is none. */
  litter?(litterId: string): Promise<{ market: string; breederPartyId: string; animalIds: string[] } | null>;
}

export interface PartyPort {
  /** The party's market, or null if it does not exist or may not get new relations (ADR 0028). */
  marketOf(partyId: string): Promise<string | null>;
  /** The postal code of the party's address, for the tariff's zone (ADR 0030). null: none. */
  postalCodeOf?(partyId: string): Promise<string | null>;
}

/** The tariff in force, from the decisioning module (ADR 0030). */
export interface TariffPort {
  tariffInForce(series: string, onDate: ISODate): Promise<{ content: TariffContent | TariffV2Content; ref: TariffRef } | null>;
  priceTermsInForce?(series: string, onDate: ISODate): Promise<{ content: PriceTermsContent | PriceTermsV2Content; ref: TariffRef } | null>;
}

/** The underwriting rules in force, from the decisioning module (ADR 0031). */
export interface UnderwritingPort {
  underwritingInForce(series: string, onDate: ISODate): Promise<{ content: UnderwritingContent; ref: UnderwritingRef } | null>;
}

export interface QuoteInput {
  market: string;
  productVersion: string;
  startDate: ISODate;
  /** A registered animal, or the facts about one. */
  animalId?: string;
  animal?: { species: string; breed?: string; birthDate: ISODate };
  /** The policyholder, whose postal code gives the zone; or the postal code itself. Neither: the default zone. */
  policyholderPartyId?: string;
  postalCode?: string;
  vetCare?: { annualLimit?: number; deductible?: string };
  life?: { sum: number };
  /** A group the policy would join (ADR 0007), for its discount; or the group's kind and the animal's place in it. */
  groupId?: string;
  group?: { kind: 'litter' | 'household'; memberNo: number };
  campaignCode?: string;
  /** Answers to the underwriting questions: the quote then says what an application would lead to (ADR 0031). */
  answers?: Answer[];
  /**
   * Facts from the catalog the channel gives (ADR 0045): the animal's sex,
   * neutering and price fields when it is not registered, the policy's price
   * fields, the payment interval, the payment method when no policyholder is
   * given, and the channel.
   */
  facts?: Record<string, FactValue>;
}

/** A price indication (ADR 0030). Nothing is stored. */
export interface Quote {
  market: string;
  productVersion: string;
  startDate: ISODate;
  endDate: ISODate;
  vetCare: VetCareTerms;
  deductibleOption: string;
  life?: LifeTerms;
  price: PriceResult;
  /** What an application with the answers would lead to, if answers were given. */
  underwriting?: UnderwritingResult;
}

export interface PolicyDeps {
  store: PolicyStore;
  products: ProductPort;
  animals: AnimalPort;
  parties: PartyPort;
  clock: { now(): string };
  ids: { next(prefix: string): string };
  profiles?: Record<string, MarketProfile>;
  /** Omitted: no product has a tariff, and quotes answer that. */
  tariffs?: TariffPort;
  /** Omitted: no underwriting rules are found, and applications are refused. */
  underwriting?: UnderwritingPort;
  /** Stored with every application's evidence (ADR 0018), e.g. the release version. */
  engineVersion?: string;
  /** The price fields from the reference data (ADR 0045). Omitted: no policy can have fields. */
  priceFields?: () => Promise<PriceField[]>;
  /**
   * How the party pays in the market and currency, from billing's payer
   * account (ADR 0045, holder.paymentMethod). null: no payer account yet.
   * Omitted: a price never knows it.
   */
  paymentMethodOf?: (partyId: string, market: string, currency: string) => Promise<'invoice' | 'autogiro' | null>;
}

/**
 * What a price may read besides the choices (ADR 0045), gathered through the
 * ports before the price is made. Only what the tariff and price terms read is
 * stored with the price.
 */
interface PriceContext {
  animal?: { sex?: string; neutered?: boolean; fields?: PriceFieldValues };
  policyFields?: PriceFieldValues;
  paymentInterval?: string;
  /** The policyholder on the day the facts are read: the term's first day, or the day of a change. */
  holder?: { partyId: string; onDate: ISODate; currency: string; policyId?: string };
  channel?: string;
  /** Facts the caller gave, e.g. a channel's price indication for someone who is not a customer. */
  given?: Facts;
}

/** What a price may read of a registered animal besides species, breed and birth date (ADR 0045). */
const animalContext = (a: { sex?: string; neutered?: boolean; fields?: PriceFieldValues }): NonNullable<PriceContext['animal']> => ({
  ...(a.sex ? { sex: a.sex } : {}),
  ...(a.neutered !== undefined ? { neutered: a.neutered } : {}),
  ...(a.fields ? { fields: a.fields } : {}),
});

export interface IssueInput {
  market: string;
  animalId: string;
  policyholderPartyId: string;
  productVersion: string;
  startDate: ISODate;
  vetCare?: { annualLimit?: number; deductible?: string };
  /** Life cover with one of the product's sums (ADR 0043). Omitted: none. */
  life?: { sum: number };
  /**
   * The premium for the term. Omitted: the product's tariff prices it (ADR 0030).
   * Given for a product with a tariff: a manual price, which needs priceOverride.
   */
  premium?: { amount: number; currency: string };
  /** Why the premium differs from the tariff's. Needs the permission policies:price-override. */
  priceOverride?: { reason: string };
  /** A group the policy joins from its start, for the group discount (ADR 0007). */
  groupId?: string;
  campaignCode?: string;
  /** How often the customer pays (ADR 0040), one the product allows. Omitted: the product's default. */
  paymentInterval?: string;
  /** The insurer's price fields about the policy (ADR 0045), field -> value. */
  fields?: PriceFieldValues;
  /** How the customer accepted the offer (ADR 0031). */
  acceptance: AcceptanceInput;
  /**
   * The offer it is taken out from (ADR 0047). Its premium holds when the offer
   * is open and the product, the choices, the animal and the zone are the same;
   * otherwise the tariff prices it. Not with premium.
   */
  offerId?: string;
}

/** An application (ADR 0031): what an issue takes, and the answers to the underwriting questions. */
export interface ApplicationInput extends IssueInput {
  answers: Answer[];
}

/** What the caller may do beyond the operation itself. */
export interface CallerRights {
  /** May set a premium other than the tariff's (policies:price-override). */
  mayOverridePrice?: boolean;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function validDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** The date `months` later; the 31st becomes the last day of a shorter month. Pure. */
export function addMonths(date: ISODate, months: number): ISODate {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** The day after. Pure. */
export function addDays(date: ISODate, days: number): ISODate {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Days from `from` to `to`, `to` exclusive. Pure. */
export function daysBetween(from: ISODate, to: ISODate): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * The premium for the days from `from` that were active and no longer are:
 * the term's premium per day, rounded to the nearest minor unit (FAL 5 kap. 6 §). Pure.
 */
export function refundFor(terms: Term[], activeBefore: PolicyVersion[], from: ISODate): number {
  let total = 0;
  for (const t of terms) {
    const termDays = daysBetween(t.startDate, t.endDate);
    let lost = 0;
    for (const v of activeBefore.filter((x) => x.status === 'active' && x.termNo === t.termNo)) {
      const start = v.validFrom > from ? v.validFrom : from;
      if (start < v.validTo) lost += effectiveTerms(t, v).premium * daysBetween(start, v.validTo);
    }
    total += Math.round(lost / termDays);
  }
  return total;
}

/** The documents of an acceptance, checked for form and sorted. Throws a validation error. Pure. */
function acceptedDocumentsOf(docs: AcceptedDocument[]): AcceptedDocument[] {
  if (!Array.isArray(docs)) throw new PolicyError('validation', 'acceptance.documents must be a list');
  const out: AcceptedDocument[] = [];
  for (const d of docs) {
    if (typeof d?.type !== 'string' || typeof d.language !== 'string' || typeof d.sha256 !== 'string') {
      throw new PolicyError('validation', 'Each of acceptance.documents needs type, language and sha256');
    }
    if (out.some((o) => o.type === d.type && o.language === d.language)) throw new PolicyError('validation', `acceptance.documents names ${d.type} in '${d.language}' twice`);
    out.push({ type: d.type, language: d.language, sha256: d.sha256.toLowerCase() });
  }
  return out.sort((a, b) => (a.type + a.language < b.type + b.language ? -1 : 1));
}

/**
 * The documents an acceptance names must be the product version's, with the
 * same checksum, and a product with documents needs the terms and the
 * pre-contract information (ADR 0032). Pure.
 */
export function checkAcceptedDocuments(acceptance: Pick<Acceptance, 'documents'>, offer: Pick<ProductOffer, 'documents'>, productVersion: string): void {
  const product = offer.documents ?? [];
  const named = acceptance.documents ?? [];
  for (const d of named) {
    const p = product.find((x) => x.type === d.type && x.language === d.language);
    if (!p) throw new PolicyError('validation', `${productVersion} has no ${d.type} document in '${d.language}'`);
    if (p.sha256 !== d.sha256) throw new PolicyError('validation', `The ${d.type} document in '${d.language}' is not the one ${productVersion} has: its checksum differs`);
  }
  if (!product.length) return;
  const missing = REQUIRED_ACCEPTED_DOCUMENTS.filter((t) => !named.some((d) => d.type === t));
  if (missing.length) throw new PolicyError('validation', `acceptance.documents must name the ${missing.join(' and ')} the customer was shown`);
}

/** Whole years from birth to the date. Pure. */
function ageOn(birthDate: ISODate, onDate: ISODate): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/**
 * The life cover a term gets (ADR 0043), or why not. `coverFrom` is the day it
 * was first added: the term's start for a new cover, kept at renewal. The cover
 * ends at the term's end, or the day the animal reaches the product's age if
 * before; 'too-old' if that day is not after the start. Pure.
 */
export function lifeTermsFor(
  offer: NonNullable<ProductOffer['life']>,
  animal: { breed?: string; birthDate: ISODate },
  sum: number,
  startDate: ISODate,
  endDate: ISODate,
  coverFrom: ISODate = startDate,
): LifeTerms | 'not-offered' | 'too-old' {
  if (!offer.sums.includes(sum)) return 'not-offered';
  const endsAtAgeYears = (animal.breed && offer.endsAtAgeByBreed?.[animal.breed]) || offer.endsAtAgeYears;
  const ageEnd = addMonths(animal.birthDate, endsAtAgeYears * 12);
  if (ageEnd <= startDate) return 'too-old';
  return {
    sum,
    coverFrom,
    coverTo: ageEnd < endDate ? ageEnd : endDate,
    endsAtAgeYears,
    waitingPeriodDays: offer.waitingPeriodDays,
    valueByAge: structuredClone(offer.valueByAge),
  };
}

/** Life cover as the events carry it (ADR 0043): the sum and the days it applies. */
function lifeEventData(l: LifeTerms, currency: string) {
  return { sum: { amount: l.sum, currency }, coverFrom: l.coverFrom, coverTo: l.coverTo };
}

/** The life cover a version follows (ADR 0043): the term's, as the changes up to the version's left it. Pure. */
export function effectiveLife(t: Term, v: Pick<PolicyVersion, 'changeNo'>): LifeTerms | undefined {
  let life = t.life;
  for (const c of t.changes ?? []) {
    if (v.changeNo === undefined || c.changeNo > v.changeNo) break;
    if (c.lifeRemoved) life = undefined;
    else if (c.life) life = c.life;
  }
  return life;
}

/** The choices and premium a version follows: the term's, or a change's. Pure. */
export function effectiveTerms(
  t: Term,
  v: Pick<PolicyVersion, 'changeNo'>,
): { vetCare: VetCareTerms; deductibleOption: string; premium: number; fields?: PriceFieldValues } {
  const c = v.changeNo === undefined ? undefined : t.changes?.find((x) => x.changeNo === v.changeNo);
  const from = c ?? t;
  return { vetCare: from.vetCare, deductibleOption: from.deductibleOption, premium: from.premium, ...(from.fields ? { fields: from.fields } : {}) };
}

/** Whether two sets of price fields are the same. Pure. */
function sameFields(a: PriceFieldValues | undefined, b: PriceFieldValues | undefined): boolean {
  return JSON.stringify(sortedFieldValues(a) ?? null) === JSON.stringify(sortedFieldValues(b) ?? null);
}

/** The claims engine's view of a version: the term it belongs to and the policy year. Pure. */
export function toSnapshot(p: Policy, term: Term, v: PolicyVersion, animalBirthDate: ISODate): PolicySnapshot {
  return {
    policyId: p.id,
    policyVersionId: v.id,
    market: p.market,
    currency: term.currency,
    animalId: p.animalId,
    animalBirthDate,
    productVersion: term.productVersion,
    status: v.status,
    validFrom: v.validFrom,
    validTo: v.validTo,
    inceptionDate: p.inceptionDate,
    policyYearStart: term.startDate,
    policyYearEnd: term.endDate,
    vetCare: structuredClone(effectiveTerms(term, v).vetCare),
    ...lifeSnapshot(effectiveLife(term, v)),
    riders: structuredClone(term.riders),
  };
}

function lifeSnapshot(l: LifeTerms | undefined) {
  if (!l) return {};
  return {
    life: {
      sum: l.sum,
      coverFrom: l.coverFrom,
      coverTo: l.coverTo,
      waitingPeriodDays: l.waitingPeriodDays,
      valueByAge: structuredClone(l.valueByAge),
      ...(l.raises?.length ? { raises: structuredClone(l.raises) } : {}),
    },
  };
}

export class PolicyService implements PolicyPort {
  constructor(private readonly d: PolicyDeps) {}

  async get(id: string): Promise<PolicyRecord> {
    const p = await this.d.store.get(id);
    if (!p) throw new PolicyError('not_found', `Policy ${id} does not exist`);
    return p;
  }

  /**
   * The prices stored on terms and changes of terms that start in [from, to),
   * with the policy's market, for simulating a tariff or price terms version
   * (ADR 0018). Only prices worked out by a tariff; a manual price is marked.
   */
  async pricesForSimulation(from: ISODate, to: ISODate): Promise<(StoredPrice & { market: string })[]> {
    if (!DATE.test(from) || !DATE.test(to) || from >= to) throw new PolicyError('validation', 'The period must start a day before it ends: from before to');
    const out: (StoredPrice & { market: string })[] = [];
    for (const id of await this.d.store.startingBetween(from, to)) {
      const p = await this.get(id);
      const add = (termNo: number, day: ISODate, pricing: TermPricing | ImportedPricing | undefined, changeNo?: number) => {
        if (!isTariffPricing(pricing) || day < from || day >= to) return;
        out.push({
          market: p.market,
          policyId: p.id,
          termNo,
          ...(changeNo !== undefined ? { changeNo } : {}),
          from: day,
          input: pricing.input,
          result: pricing.result,
          ...(pricing.override ? { manual: true } : {}),
        });
      };
      for (const t of p.terms) {
        add(t.termNo, t.startDate, t.pricing);
        for (const c of t.changes ?? []) add(t.termNo, c.from, c.pricing, c.changeNo);
      }
    }
    return out;
  }

  async history(id: string): Promise<{ versions: PolicyVersion[]; transactions: PolicyTransaction[] }> {
    await this.get(id);
    return { versions: await this.d.store.history(id), transactions: await this.d.store.transactions(id) };
  }

  async findByAnimal(animalId: string): Promise<PolicyRecord[]> {
    return Promise.all((await this.d.store.findByAnimal(animalId)).map((id) => this.get(id)));
  }

  async findByPolicyholder(partyId: string): Promise<PolicyRecord[]> {
    return Promise.all((await this.d.store.findByPolicyholder(partyId)).map((id) => this.get(id)));
  }

  /**
   * The policies taken out, newest first: when they were issued in Petvold
   * (`createdAt`), on the market's days from `from` to `to`, both inclusive.
   * An imported policy counts from when it was loaded. Only ids, market and
   * time, so a page can be read after the caller's scope is applied.
   */
  async listIssued(filter: { markets?: string[]; from?: ISODate; to?: ISODate } = {}): Promise<IssuedPolicy[]> {
    const { from, to } = filter;
    if ((from !== undefined && !validDate(from)) || (to !== undefined && !validDate(to))) throw new PolicyError('validation', 'from and to are dates, YYYY-MM-DD');
    if (from && to && to < from) throw new PolicyError('validation', 'to is on or after from');
    if (filter.markets && !filter.markets.length) return [];
    const wider = { ...(filter.markets ? { markets: filter.markets } : {}), ...(from ? { from: addDays(from, -1) } : {}), ...(to ? { to: addDays(to, 1) } : {}) };
    return (await this.d.store.listIssued(wider)).filter((p) => {
      const day = marketDate(p.market, p.createdAt);
      return (!from || day >= from) && (!to || day <= to);
    });
  }

  /** The claims engine's PolicyPort: the policy on the date, as known at `knownAt`. */
  /**
   * The first day of the unbroken cover that includes the day (ADR 0044): the
   * policy active every day since, with the same policyholder, as known at
   * `knownAt` (omitted: now). Renewals and changes do not break it; a
   * cancellation, a gap or a new policyholder does. null if not active that day.
   */
  async coverStart(policyId: string, onDate: ISODate, knownAt?: Timestamp): Promise<ISODate | null> {
    const all = await this.d.store.history(policyId).catch(() => [] as PolicyVersion[]);
    const known = all.filter((v) => v.status === 'active' && (knownAt ? v.sysFrom <= knownAt && (!v.sysTo || knownAt < v.sysTo) : !v.sysTo));
    let cur = known.find((v) => v.validFrom <= onDate && onDate < v.validTo);
    if (!cur) return null;
    for (;;) {
      const prev = known.find((v) => v.validTo === cur!.validFrom && v.policyholderPartyId === cur!.policyholderPartyId);
      if (!prev) return cur.validFrom;
      cur = prev;
    }
  }

  async getPolicyAt(policyId: string, onDate: ISODate, knownAt?: Timestamp): Promise<PolicySnapshot | null> {
    const p = await this.d.store.get(policyId);
    if (!p) return null;
    const v = await this.d.store.versionAt(policyId, onDate, knownAt);
    if (!v) return null;
    const term = p.terms.find((t) => t.termNo === v.termNo);
    const animal = await this.d.animals.get(p.animalId);
    if (!term || !animal) return null;
    return toSnapshot(p, term, v, animal.birthDate);
  }

  async transactions(id: string): Promise<PolicyTransaction[]> {
    await this.get(id);
    return this.d.store.transactions(id);
  }

  /**
   * Ends the policy from the date the reason gives (ADR 0029). The market
   * profile decides notice and timing, the product whether the customer may
   * end it during a term. Versions from that date are superseded by a
   * cancelled one, and the premium for the days lost is to be refunded.
   */
  async cancel(
    policyId: string,
    input: { reason: CancellationReason; receivedOn?: ISODate; effectiveDate?: ISODate; note?: string },
    by: string,
    decision?: { proposalId: string; decision: ProposalDecision },
  ): Promise<PolicyTransaction> {
    const p = await this.get(policyId);
    const profile = this.profile(p.market);
    const today = marketDate(p.market, this.d.clock.now());
    if (!(CANCELLATION_REASONS as readonly string[]).includes(input.reason)) throw new PolicyError('validation', `Unknown reason '${input.reason}'`);
    const receivedOn = input.receivedOn ?? today;
    if (!validDate(receivedOn) || receivedOn > today) throw new PolicyError('validation', 'receivedOn must be a date not after today');
    if (input.effectiveDate !== undefined && !validDate(input.effectiveDate)) throw new PolicyError('validation', 'effectiveDate must be YYYY-MM-DD');
    const note = input.note?.trim();
    const active = p.versions.filter((v) => v.status === 'active');
    if (!active.length) throw new PolicyError('conflict', `Policy ${policyId} is already cancelled from ${p.versions[0]!.validFrom}`);
    const first = active[0]!.validFrom;
    const last = active.at(-1)!.validTo;
    const term = p.terms.find((t) => t.startDate <= receivedOn && receivedOn < t.endDate) ?? (receivedOn < p.terms[0]!.startDate ? p.terms[0]! : p.terms.at(-1)!);
    const dayAfter = addDays(receivedOn, 1);

    let effective: ISODate;
    switch (input.reason) {
      case 'customer-term-end':
      case 'insurer-term-end':
        if (input.reason === 'insurer-term-end' && receivedOn > addMonths(term.endDate, -profile.insurerTermEndNoticeMonths)) {
          throw new PolicyError('validation', `The insurer must give notice at least ${profile.insurerTermEndNoticeMonths} month before the term ends ${term.endDate}`);
        }
        effective = term.endDate;
        break;
      case 'customer-immediate': {
        const offer = await this.d.products.offer(term.productVersion, receivedOn);
        if (offer?.midTermCancellation !== 'immediate') {
          throw new PolicyError('validation', `${term.productVersion} keeps the term: the customer can cancel to ${term.endDate}, or when the need for insurance ceases`);
        }
        effective = input.effectiveDate ?? dayAfter;
        if (effective < dayAfter) throw new PolicyError('validation', `The cancellation applies at the earliest from ${dayAfter}, the day after notice`);
        break;
      }
      case 'withdrawal': {
        const issued = (await this.d.store.transactions(policyId)).find((t) => t.type === 'issue')!.requestedAt.slice(0, 10);
        if (receivedOn > addDays(issued, profile.withdrawalDays)) {
          throw new PolicyError('validation', `The withdrawal period of ${profile.withdrawalDays} days from ${issued} has ended`);
        }
        effective = dayAfter;
        break;
      }
      case 'need-ceased':
        if (!input.effectiveDate) throw new PolicyError('validation', 'effectiveDate is required: the day the need for insurance ceased');
        if (input.effectiveDate > dayAfter) throw new PolicyError('validation', 'The need for insurance must have ceased by the day after notice');
        if (!note) throw new PolicyError('validation', 'A note on why the need ceased is required, e.g. that the animal died');
        effective = input.effectiveDate;
        break;
      case 'insurer-breach':
        if (!note) throw new PolicyError('validation', 'A note on the breach or the exceptional reasons is required');
        effective = addDays(receivedOn, profile.insurerMidTermNoticeDays);
        break;
      case 'unpaid-premium':
        effective = addDays(receivedOn, profile.unpaidPremiumNoticeDays);
        break;
    }
    if (effective < first) effective = first; // before the start: nothing applies
    if (effective > last) effective = last;
    const earlier = (await this.cancellationsInForce(policyId)).find((c) => c.cancellation!.effectiveDate <= effective);
    if (earlier) throw new PolicyError('conflict', `Policy ${policyId} is already cancelled from ${earlier.cancellation!.effectiveDate}`);

    const now = this.d.clock.now();
    const txId = this.d.ids.next('ptx');
    // At the end of the last term nothing changes now: the cancellation stops the renewal.
    const affected = p.versions.filter((v) => v.validTo > effective);
    const add: PolicyVersion[] = [];
    if (affected.length) {
      const before = affected.find((v) => v.validFrom < effective);
      if (before) add.push({ ...before, id: this.d.ids.next('pv'), validTo: effective, sysFrom: now, transactionId: txId });
      const lastTerm = p.terms.find((t) => t.startDate <= effective && effective < t.endDate) ?? p.terms.at(-1)!;
      add.push({
        id: this.d.ids.next('pv'),
        policyId,
        validFrom: effective,
        validTo: p.versions.at(-1)!.validTo,
        sysFrom: now,
        policyholderPartyId: (before ?? affected[0]!).policyholderPartyId,
        status: 'cancelled',
        termNo: lastTerm.termNo,
        transactionId: txId,
      });
      for (const v of add) delete (v as { sysTo?: string }).sysTo;
    }
    const refund = { amount: refundFor(p.terms, affected, effective), currency: term.currency };
    const tx: PolicyTransaction = {
      id: txId,
      policyId,
      type: 'cancel',
      steps: [{ step: 'issued', at: now }],
      requestedBy: by,
      requestedAt: now,
      supersedes: affected.map((v) => v.id),
      cancellation: { reason: input.reason, receivedOn, effectiveDate: effective, refund, ...(note ? { note } : {}) },
    };
    await this.d.store
      .apply(
        policyId,
        tx.supersedes!,
        add,
        tx,
        [
          this.event('policy.cancelled', policyId, now, { transactionId: txId, reason: input.reason, effectiveDate: effective, refund }),
          ...this.superseded(policyId, now, tx.supersedes!, add),
        ],
        { ...(decision ? { decision: { proposalId: decision.proposalId, decision: { ...decision.decision, transactionId: txId } } } : {}) },
      )
      .catch(this.translate);
    return tx;
  }

  /**
   * Reverses the latest transaction if it is a cancellation, e.g. a death that
   * was registered by mistake. The versions it superseded apply again.
   */
  async reinstate(policyId: string, input: { cancellationId: string; note: string }, by: string): Promise<PolicyTransaction> {
    const p = await this.get(policyId);
    const txs = await this.d.store.transactions(policyId);
    const cancel = txs.at(-1);
    if (!cancel || cancel.id !== input.cancellationId || cancel.type !== 'cancel') {
      throw new PolicyError('conflict', `Only the latest transaction can be reversed, and it must be a cancellation`);
    }
    const note = (input.note ?? '').trim();
    if (!note) throw new PolicyError('validation', 'A note is required');
    const history = await this.d.store.history(policyId);
    const now = this.d.clock.now();
    const txId = this.d.ids.next('ptx');
    const remove = p.versions.filter((v) => v.transactionId === cancel.id).map((v) => v.id);
    const add = history
      .filter((v) => cancel.supersedes!.includes(v.id))
      .map((v) => {
        const { sysTo: _s, ...rest } = v;
        return { ...rest, id: this.d.ids.next('pv'), sysFrom: now, transactionId: txId };
      });
    const tx: PolicyTransaction = {
      id: txId,
      policyId,
      type: 'reinstate',
      steps: [{ step: 'issued', at: now }],
      requestedBy: by,
      requestedAt: now,
      supersedes: remove,
      reverses: cancel.id,
      note,
    };
    await this.d.store
      .apply(policyId, remove, add, tx, [
        this.event('policy.reinstated', policyId, now, { transactionId: txId, reverses: cancel.id, refundReversed: cancel.cancellation!.refund }),
        ...this.superseded(policyId, now, remove, add),
      ])
      .catch(this.translate);
    return tx;
  }

  /**
   * Renews the policy with its next term from the day the last one ends: the
   * product's version on sale that day and the same choices. A product with a
   * tariff gets a new price from the tariff in force that day and the animal's
   * new age (ADR 0030); one without keeps the premium unless one is given. No new
   * underwriting (ADR 0031). Throws a validation error with the RenewalIssue in
   * the message when it cannot.
   */
  async renew(
    policyId: string,
    input: { productVersion?: string; premium?: { amount: number; currency: string }; priceOverride?: { reason: string } },
    by: string,
    rights: CallerRights = {},
  ): Promise<PolicyTransaction> {
    const plan = await this.planRenewal(await this.get(policyId), input, rights, by);
    if ('issue' in plan) throw new PolicyError('validation', `${plan.issue}: ${plan.detail}`);
    const now = this.d.clock.now();
    const txId = this.d.ids.next('ptx');
    const term: Term = { ...plan.term, transactionId: txId };
    const version: PolicyVersion = {
      id: this.d.ids.next('pv'),
      policyId,
      validFrom: term.startDate,
      validTo: term.endDate,
      sysFrom: now,
      policyholderPartyId: plan.policyholderPartyId,
      status: 'active',
      termNo: term.termNo,
      transactionId: txId,
    };
    const tx: PolicyTransaction = {
      id: txId,
      policyId,
      type: 'renew',
      steps: [
        { step: 'draft', at: now },
        { step: 'priced', at: now, note: term.pricing ? this.pricedNote(term.pricing) : input.premium ? 'Premium given by the caller' : 'Same premium as the last term (the product has no tariff)' },
        { step: 'underwritten', at: now, note: 'No new underwriting at renewal (ADR 0031)' },
        { step: 'issued', at: now },
      ],
      requestedBy: by,
      requestedAt: now,
      supersedes: [],
      renewal: { termNo: term.termNo, productVersion: term.productVersion, premium: { amount: term.premium, currency: term.currency } },
    };
    await this.d.store
      .apply(
        policyId,
        [],
        [version],
        tx,
        [
          this.event('policy.renewed', policyId, now, {
            transactionId: txId,
            termNo: term.termNo,
            startDate: term.startDate,
            endDate: term.endDate,
            productVersion: term.productVersion,
            premium: { amount: term.premium, currency: term.currency },
            ...(term.life ? { life: lifeEventData(term.life, term.currency) } : {}),
          }),
        ],
        { terms: [term] },
      )
      .catch(this.translate);
    return tx;
  }

  /**
   * The renewal run (ADR 0029): every policy in `markets` whose term ends within
   * its product's lead time is renewed, unless a cancellation applies at the end
   * of the term. Policies that cannot be renewed as they are are listed for a decision.
   */
  async renewalRun(input: { dryRun: boolean; markets: '*' | ReadonlySet<string> }, by: string): Promise<RenewalRunResult> {
    const now = this.d.clock.now();
    // Candidates by the UTC date, one day wider; each policy then counts in its market's date.
    const utc = marketDate(undefined, now);
    const result: RenewalRunResult = { onDate: utc, dryRun: input.dryRun, checked: 0, renewed: [], cancelled: 0, notYet: 0, needsDecision: [] };
    for (const id of await this.d.store.endingBetween(addDays(utc, -1), addDays(utc, 121))) {
      const p = await this.get(id);
      if (input.markets !== '*' && !input.markets.has(p.market)) continue;
      const today = marketDate(p.market, now);
      if (p.versions.at(-1)!.validTo < today) continue;
      result.checked++;
      const last = p.versions.at(-1)!;
      if ((await this.cancellationsInForce(id)).some((c) => c.cancellation!.effectiveDate <= last.validTo)) {
        result.cancelled++;
        continue;
      }
      const term = p.terms.find((t) => t.termNo === last.termNo)!;
      const lead = (await this.d.products.offer(term.productVersion, today))?.renewalLeadDays ?? 45;
      if (addDays(today, lead) < last.validTo) {
        result.notYet++;
        continue;
      }
      const plan = await this.planRenewal(p, {}, {}, by);
      if ('issue' in plan) {
        result.needsDecision.push({ policyId: id, issue: plan.issue, detail: plan.detail });
        continue;
      }
      const row: RenewalRunResult['renewed'][number] = {
        policyId: id,
        termNo: plan.term.termNo,
        startDate: plan.term.startDate,
        endDate: plan.term.endDate,
        productVersion: plan.term.productVersion,
        premium: plan.term.premium,
      };
      if (!input.dryRun) row.transactionId = (await this.renew(id, {}, by)).id;
      result.renewed.push(row);
    }
    return result;
  }

  private async planRenewal(
    p: PolicyRecord,
    input: { productVersion?: string; premium?: { amount: number; currency: string }; priceOverride?: { reason: string } },
    rights: CallerRights = {},
    by = 'renewal',
  ): Promise<{ term: Omit<Term, 'transactionId'>; policyholderPartyId: string } | { issue: RenewalIssue; detail: string }> {
    const last = p.versions.at(-1)!;
    if (last.status !== 'active') throw new PolicyError('conflict', `Policy ${p.id} is cancelled from ${last.validFrom}`);
    const prev = p.terms.find((t) => t.termNo === last.termNo)!;
    if (last.validTo !== prev.endDate) throw new PolicyError('conflict', `Policy ${p.id} ends ${last.validTo}, before its term`);
    const current = effectiveTerms(prev, last);
    const start = prev.endDate;
    const ending = (await this.cancellationsInForce(p.id)).find((c) => c.cancellation!.effectiveDate <= start);
    if (ending) throw new PolicyError('conflict', `Policy ${p.id} is cancelled from ${ending.cancellation!.effectiveDate}`);
    const profile = this.profile(p.market);
    const animal = await this.d.animals.get(p.animalId);
    if (!animal || animal.deceasedOn) return { issue: 'animal-died', detail: `The animal ${p.animalId} has died or is gone` };
    if ((await this.d.parties.marketOf(last.policyholderPartyId)) !== p.market) {
      return { issue: 'policyholder-unavailable', detail: `The policyholder ${last.policyholderPartyId} is gone, restricted or in another market` };
    }
    const prevOffer = await this.d.products.offer(prev.productVersion, start);
    const product = prevOffer?.product ?? prev.productVersion.split('@')[0]!;
    const productVersion = input.productVersion ?? (await this.d.products.versionOnSale(product, start));
    if (!productVersion) return { issue: 'product-not-on-sale', detail: `No version of ${product} is on sale on ${start}` };
    const offer = await this.d.products.offer(productVersion, start);
    if (!offer || !offer.onSale || offer.market !== p.market) return { issue: 'product-not-on-sale', detail: `${productVersion} is not on sale in ${p.market} on ${start}` };
    if (!offer.species.includes(animal.species)) return { issue: 'species-not-covered', detail: `${productVersion} does not cover ${animal.species}` };
    if (offer.termMonths > profile.maxTermMonths) return { issue: 'term-too-long', detail: `${productVersion} has terms of ${offer.termMonths} months` };
    let vetCare: VetCareTerms & { deductibleOption: string };
    try {
      vetCare = offer.vetCareTermsFor({ annualLimit: current.vetCare.annualLimit, deductible: current.deductibleOption });
    } catch (e) {
      return { issue: 'option-not-offered', detail: (e as Error).message };
    }
    const { deductibleOption, ...terms } = vetCare;
    const end = addMonths(start, offer.termMonths);
    // Life cover follows with the same sum (ADR 0043), unless the animal has reached the age or the new version lacks it.
    // The changes of the term count: a removed cover does not follow, a changed sum does (F4d).
    let life: LifeTerms | undefined;
    const prevLife = effectiveLife(prev, last);
    if (prevLife && offer.life) {
      const l = lifeTermsFor(offer.life, animal, prevLife.sum, start, end, prevLife.coverFrom);
      if (l === 'not-offered') return { issue: 'option-not-offered', detail: `${productVersion} has no life sum ${prevLife.sum}` };
      // A raise still in its waiting period on the renewal day keeps it.
      const raises = (prevLife.raises ?? []).filter((r) => addDays(r.from, prevLife.waitingPeriodDays) > start);
      if (l !== 'too-old') life = raises.length ? { ...l, raises } : l;
    }
    // A product with a tariff gets a new price: the tariff in force on the renewal day and the animal's new age.
    let premium: { amount: number; pricing?: TermPricing };
    try {
      const postalCode = (await this.d.parties.postalCodeOf?.(last.policyholderPartyId)) ?? undefined;
      const group = await this.placeInGroup(p.id, last.validFrom);
      const pricing = await this.priceFor(offer, {
        market: p.market,
        productVersion,
        startDate: start,
        endDate: end,
        animal,
        ...(postalCode ? { postalCode } : {}),
        ...(group ? { group } : {}),
        transaction: 'renewal',
        annualLimit: terms.annualLimit,
        deductibleOption,
        ...(life ? { life } : {}),
      }, {
        animal: animalContext(animal),
        ...(current.fields ? { policyFields: current.fields } : {}),
        ...(await this.paymentIntervalOf(p.id).then((i) => (i ? { paymentInterval: i } : {}))),
        holder: { partyId: last.policyholderPartyId, onDate: start, currency: offer.currency, policyId: p.id },
      });
      premium = pricing
        ? this.premiumFor(pricing, input.premium, input.priceOverride, rights, by, offer.currency)
        : this.premiumFor(null, input.premium ?? { amount: current.premium, currency: prev.currency }, undefined, rights, by, offer.currency);
    } catch (e) {
      if (e instanceof PolicyError && (e.code === 'conflict' || e.code === 'validation') && !input.premium) {
        return { issue: 'price-not-available', detail: e.message };
      }
      throw e;
    }
    return {
      policyholderPartyId: last.policyholderPartyId,
      term: {
        policyId: p.id,
        termNo: prev.termNo + 1,
        startDate: start,
        endDate: end,
        productVersion,
        currency: offer.currency,
        vetCare: terms,
        deductibleOption,
        premium: premium.amount,
        riders: structuredClone(prev.riders),
        ...(premium.pricing ? { pricing: premium.pricing } : {}),
        ...(life ? { life } : {}),
        // The price fields follow as they were at the end of the term (ADR 0045).
        ...(current.fields ? { fields: structuredClone(current.fields) } : {}),
      },
    };
  }

  /**
   * Turns an event from the animal register into a proposal (ADR 0029):
   * a sale into a transfer of the policy in force on the day of sale, a death
   * into a cancellation. Returns the proposal, or null if no policy is affected
   * or the event was handled before.
   */
  async handleAnimalEvent(e: AnimalEventInput): Promise<Proposal | null> {
    const now = this.d.clock.now();
    if (e.type === 'animal.ownership_changed') {
      const from = String(e.data.from);
      const toPartyId = String(e.data.toPartyId);
      const p = await this.policyInForce(e.animalId, from);
      if (!p) return null;
      const v = p.versions.find((x) => x.status === 'active' && x.validFrom <= from && from < x.validTo) ?? p.versions.find((x) => x.status === 'active' && x.validFrom >= from)!;
      if (v.policyholderPartyId === toPartyId) return null;
      const term = p.terms.find((t) => t.termNo === v.termNo)!;
      const days = (await this.d.products.offer(term.productVersion, from))?.transferAcceptanceDays ?? 30;
      const proposal: Proposal = {
        id: this.d.ids.next('ppr'),
        policyId: p.id,
        market: p.market,
        kind: 'transfer',
        sourceEventId: e.id,
        details: { fromPartyId: v.policyholderPartyId, toPartyId, from },
        deadline: addDays(from > marketDate(p.market, now) ? from : marketDate(p.market, now), days),
        createdAt: now,
      };
      return (await this.d.store.addProposal(proposal, [this.proposalEvent(proposal)])) ? proposal : null;
    }
    if (e.type === 'animal.died') {
      const deceasedOn = String(e.data.deceasedOn);
      const p = await this.policyInForce(e.animalId, deceasedOn);
      if (!p) return null;
      const proposal: Proposal = { id: this.d.ids.next('ppr'), policyId: p.id, market: p.market, kind: 'cancel-death', sourceEventId: e.id, details: { deceasedOn }, createdAt: now };
      return (await this.d.store.addProposal(proposal, [this.proposalEvent(proposal)])) ? proposal : null;
    }
    return null;
  }

  /** The animal's policy with an active version on or after the date. */
  private async policyInForce(animalId: string, date: ISODate): Promise<PolicyRecord | null> {
    for (const p of await this.findByAnimal(animalId)) {
      if (p.versions.some((v) => v.status === 'active' && v.validTo > date)) return p;
    }
    return null;
  }

  async getProposal(id: string): Promise<Proposal> {
    const p = await this.d.store.getProposal(id);
    if (!p) throw new PolicyError('not_found', `Proposal ${id} does not exist`);
    return p;
  }

  listProposals(filter: { policyId?: string; pending?: boolean } = {}): Promise<Proposal[]> {
    return this.d.store.listProposals(filter);
  }

  /**
   * Accepts a proposal. A transfer needs the new policyholder's acceptance of
   * the terms, by the deadline: the policy then changes policyholder from the
   * day of sale, as a new version, so the history shows both. A death cancels
   * the policy from the day of death.
   */
  async acceptProposal(id: string, input: { channel: string; reference?: string }, by: string): Promise<Proposal> {
    const pr = await this.pendingProposal(id);
    const now = this.d.clock.now();
    if (pr.kind === 'cancel-death') {
      const { deceasedOn } = pr.details as { deceasedOn: ISODate };
      await this.cancel(pr.policyId, { reason: 'need-ceased', effectiveDate: deceasedOn, note: `The animal died (${pr.sourceEventId})` }, by, {
        proposalId: id,
        decision: { outcome: 'accepted', decidedBy: by, decidedAt: now },
      });
      return this.getProposal(id);
    }
    const channel = (input.channel ?? '').trim();
    if (!channel) throw new PolicyError('validation', 'The channel the new policyholder accepted in is required');
    if (pr.deadline! < marketDate(pr.market, now)) throw new PolicyError('conflict', `The proposal expired ${pr.deadline}`);
    const d = pr.details as { fromPartyId: string; toPartyId: string; from: ISODate };
    const p = await this.get(pr.policyId);
    if ((await this.d.parties.marketOf(d.toPartyId)) !== p.market) {
      throw new PolicyError('validation', `The party ${d.toPartyId} does not exist in market ${p.market}`);
    }
    const affected = p.versions.filter((v) => v.status === 'active' && v.validTo > d.from && v.policyholderPartyId === d.fromPartyId);
    if (!affected.length) throw new PolicyError('conflict', `Policy ${p.id} has no active version held by ${d.fromPartyId} after ${d.from}`);
    const txId = this.d.ids.next('ptx');
    const add: PolicyVersion[] = [];
    for (const v of affected) {
      const { sysTo: _s, ...rest } = v;
      if (v.validFrom < d.from) add.push({ ...rest, id: this.d.ids.next('pv'), validTo: d.from, sysFrom: now, transactionId: txId });
      add.push({ ...rest, id: this.d.ids.next('pv'), validFrom: v.validFrom > d.from ? v.validFrom : d.from, policyholderPartyId: d.toPartyId, sysFrom: now, transactionId: txId });
    }
    const acceptance: Acceptance = { channel, ...(input.reference?.trim() ? { reference: input.reference.trim() } : {}), acceptedAt: now };
    const term = p.terms.find((t) => t.termNo === affected[0]!.termNo)!;
    const premium = { amount: refundFor(p.terms, affected, d.from), currency: term.currency };
    const tx: PolicyTransaction = {
      id: txId,
      policyId: p.id,
      type: 'transfer',
      steps: [{ step: 'issued', at: now }],
      requestedBy: by,
      requestedAt: now,
      supersedes: affected.map((v) => v.id),
      transfer: { fromPartyId: d.fromPartyId, toPartyId: d.toPartyId, from: d.from, acceptance, premium },
    };
    await this.d.store
      .apply(
        p.id,
        tx.supersedes!,
        add,
        tx,
        [
          this.event('policy.transferred', p.id, now, { transactionId: txId, fromPartyId: d.fromPartyId, toPartyId: d.toPartyId, from: d.from, premium }),
          ...this.superseded(p.id, now, tx.supersedes!, add),
        ],
        {
          decision: { proposalId: id, decision: { outcome: 'accepted', acceptance, transactionId: txId, decidedBy: by, decidedAt: now } },
          // The policy leaves the previous policyholder's group from the day of sale.
          endMemberships: (await this.d.store.findGroups({ policyId: p.id })).flatMap((g) =>
            g.members
              .filter((m) => m.policyId === p.id && !m.to && g.holderPartyId === d.fromPartyId)
              .map((m) => ({ groupId: g.id, policyId: p.id, to: d.from > m.from ? d.from : m.from, endedBy: by, endedAt: now, reason: 'The animal was sold' })),
          ),
        },
      )
      .catch(this.translate);
    return this.getProposal(id);
  }

  /**
   * Rejects a proposal. A rejected transfer (the new owner does not want the
   * policy) ends the policy from the day of sale, since the need ceased then. A
   * rejected death, e.g. registered on the wrong animal, changes nothing.
   */
  async rejectProposal(id: string, input: { reason: string }, by: string): Promise<Proposal> {
    const pr = await this.pendingProposal(id);
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new PolicyError('validation', 'A reason is required');
    const decision: ProposalDecision = { outcome: 'rejected', reason, decidedBy: by, decidedAt: this.d.clock.now() };
    if (pr.kind === 'transfer') {
      const { from } = pr.details as { from: ISODate };
      await this.cancel(pr.policyId, { reason: 'need-ceased', effectiveDate: from, note: `The animal was sold; the new owner did not take over the policy (${pr.sourceEventId})` }, by, { proposalId: id, decision });
    } else {
      await this.d.store.decideProposal(id, decision).catch(this.translate);
    }
    return this.getProposal(id);
  }

  /** Ends every policy whose transfer was not accepted by its deadline, from the day of sale. */
  async expireProposals(markets: '*' | ReadonlySet<string>, by: string): Promise<Proposal[]> {
    const now = this.d.clock.now();
    const out: Proposal[] = [];
    for (const pr of await this.d.store.listProposals({ pending: true })) {
      if (pr.kind !== 'transfer' || pr.deadline! >= marketDate(pr.market, now) || (markets !== '*' && !markets.has(pr.market))) continue;
      const { from } = pr.details as { from: ISODate };
      await this.cancel(pr.policyId, { reason: 'need-ceased', effectiveDate: from, note: `The animal was sold; the new owner did not accept by ${pr.deadline} (${pr.sourceEventId})` }, by, {
        proposalId: pr.id,
        decision: { outcome: 'expired', reason: `Not accepted by ${pr.deadline}`, decidedBy: by, decidedAt: this.d.clock.now() },
      });
      out.push(await this.getProposal(pr.id));
    }
    return out;
  }

  private async pendingProposal(id: string): Promise<Proposal> {
    const pr = await this.getProposal(id);
    if (pr.decision) throw new PolicyError('conflict', `Proposal ${id} is already ${pr.decision.outcome}`);
    return pr;
  }

  /**
   * Changes the choices from a day during the term, e.g. a higher deductible
   * (ADR 0029). Not back in time, and only in the policy's latest term. The
   * versions from that day are superseded by ones that follow the change.
   * `premium` is the premium for a whole term at the new choices (given by the
   * caller until the tariff exists, M4); the days left are charged at the new rate.
   */
  async change(
    policyId: string,
    input: {
      from: ISODate;
      vetCare: { annualLimit?: number; deductible?: string };
      /** New life sum (ADR 0043); 0 removes the life cover. Omitted: as before. */
      life?: { sum: number };
      /** The price fields about the policy from the day, all of them (ADR 0045). Omitted: as before. */
      fields?: PriceFieldValues;
      /** Omitted: the tariff prices the term at the new choices. */
      premium?: { amount: number; currency: string };
      priceOverride?: { reason: string };
      reason: string;
    },
    by: string,
    rights: CallerRights = {},
  ): Promise<PolicyTransaction> {
    const p = await this.get(policyId);
    const today = marketDate(p.market, this.d.clock.now());
    if (!validDate(input.from)) throw new PolicyError('validation', 'from must be YYYY-MM-DD');
    if (input.from < today) throw new PolicyError('validation', 'A change cannot apply before today');
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new PolicyError('validation', 'A reason is required');
    const term = p.terms.find((t) => t.startDate <= input.from && input.from < t.endDate);
    if (!term) throw new PolicyError('validation', `Policy ${policyId} has no term on ${input.from}`);
    if (term.termNo !== p.terms.at(-1)!.termNo) {
      throw new PolicyError('conflict', `Policy ${policyId} is already renewed to term ${p.terms.at(-1)!.termNo}; change it from ${p.terms.at(-1)!.startDate} instead`);
    }
    const affected = p.versions.filter((v) => v.termNo === term.termNo && v.status === 'active' && v.validTo > input.from);
    if (!affected.some((v) => v.validFrom <= input.from)) throw new PolicyError('conflict', `Policy ${policyId} is not in force on ${input.from}`);
    const offer = await this.d.products.offer(term.productVersion, input.from);
    if (!offer) throw new PolicyError('validation', `The product version ${term.productVersion} does not exist`);
    let vetCare: VetCareTerms & { deductibleOption: string };
    try {
      vetCare = offer.vetCareTermsFor(input.vetCare ?? {});
    } catch (e) {
      throw new PolicyError('validation', (e as Error).message);
    }
    const holderAt = affected.find((v) => v.validFrom <= input.from)!;
    const before = effectiveTerms(term, holderAt);
    const { deductibleOption, ...terms } = vetCare;
    // The tariff prices the whole term at the new choices, with the animal's age at the term's start.
    const animal = await this.d.animals.get(p.animalId);
    if (!animal) throw new PolicyError('conflict', `The animal ${p.animalId} is gone`);
    const lifeBefore = effectiveLife(term, holderAt);
    const lifeAfter = input.life === undefined ? lifeBefore : this.changedLife(offer, animal, lifeBefore, input.life.sum, input.from, term);
    const lifeChanged = (lifeBefore?.sum ?? 0) !== (lifeAfter?.sum ?? 0);
    const postalCode = (await this.d.parties.postalCodeOf?.(holderAt.policyholderPartyId)) ?? undefined;
    const group = await this.placeInGroup(policyId, input.from);
    const fieldsAfter = input.fields === undefined ? before.fields : await this.policyFields(input.fields, before.fields);
    // The facts as on the day of the change (ADR 0045).
    const paymentInterval = await this.paymentIntervalOf(policyId);
    const contextOn = (from: ISODate, partyId: string, fields: PriceFieldValues | undefined): PriceContext => ({
      animal: animalContext(animal),
      ...(fields ? { policyFields: fields } : {}),
      ...(paymentInterval ? { paymentInterval } : {}),
      holder: { partyId, onDate: from, currency: term.currency, policyId },
    });
    const pricing = await this.priceFor(offer, {
      market: p.market,
      productVersion: term.productVersion,
      startDate: term.startDate,
      endDate: term.endDate,
      animal,
      ...(postalCode ? { postalCode } : {}),
      ...(group ? { group } : {}),
      transaction: 'change',
      annualLimit: terms.annualLimit,
      deductibleOption,
      // The whole term at the new choices, life cover included (ADR 0043).
      ...(lifeAfter ? { life: lifeAfter } : {}),
    }, contextOn(input.from, holderAt.policyholderPartyId, fieldsAfter));
    const newPremium = this.premiumFor(pricing, input.premium, input.priceOverride, rights, by, term.currency);
    const fieldsChanged = !sameFields(fieldsAfter, before.fields);
    if (
      !lifeChanged &&
      !fieldsChanged &&
      deductibleOption === before.deductibleOption &&
      terms.annualLimit === before.vetCare.annualLimit &&
      newPremium.amount === before.premium
    ) {
      throw new PolicyError('conflict', 'The change changes nothing');
    }

    const now = this.d.clock.now();
    const txId = this.d.ids.next('ptx');
    const changeNo = (term.changes?.at(-1)?.changeNo ?? 0) + 1;
    const change: TermChange = {
      changeNo,
      from: input.from,
      vetCare: terms,
      deductibleOption,
      premium: newPremium.amount,
      transactionId: txId,
      ...(newPremium.pricing ? { pricing: newPremium.pricing } : {}),
      ...(lifeChanged ? (lifeAfter ? { life: lifeAfter } : { lifeRemoved: true }) : {}),
      ...(fieldsAfter ? { fields: fieldsAfter } : {}),
    };
    // Later changes registered before this one (ADR 0006): each is laid on top again from its day,
    // keeping what it changed, and the tariff prices it with the choices it now stands on.
    const later = (term.changes ?? [])
      .filter((c) => c.from > input.from && affected.some((v) => v.changeNo === c.changeNo && v.validFrom === c.from))
      .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.changeNo - b.changeNo));
    const changes: TermChange[] = [change];
    const rebased: { changeNo: number; from: ISODate; as: number }[] = [];
    if (later.length) {
      if (!pricing) throw new PolicyError('conflict', `Policy ${policyId} has later changes from ${later.map((c) => c.from).join(', ')}; without a tariff their premium cannot be worked out again. Change from ${later.at(-1)!.from} or later, or cancel and register them again`);
      if (later.some((c) => isTariffPricing(c.pricing) && c.pricing.override)) throw new PolicyError('conflict', `A later change has a manual price; register this change from ${later.at(-1)!.from} or later`);
      // The new change states its life cover outright, so the versions after it never take it from a change before it in number.
      change.life = lifeAfter;
      if (!lifeAfter) {
        delete change.life;
        change.lifeRemoved = true;
      }
      let current = { annualLimit: terms.annualLimit, deductible: deductibleOption, life: lifeAfter, fields: fieldsAfter };
      for (const [i, l] of later.entries()) {
        const before = affected.find((v) => v.validTo === l.from && v.validFrom < l.from) ?? holderAt;
        const was = effectiveTerms(term, before);
        const wasLife = effectiveLife(term, before);
        const lLife = effectiveLife(term, { changeNo: l.changeNo });
        // What the later change changed, on top of what it now stands on.
        const next = {
          annualLimit: l.vetCare.annualLimit !== was.vetCare.annualLimit ? l.vetCare.annualLimit : current.annualLimit,
          deductible: l.deductibleOption !== was.deductibleOption ? l.deductibleOption : current.deductible,
          life: (lLife?.sum ?? 0) !== (wasLife?.sum ?? 0) ? lLife : current.life,
          fields: !sameFields(l.fields, was.fields) ? l.fields : current.fields,
        };
        const nextOffer = (await this.d.products.offer(term.productVersion, l.from)) ?? offer;
        let nextVet: VetCareTerms & { deductibleOption: string };
        try {
          nextVet = nextOffer.vetCareTermsFor({ annualLimit: next.annualLimit, deductible: next.deductible });
        } catch (e) {
          throw new PolicyError('conflict', `The later change from ${l.from} cannot be laid on top again: ${(e as Error).message}`);
        }
        const { deductibleOption: nextOption, ...nextTerms } = nextVet;
        const nextPricing = await this.priceFor(nextOffer, {
          market: p.market,
          productVersion: term.productVersion,
          startDate: term.startDate,
          endDate: term.endDate,
          animal,
          ...(postalCode ? { postalCode } : {}),
          ...(group ? { group } : {}),
          transaction: 'change',
          annualLimit: nextTerms.annualLimit,
          deductibleOption: nextOption,
          ...(next.life ? { life: next.life } : {}),
        }, contextOn(l.from, before.policyholderPartyId, next.fields));
        const nextPremium = this.premiumFor(nextPricing, undefined, undefined, rights, by, term.currency);
        const as = changeNo + 1 + i;
        changes.push({
          changeNo: as,
          from: l.from,
          vetCare: nextTerms,
          deductibleOption: nextOption,
          premium: nextPremium.amount,
          transactionId: txId,
          ...(nextPremium.pricing ? { pricing: nextPremium.pricing } : {}),
          ...(next.life ? { life: next.life } : { lifeRemoved: true }),
          ...(next.fields ? { fields: next.fields } : {}),
        });
        rebased.push({ changeNo: l.changeNo, from: l.from, as });
        current = next;
      }
    }
    // The versions from the day: cut where each change begins, and each piece follows the change in force there.
    const bounds = changes.map((c) => ({ from: c.from, changeNo: c.changeNo }));
    const changeOn = (day: ISODate) => [...bounds].reverse().find((b) => b.from <= day)!.changeNo;
    const add: PolicyVersion[] = [];
    for (const v of affected) {
      const { sysTo: _s, ...rest } = v;
      if (v.validFrom < input.from) add.push({ ...rest, id: this.d.ids.next('pv'), validTo: input.from, sysFrom: now, transactionId: txId });
      const cuts = [v.validFrom > input.from ? v.validFrom : input.from, ...bounds.map((b) => b.from).filter((d) => d > v.validFrom && d > input.from && d < v.validTo), v.validTo];
      for (let i = 0; i + 1 < cuts.length; i++) {
        if (cuts[i]! >= cuts[i + 1]!) continue;
        add.push({ ...rest, id: this.d.ids.next('pv'), validFrom: cuts[i]!, validTo: cuts[i + 1]!, changeNo: changeOn(cuts[i]!), sysFrom: now, transactionId: txId });
      }
    }
    const premiumOf = new Map(changes.map((c) => [c.changeNo, c.premium]));
    const termDays = daysBetween(term.startDate, term.endDate);
    const adjustment = add
      .filter((v) => v.validFrom >= input.from)
      .reduce((sum, v) => {
        const old = affected.find((o) => o.validFrom <= v.validFrom && v.validTo <= o.validTo)!;
        return sum + (premiumOf.get(v.changeNo!)! - effectiveTerms(term, old).premium) * daysBetween(v.validFrom, v.validTo);
      }, 0);
    const premiumAdjustment = Math.round(adjustment / termDays);
    const tx: PolicyTransaction = {
      id: txId,
      policyId,
      type: 'change',
      steps: [
        { step: 'draft', at: now },
        { step: 'priced', at: now, note: this.pricedNote(newPremium.pricing) },
        { step: 'underwritten', at: now, note: 'No underwriting for a change of choices (ADR 0031)' },
        { step: 'issued', at: now },
      ],
      requestedBy: by,
      requestedAt: now,
      supersedes: affected.map((v) => v.id),
      change: {
        termNo: term.termNo,
        changeNo,
        from: input.from,
        annualLimit: terms.annualLimit,
        deductibleOption,
        premium: { amount: newPremium.amount, currency: term.currency },
        premiumAdjustment,
        ...(lifeChanged ? { lifeSum: lifeAfter?.sum ?? 0 } : {}),
        ...(rebased.length ? { rebased } : {}),
        reason,
      },
    };
    await this.d.store
      .apply(
        policyId,
        tx.supersedes!,
        add,
        tx,
        [
          this.event('policy.changed', policyId, now, {
            transactionId: txId,
            termNo: term.termNo,
            changeNo,
            from: input.from,
            premiumAdjustment,
            currency: term.currency,
            // The life cover after the change, as policy.issued carries it; omitted: none (ADR 0043).
            ...(lifeAfter ? { life: lifeEventData(lifeAfter, term.currency) } : {}),
          }),
          ...this.superseded(policyId, now, tx.supersedes!, add),
        ],
        { changes: changes.map((c) => ({ ...c, policyId, termNo: term.termNo })) },
      )
      .catch(this.translate);
    return tx;
  }

  /** A group for a litter or a household (ADR 0007). */
  async createGroup(input: { market: string; kind: 'litter' | 'household'; holderPartyId: string; litterId?: string }, by: string): Promise<PolicyGroup> {
    if (!['litter', 'household'].includes(input.kind)) throw new PolicyError('validation', `Unknown kind '${input.kind}'`);
    this.profile(input.market);
    if ((await this.d.parties.marketOf(input.holderPartyId)) !== input.market) {
      throw new PolicyError('validation', `The party ${input.holderPartyId} does not exist in market ${input.market}`);
    }
    if (input.kind === 'litter' && !/^lit_[A-Za-z0-9]+$/.test(input.litterId ?? '')) throw new PolicyError('validation', 'A litter group needs the litterId');
    if (input.kind === 'household' && input.litterId !== undefined) throw new PolicyError('validation', 'A household group has no litterId');
    const group: PolicyGroup = {
      id: this.d.ids.next('pgr'),
      market: input.market,
      kind: input.kind,
      holderPartyId: input.holderPartyId,
      ...(input.litterId ? { litterId: input.litterId } : {}),
      createdBy: by,
      createdAt: this.d.clock.now(),
      members: [],
    };
    await this.d.store.createGroup(group);
    return this.getGroup(group.id);
  }

  async getGroup(id: string): Promise<PolicyGroup> {
    const g = await this.d.store.getGroup(id);
    if (!g) throw new PolicyError('not_found', `Policy group ${id} does not exist`);
    return g;
  }

  findGroups(filter: { holderPartyId?: string; policyId?: string }): Promise<PolicyGroup[]> {
    return this.d.store.findGroups(filter);
  }

  /**
   * Adds a policy to the group from a day (default today, or the policy's start
   * if later). The group's policyholder must hold the policy that day, and a
   * policy is in one group at a time.
   */
  async addMember(groupId: string, input: { policyId: string; from?: ISODate }, by: string): Promise<PolicyGroup> {
    const g = await this.getGroup(groupId);
    const p = await this.get(input.policyId);
    if (p.market !== g.market) throw new PolicyError('validation', `Policy ${p.id} is not in market ${g.market}`);
    const today = marketDate(p.market, this.d.clock.now());
    const first = p.versions.find((v) => v.status === 'active')?.validFrom;
    const from = input.from ?? (first && first > today ? first : today);
    if (!validDate(from)) throw new PolicyError('validation', 'from must be YYYY-MM-DD');
    const v = p.versions.find((x) => x.status === 'active' && x.validFrom <= from && from < x.validTo);
    if (!v) throw new PolicyError('validation', `Policy ${p.id} is not in force on ${from}`);
    if (v.policyholderPartyId !== g.holderPartyId) throw new PolicyError('validation', `Policy ${p.id} is held by another party on ${from}`);
    await this.d.store.addMember(groupId, { policyId: p.id, from, addedBy: by, addedAt: this.d.clock.now() }).catch(this.translate);
    return this.getGroup(groupId);
  }

  async endMember(groupId: string, policyId: string, input: { to?: ISODate; reason: string }, by: string): Promise<PolicyGroup> {
    const g = await this.getGroup(groupId);
    const m = g.members.find((x) => x.policyId === policyId && !x.to);
    if (!m) throw new PolicyError('conflict', `Policy ${policyId} is not a member of group ${groupId}`);
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new PolicyError('validation', 'A reason is required');
    const to = input.to ?? marketDate(g.market, this.d.clock.now());
    if (!validDate(to) || to < m.from) throw new PolicyError('validation', `to must be a date from ${m.from}`);
    await this.d.store.endMember(groupId, policyId, { to, endedBy: by, endedAt: this.d.clock.now(), reason }).catch(this.translate);
    return this.getGroup(groupId);
  }

  /**
   * A price indication (ADR 0030): what the policy would cost from the start
   * date with these choices. Uses the same tariff and function as issue will.
   * Nothing is stored, and the postal code is not returned, only its zone.
   */
  async quote(input: QuoteInput): Promise<Quote> {
    const profile = this.profile(input.market);
    const today = marketDate(input.market, this.d.clock.now());
    if (!validDate(input.startDate)) throw new PolicyError('validation', 'startDate must be YYYY-MM-DD');
    if (input.startDate < today) throw new PolicyError('validation', 'A policy cannot start before today');
    if ((input.animalId === undefined) === (input.animal === undefined)) throw new PolicyError('validation', 'Give either animalId or animal');
    if (input.policyholderPartyId !== undefined && input.postalCode !== undefined) throw new PolicyError('validation', 'Give policyholderPartyId or postalCode, not both');
    if (input.groupId !== undefined && input.group !== undefined) throw new PolicyError('validation', 'Give groupId or group, not both');
    let group = input.group;
    if (input.groupId !== undefined) {
      const g = await this.getGroup(input.groupId);
      if (g.market !== input.market) throw new PolicyError('validation', `The group ${g.id} is not in market ${input.market}`);
      if (input.policyholderPartyId !== undefined && g.holderPartyId !== input.policyholderPartyId) {
        throw new PolicyError('validation', `The group ${g.id} belongs to another policyholder`);
      }
      group = { kind: g.kind, memberNo: g.members.filter((m) => !m.to).length + 1 };
    }
    if (group && (!['litter', 'household'].includes(group.kind) || !Number.isSafeInteger(group.memberNo) || group.memberNo < 1)) {
      throw new PolicyError('validation', 'group needs kind litter or household, and memberNo 1 or more');
    }
    let animal: { species: string; breed?: string; birthDate: ISODate };
    const given = await this.givenFacts(input.facts, { animal: input.animalId !== undefined, holder: input.policyholderPartyId !== undefined });
    let registered: PriceContext['animal'];
    if (input.animalId !== undefined) {
      const a = await this.d.animals.get(input.animalId);
      if (!a || a.market !== input.market) throw new PolicyError('validation', `The animal ${input.animalId} does not exist in market ${input.market}`);
      if (a.deceasedOn) throw new PolicyError('validation', `The animal ${input.animalId} has died`);
      animal = { species: a.species, ...(a.breed ? { breed: a.breed } : {}), birthDate: a.birthDate };
      registered = animalContext(a);
    } else {
      animal = input.animal!;
      if (!animal.species || !validDate(animal.birthDate)) throw new PolicyError('validation', 'animal needs species and birthDate');
    }
    let postalCode = input.postalCode;
    if (input.policyholderPartyId !== undefined) {
      if ((await this.d.parties.marketOf(input.policyholderPartyId)) !== input.market) {
        throw new PolicyError('validation', `The party ${input.policyholderPartyId} does not exist in market ${input.market}`);
      }
      postalCode = (await this.d.parties.postalCodeOf?.(input.policyholderPartyId)) ?? undefined;
    }
    const offer = await this.d.products.offer(input.productVersion, input.startDate);
    if (!offer) throw new PolicyError('validation', `The product version ${input.productVersion} does not exist`);
    if (!offer.onSale) throw new PolicyError('validation', `${input.productVersion} is not on sale on ${input.startDate}`);
    if (offer.market !== input.market) throw new PolicyError('validation', `${input.productVersion} is not sold in market ${input.market}`);
    if (!offer.species.includes(animal.species)) throw new PolicyError('validation', `${input.productVersion} does not cover ${animal.species}`);
    assertStartAhead(offer, input.startDate, today);
    if (offer.termMonths > profile.maxTermMonths) throw new PolicyError('validation', `${input.productVersion} has terms longer than ${input.market} allows`);
    let chosen: VetCareTerms & { deductibleOption: string };
    try {
      chosen = offer.vetCareTermsFor(input.vetCare ?? {});
    } catch (e) {
      throw new PolicyError('validation', (e as Error).message);
    }
    if (!offer.tariffSeries) throw new PolicyError('conflict', `${input.productVersion} has no tariff; its premium is given by hand`);
    const endDate = addMonths(input.startDate, offer.termMonths);
    const { deductibleOption, ...vetCare } = chosen;
    const life = input.life ? this.lifeForNew(offer, animal, input.life.sum, input.startDate, endDate, input.productVersion) : undefined;
    const pricing = (await this.priceFor(offer, {
      market: input.market,
      productVersion: input.productVersion,
      startDate: input.startDate,
      endDate,
      animal,
      ...(postalCode ? { postalCode } : {}),
      ...(group ? { group } : {}),
      ...(input.campaignCode ? { campaignCode: input.campaignCode } : {}),
      transaction: 'issue',
      annualLimit: vetCare.annualLimit,
      deductibleOption,
      ...(life ? { life } : {}),
    }, {
      ...(registered ? { animal: registered } : {}),
      ...(given ? { given } : {}),
      ...(input.policyholderPartyId !== undefined ? { holder: { partyId: input.policyholderPartyId, onDate: input.startDate, currency: offer.currency } } : {}),
    }))!;
    let underwriting: UnderwritingResult | undefined;
    if (input.answers !== undefined) {
      if (!offer.underwritingSeries) throw new PolicyError('validation', `${input.productVersion} has no underwriting rules, so no answers`);
      underwriting = (await this.underwriteFor(offer.underwritingSeries, today, input.market, animal, input.startDate, input.answers)).result;
    }
    return {
      market: input.market,
      productVersion: input.productVersion,
      startDate: input.startDate,
      endDate,
      vetCare,
      deductibleOption,
      ...(life ? { life } : {}),
      price: pricing.result,
      ...(underwriting ? { underwriting } : {}),
    };
  }

  /**
   * The life cover after a change from a day (ADR 0043). It can always be
   * removed or lowered. It can be added or raised only up to the entry age;
   * an added one counts its waiting period from the day, and a raise keeps the
   * sum before it for an illness within the waiting period.
   */
  private changedLife(offer: ProductOffer, animal: { breed?: string; birthDate: ISODate }, before: LifeTerms | undefined, sum: number, from: ISODate, term: Term): LifeTerms | undefined {
    if (sum === 0) return undefined;
    if (!offer.life) throw new PolicyError('validation', `${term.productVersion} has no life cover`);
    if (!offer.life.sums.includes(sum)) throw new PolicyError('validation', `${term.productVersion} has no life sum ${sum}; it offers ${offer.life.sums.join(', ')}`);
    if (before && sum === before.sum) return before;
    if (before && before.coverTo <= from) throw new PolicyError('validation', `The life cover ended on ${before.coverTo}`);
    if (before && sum < before.sum) {
      // Lower: a raise before it cannot give more than the new sum.
      const raises = (before.raises ?? []).map((r) => ({ ...r, previousSum: Math.min(r.previousSum, sum) })).filter((r) => r.previousSum < sum);
      const { raises: _r, ...rest } = before;
      return { ...rest, sum, ...(raises.length ? { raises } : {}) };
    }
    const age = ageOn(animal.birthDate, from);
    if (age > offer.life.maxEntryAgeYears) throw new PolicyError('validation', `Life cover can be added or raised up to ${offer.life.maxEntryAgeYears} years; the animal is ${age}`);
    if (before) return { ...before, sum, raises: [...(before.raises ?? []), { from, previousSum: before.sum }] };
    const life = lifeTermsFor(offer.life, animal, sum, from, term.endDate);
    if (life === 'not-offered' || life === 'too-old') throw new PolicyError('validation', 'The animal is too old for life cover');
    return life;
  }

  /** Life cover for a new policy (ADR 0043): a sum the product offers, for an animal no older than its entry age. */
  private lifeForNew(offer: ProductOffer, animal: { breed?: string; birthDate: ISODate }, sum: number, startDate: ISODate, endDate: ISODate, productVersion: string): LifeTerms {
    if (!offer.life) throw new PolicyError('validation', `${productVersion} has no life cover`);
    const age = ageOn(animal.birthDate, startDate);
    if (age > offer.life.maxEntryAgeYears) throw new PolicyError('validation', `Life cover can be added up to ${offer.life.maxEntryAgeYears} years; the animal is ${age}`);
    const life = lifeTermsFor(offer.life, animal, sum, startDate, endDate);
    if (life === 'not-offered') throw new PolicyError('validation', `${productVersion} has no life sum ${sum}; it offers ${offer.life.sums.join(', ')}`);
    if (life === 'too-old') throw new PolicyError('validation', 'The animal is too old for life cover');
    return life;
  }

  /**
   * Prices a term with the product's tariff and price terms (ADR 0030), or null
   * when the product has no tariff. The evidence keeps the zone, not the postal code.
   */
  private async priceFor(
    offer: ProductOffer,
    a: {
      market: string;
      productVersion: string;
      startDate: ISODate;
      endDate: ISODate;
      animal: { species: string; breed?: string; birthDate: ISODate };
      postalCode?: string;
      group?: { kind: 'litter' | 'household'; memberNo: number };
      campaignCode?: string;
      /** What the price is for (term.transaction, ADR 0045); a quote prices an issue. */
      transaction: 'issue' | 'change' | 'renewal';
      annualLimit: number;
      deductibleOption: string;
      life?: LifeTerms;
    },
    context: PriceContext = {},
  ): Promise<TermPricing | null> {
    if (!offer.tariffSeries) {
      if (a.campaignCode) throw new PolicyError('validation', `${a.productVersion} has no tariff, so no campaign codes`);
      return null;
    }
    const tariff = await this.d.tariffs?.tariffInForce(offer.tariffSeries, a.startDate);
    if (!tariff) throw new PolicyError('conflict', `The tariff series ${offer.tariffSeries} has no published version in force on ${a.startDate}`);
    let terms: { content: PriceTermsContent | PriceTermsV2Content; ref: TariffRef } | null = null;
    if (offer.priceTermsSeries) {
      terms = (await this.d.tariffs?.priceTermsInForce?.(offer.priceTermsSeries, a.startDate)) ?? null;
      if (!terms) throw new PolicyError('conflict', `The price terms series ${offer.priceTermsSeries} has no published version in force on ${a.startDate}`);
    } else if (a.campaignCode) {
      throw new PolicyError('validation', `${a.productVersion} has no price terms, so no campaign codes`);
    }
    const input: PriceInput = {
      market: a.market,
      species: a.animal.species,
      ...(a.animal.breed ? { breed: a.animal.breed } : {}),
      birthDate: a.animal.birthDate,
      startDate: a.startDate,
      endDate: a.endDate,
      annualLimit: a.annualLimit,
      deductibleOption: a.deductibleOption,
      ...(a.postalCode ? { postalCode: a.postalCode } : {}),
      ...(a.group ? { group: a.group } : {}),
      ...(a.campaignCode ? { campaignCode: a.campaignCode } : {}),
      newPolicy: a.transaction === 'issue',
      transaction: a.transaction,
      ...(a.life ? { life: { sum: a.life.sum, ...(a.life.coverTo < a.endDate ? { coverTo: a.life.coverTo } : {}) } } : {}),
    };
    const facts = await this.priceFacts(context, a.market);
    if (Object.keys(facts).length) input.facts = facts;
    try {
      const result = price(tariff, input, terms ?? undefined);
      const { postalCode: _p, facts: given, ...kept } = input;
      // Only the facts the tariff and price terms read are kept with the price (ADR 0045, GDPR art. 5.1 c).
      const used = result.facts.used ?? {};
      const keptFacts = Object.fromEntries(Object.entries(given ?? {}).filter(([k]) => k in used));
      return { result, input: { ...kept, ...(Object.keys(keptFacts).length ? { facts: keptFacts } : {}), zone: result.facts.zone } };
    } catch (e) {
      if (e instanceof PricingError) throw new PolicyError('validation', e.message);
      throw e;
    }
  }

  /** How often the policy's customer pays, as chosen at issue (ADR 0040). */
  private async paymentIntervalOf(policyId: string): Promise<string | undefined> {
    return (await this.d.store.transactions(policyId)).find((t) => t.type === 'issue')?.issue?.paymentInterval;
  }

  /** The catalog facts for a price (ADR 0045), from the context gathered by the caller and from the ports. */
  private async priceFacts(c: PriceContext, market: string): Promise<Facts> {
    const out: Record<string, FactValue> = { ...(c.given as Record<string, FactValue> | undefined) };
    if (c.animal?.sex) out['animal.sex'] = c.animal.sex;
    if (c.animal?.neutered !== undefined) out['animal.neutered'] = c.animal.neutered;
    for (const [k, v] of Object.entries(c.animal?.fields ?? {})) out[`animal.field.${k}`] = v;
    for (const [k, v] of Object.entries(c.policyFields ?? {})) out[`policy.field.${k}`] = v;
    if (c.paymentInterval) out['term.paymentInterval'] = c.paymentInterval;
    if (c.channel) out['sale.channel'] = c.channel;
    if (c.holder) {
      Object.assign(out, await this.holderFacts(c.holder.partyId, c.holder.onDate, c.holder.policyId));
      const method = await this.d.paymentMethodOf?.(c.holder.partyId, market, c.holder.currency);
      if (method) out['holder.paymentMethod'] = method;
    }
    return out;
  }

  /**
   * The policyholder's relation to the insurer on a day (ADR 0045): whole years
   * since the first start of the policies they hold that have not ended, and
   * how many other policies they hold in force that day.
   */
  private async holderFacts(partyId: string, onDate: ISODate, policyId?: string): Promise<{ 'holder.tenureYears': number; 'holder.otherActivePolicies': number }> {
    let first: ISODate | undefined;
    let others = 0;
    for (const id of await this.d.store.findByPolicyholder(partyId)) {
      const p = await this.d.store.get(id);
      if (!p) continue;
      const held = p.versions.filter((v) => !v.sysTo && v.status === 'active' && v.policyholderPartyId === partyId);
      // The policy being priced continues, even at its renewal before the new term is stored.
      if (id !== policyId && !held.some((v) => v.validTo > onDate)) continue;
      if (id !== policyId && held.some((v) => v.validFrom <= onDate && onDate < v.validTo)) others++;
      const start = held.map((v) => v.validFrom).sort()[0]!;
      if (!first || start < first) first = start;
    }
    return { 'holder.tenureYears': first && first <= onDate ? ageInYears(first, onDate) : 0, 'holder.otherActivePolicies': others };
  }

  /**
   * The facts a channel gave in a price indication (ADR 0045): only those
   * channelGives allows, of the type the catalog says; the animal's from the
   * register when it is registered, the payment method from billing when the
   * policyholder is known.
   */
  private async givenFacts(facts: Record<string, FactValue> | undefined, registered: { animal: boolean; holder: boolean }): Promise<Facts | undefined> {
    if (facts === undefined) return undefined;
    if (!facts || typeof facts !== 'object' || Array.isArray(facts)) throw new PolicyError('validation', 'facts is an object of fact keys and values');
    const catalog = new Map(factCatalog(await (this.d.priceFields?.() ?? Promise.resolve([]))).map((d) => [d.key, d]));
    const problems: string[] = [];
    for (const [key, value] of Object.entries(facts)) {
      const def = catalog.get(key);
      if (!def || !channelGives(key)) problems.push(`The fact ${key} cannot be given`);
      else if (registered.animal && key.startsWith('animal.')) problems.push(`The fact ${key} comes from the animal register`);
      else if (registered.holder && key === 'holder.paymentMethod') problems.push('The fact holder.paymentMethod comes from the payer account');
      else {
        const p = valueProblem(def, value, def.codes && 'values' in def.codes ? def.codes.values : undefined);
        if (p) problems.push(p);
      }
    }
    if (problems.length) throw new PolicyError('validation', problems.join('; '));
    return facts;
  }

  /**
   * The premium to store: the tariff's, or a manual one. A manual premium on a
   * product with a tariff needs a reason and the right to set it; the computed
   * premium is kept next to it.
   */
  private premiumFor(
    pricing: TermPricing | null,
    given: { amount: number; currency: string } | undefined,
    override: { reason: string } | undefined,
    rights: CallerRights,
    by: string,
    currency: string,
  ): { amount: number; pricing?: TermPricing } {
    if (given && (given.currency !== currency || !Number.isSafeInteger(given.amount) || given.amount < 0)) {
      throw new PolicyError('validation', `The premium must be a whole number of minor units in ${currency}`);
    }
    if (!pricing) {
      if (!given) throw new PolicyError('validation', 'premium is required: the product has no tariff');
      return { amount: given.amount };
    }
    if (!given || given.amount === pricing.result.termPremium) return { amount: pricing.result.termPremium, pricing };
    if (!rights.mayOverridePrice) throw new PolicyError('forbidden', 'A premium other than the tariff\'s needs the permission policies:price-override');
    const reason = override?.reason?.trim();
    if (!reason) throw new PolicyError('validation', 'A manual premium needs priceOverride.reason');
    return { amount: given.amount, pricing: { ...pricing, override: { computedPremium: pricing.result.termPremium, reason, by } } };
  }

  /** The policy's group and its place there on the date, for the group discount. */
  private async placeInGroup(policyId: string, onDate: ISODate): Promise<{ kind: 'litter' | 'household'; memberNo: number } | undefined> {
    const inForce = (m: GroupMembership) => m.from <= onDate && (!m.to || onDate < m.to);
    for (const g of await this.d.store.findGroups({ policyId })) {
      const members = g.members.filter(inForce).sort((a, b) => (a.from === b.from ? (a.policyId < b.policyId ? -1 : 1) : a.from < b.from ? -1 : 1));
      const i = members.findIndex((m) => m.policyId === policyId);
      if (i >= 0) return { kind: g.kind, memberNo: i + 1 };
    }
    return undefined;
  }

  /** The note on the transaction's priced step. */
  private pricedNote(p: TermPricing | ImportedPricing | undefined): string {
    if (p && !isTariffPricing(p)) return 'Premium from the old system, kept as it was (ADR 0049)';
    if (!p) return 'Premium given by the caller (the product has no tariff)';
    const ref = p.result.tariff ? `${p.result.tariff.series}@${p.result.tariff.version}` : 'the tariff';
    return p.override ? `Manual premium (${p.override.reason}); the tariff ${ref} gave ${p.override.computedPremium}` : `Priced by ${ref}`;
  }

  /** Cancellations that have not been reversed. */
  async cancellationsInForce(policyId: string): Promise<PolicyTransaction[]> {
    const txs = await this.d.store.transactions(policyId);
    const reversed = new Set(txs.flatMap((t) => (t.reverses ? [t.reverses] : [])));
    return txs.filter((t) => t.type === 'cancel' && !reversed.has(t.id));
  }

  private event(type: PolicyEvent['type'], policyId: string, at: Timestamp, data: Record<string, unknown>): PolicyEvent {
    return { id: this.d.ids.next('pev'), type, policyId, occurredAt: at, data };
  }

  /** A proposal for someone to accept or reject, e.g. the new owner of a sold animal (ADR 0029, 0032). */
  private proposalEvent(p: Proposal): PolicyEvent {
    return this.event('proposal.created', p.policyId, p.createdAt, { proposalId: p.id, kind: p.kind, ...structuredClone(p.details), ...(p.deadline ? { deadline: p.deadline } : {}) });
  }

  private appEvent(type: PolicyEvent['type'], applicationId: string, policyId: string | undefined, at: Timestamp, data: Record<string, unknown>): PolicyEvent {
    return { id: this.d.ids.next('pev'), type, ...(policyId ? { policyId } : {}), applicationId, occurredAt: at, data };
  }

  private offerEvent(type: PolicyEvent['type'], offerId: string, at: Timestamp, data: Record<string, unknown>): PolicyEvent {
    return { id: this.d.ids.next('pev'), type, offerId, occurredAt: at, data };
  }

  /** One event per superseded version, so the claims engine can reassess claims on it. */
  private superseded(policyId: string, at: Timestamp, ids: string[], by: PolicyVersion[]): PolicyEvent[] {
    return ids.map((versionId) => this.event('policy.version_superseded', policyId, at, { versionId, supersededBy: by.map((v) => v.id) }));
  }

  private profile(market: string): MarketProfile {
    const profile = (this.d.profiles ?? MARKET_PROFILES)[market];
    if (!profile) throw new PolicyError('validation', `Petvold has no market profile for '${market}'`);
    return profile;
  }

  private translate = (e: unknown): never => {
    if (e instanceof PolicyConflictError) throw new PolicyError('conflict', e.message);
    throw e;
  };

  /**
   * Issues a policy on a product without underwriting rules: the first term and
   * version in one transaction through the steps draft, priced, underwritten
   * and issued, with the customer's acceptance (ADR 0031). A product with
   * underwriting rules is applied for instead (`apply`).
   */
  async issue(input: IssueInput, by: string, rights: CallerRights = {}): Promise<PolicyRecord> {
    const plan = await this.planIssue(input, by, rights);
    if (plan.offer.underwritingSeries) {
      throw new PolicyError('validation', `${input.productVersion} has underwriting rules: send an application with the answers to its questions`);
    }
    return this.commitIssue(plan, input, by, { riders: [], note: 'Accepted (the product has no underwriting rules)', events: [] });
  }

  /**
   * A whole litter at once (ADR 0007, 0027): one policy per animal, all held by
   * the breeder, in a new litter group, so the group discount counts from the
   * second animal. Every animal is checked first, and if one cannot be insured
   * nothing is made. By default all animals of the litter that are alive;
   * `animalIds` chooses some. Not for a product with health questions, which
   * takes an application per animal.
   */
  async issueLitter(
    litterId: string,
    input: Omit<IssueInput, 'animalId' | 'policyholderPartyId' | 'groupId'> & { animalIds?: string[] },
    by: string,
    rights: CallerRights = {},
  ): Promise<{ group: PolicyGroup; policies: PolicyRecord[] }> {
    const litter = await this.d.animals.litter?.(litterId);
    if (!litter || litter.market !== input.market) throw new PolicyError('not_found', `Litter ${litterId} does not exist in ${input.market}`);
    if ((input as IssueInput).offerId !== undefined) throw new PolicyError('validation', 'A litter is not taken out from an offer');
    const chosen = input.animalIds ?? litter.animalIds;
    if (!chosen.length) throw new PolicyError('validation', 'Choose at least one animal');
    const strangers = chosen.filter((id) => !litter.animalIds.includes(id));
    if (strangers.length) throw new PolicyError('validation', `Not in litter ${litterId}: ${strangers.join(', ')}`);
    const animals: string[] = [];
    for (const id of chosen) {
      const a = await this.d.animals.get(id);
      // An animal that has died is left out when none were chosen; chosen, it is an error.
      if (a?.deceasedOn && a.deceasedOn <= input.startDate) {
        if (input.animalIds) throw new PolicyError('validation', `${id} died on ${a.deceasedOn}`);
        continue;
      }
      animals.push(id);
    }
    if (!animals.length) throw new PolicyError('validation', `No animal in litter ${litterId} can be insured from ${input.startDate}`);
    const { animalIds: _chosen, ...base } = input;
    const each = (animalId: string): IssueInput => ({ ...base, animalId, policyholderPartyId: litter.breederPartyId });
    // Everything is checked before anything is made.
    const problems: string[] = [];
    for (const id of animals) {
      try {
        const plan = await this.planIssue(each(id), by, rights);
        if (plan.offer.underwritingSeries) problems.push(`${id}: ${input.productVersion} has health questions; send an application per animal`);
        else if (await this.insuredOn(id, input.startDate)) problems.push(`${id}: is insured already on ${input.startDate}`);
      } catch (e) {
        if (!(e instanceof PolicyError)) throw e;
        problems.push(`${id}: ${e.message}`);
      }
    }
    if (problems.length) throw new PolicyError('validation', `The litter cannot be insured: ${problems.join('; ')}`);
    const group = await this.createGroup({ market: input.market, kind: 'litter', holderPartyId: litter.breederPartyId, litterId }, by);
    const policies: PolicyRecord[] = [];
    for (const id of animals) policies.push(await this.issue({ ...each(id), groupId: group.id }, by, rights));
    return { group: await this.getGroup(group.id), policies };
  }

  /** Whether an active version of another policy covers the animal on or after the day (ADR 0029: one policy at a time). */
  private async insuredOn(animalId: string, day: ISODate): Promise<boolean> {
    for (const id of await this.d.store.findByAnimal(animalId)) {
      const p = await this.d.store.get(id);
      if (p?.versions.some((v) => v.status === 'active' && v.validTo > day)) return true;
    }
    return false;
  }

  /**
   * An application for a product with underwriting rules (ADR 0031). The rules
   * in force today decide; the application is stored with the evidence. An
   * accepted one, with or without riders, issues the policy in the same
   * transaction. A referred one waits for a person; a declined one keeps its reasons.
   */
  async apply(input: ApplicationInput, by: string, rights: CallerRights = {}): Promise<Application> {
    const plan = await this.planIssue(input, by, rights);
    const series = plan.offer.underwritingSeries;
    if (!series) throw new PolicyError('validation', `${input.productVersion} has no underwriting rules: issue the policy directly`);
    const { result, input: uwInput } = await this.underwriteFor(series, plan.today, input.market, plan.animal, input.startDate, input.answers);
    const id = this.d.ids.next('app');
    const status: ApplicationStatus = result.outcome === 'decline' ? 'declined' : result.outcome === 'refer' ? 'referred' : 'accepted';
    const application: Application = {
      id,
      market: input.market,
      animalId: input.animalId,
      policyholderPartyId: input.policyholderPartyId,
      productVersion: input.productVersion,
      startDate: input.startDate,
      ...(input.vetCare ? { vetCare: structuredClone(input.vetCare) } : {}),
      ...(input.groupId ? { groupId: input.groupId } : {}),
      ...(input.campaignCode ? { campaignCode: input.campaignCode } : {}),
      paymentInterval: plan.paymentInterval,
      ...(plan.fields ? { fields: plan.fields } : {}),
      ...(plan.offerUse ? { offer: plan.offerUse } : {}),
      acceptance: plan.acceptance,
      premium: { amount: plan.premium.amount, currency: plan.offer.currency },
      status,
      ...(status === 'referred' ? { deadline: addDays(plan.today, plan.offer.applicationExpiryDays ?? 30) } : {}),
      underwriting: { input: uwInput, result, engineVersion: this.d.engineVersion ?? 'unknown' },
      receivedBy: by,
      receivedAt: plan.now,
    };
    const received = this.appEvent('application.received', id, undefined, plan.now, { market: input.market, animalId: input.animalId, productVersion: input.productVersion });
    if (status !== 'accepted') {
      // The offer is accepted by the application, whatever its outcome: it can be accepted once (ADR 0047).
      const accepted = plan.offerUse ? this.acceptOffer(plan.offerUse, input.policyholderPartyId, { applicationId: id }, input.market, by, plan.now) : undefined;
      await this.d.store
        .addApplication(
          application,
          [received, this.appEvent(`application.${status}`, id, undefined, plan.now, { outcome: result.outcome, reasons: result.reasons }), ...(accepted ? [accepted.event] : [])],
          accepted?.offerEnd,
        )
        .catch(this.translate);
      return application;
    }
    const riders: Rider[] = result.riders.map((r) => ({
      id: this.d.ids.next('rdr'),
      description: r.description,
      diagnosisCodes: [...r.diagnosisCodes],
      validFrom: input.startDate,
      source: 'underwriting',
      applicationId: id,
      question: r.question,
    }));
    const accepted: Application = { ...application, policyId: plan.policyId };
    const ref = result.rules ? `${result.rules.series}@${result.rules.version}` : 'the underwriting rules';
    await this.commitIssue(plan, input, by, {
      riders,
      application: accepted,
      applicationId: id,
      note: riders.length ? `Accepted with ${riders.length} rider(s) by ${ref} (${id})` : `Accepted by ${ref} (${id})`,
      events: [received, this.appEvent('application.accepted', id, plan.policyId, plan.now, { outcome: result.outcome, riders: riders.length })],
    });
    return accepted;
  }

  async getApplication(id: string): Promise<Application> {
    const a = await this.d.store.getApplication(id);
    if (!a) throw new PolicyError('not_found', `Application ${id} does not exist`);
    return a;
  }

  listApplications(filter: ApplicationFilter = {}): Promise<Application[]> {
    return this.d.store.listApplications(filter);
  }

  /**
   * A person's decision on a referred application (ADR 0031), with the
   * permission policies:underwrite. Accept issues the policy at the premium the
   * customer applied at, with the rules' riders or the person's own. Decline
   * needs a reason code. Both need the grounds.
   */
  async decideApplication(id: string, input: ApplicationDecisionInput, by: string): Promise<Application> {
    const a = await this.waitingApplication(id);
    const now = this.d.clock.now();
    const note = (input.note ?? '').trim();
    if (!note) throw new PolicyError('validation', 'The grounds for the decision (note) are required');
    if (input.outcome === 'decline') {
      if (!/^[a-z][a-z0-9-]{1,63}$/.test(input.reason ?? '')) throw new PolicyError('validation', 'A decline needs a reason code, e.g. ongoing-symptoms');
      if (input.riders !== undefined || input.startDate !== undefined) throw new PolicyError('validation', 'riders and startDate are only for accept');
      const decision: ApplicationDecision = { outcome: 'declined', reason: input.reason!, note, decidedBy: by, decidedAt: now };
      await this.d.store
        .decideApplication(id, decision, [this.appEvent('application.declined', id, undefined, now, { reason: input.reason, decidedBy: by })])
        .catch(this.translate);
      return this.getApplication(id);
    }
    if (input.outcome !== 'accept') throw new PolicyError('validation', `Unknown outcome '${input.outcome}'`);
    if (input.reason !== undefined) throw new PolicyError('validation', 'reason is only for decline');
    const today = marketDate(a.market, now);
    const startDate = input.startDate ?? a.startDate;
    if (!validDate(startDate)) throw new PolicyError('validation', 'startDate must be YYYY-MM-DD');
    if (startDate < today) throw new PolicyError('validation', `The start date ${startDate} has passed: give a later startDate`);
    for (const r of input.riders ?? []) {
      if (!Array.isArray(r.diagnosisCodes) || !r.diagnosisCodes.length || r.diagnosisCodes.some((c) => typeof c !== 'string' || !c)) {
        throw new PolicyError('validation', 'A rider needs diagnosis codes');
      }
      if (!r.description?.trim()) throw new PolicyError('validation', 'A rider needs a description');
    }
    const issueInput: IssueInput = {
      market: a.market,
      animalId: a.animalId,
      policyholderPartyId: a.policyholderPartyId,
      productVersion: a.productVersion,
      startDate,
      ...(a.vetCare ? { vetCare: a.vetCare } : {}),
      ...(a.groupId ? { groupId: a.groupId } : {}),
      ...(a.campaignCode ? { campaignCode: a.campaignCode } : {}),
      ...(a.paymentInterval ? { paymentInterval: a.paymentInterval } : {}),
      ...(a.fields ? { fields: a.fields } : {}),
      // The customer accepted this premium; a different price from the tariff today is kept as a manual one with its reason.
      premium: a.premium,
      priceOverride: { reason: `The premium the customer applied at (${a.id})` },
      acceptance: {
        channel: a.acceptance.channel,
        ...(a.acceptance.reference ? { reference: a.acceptance.reference } : {}),
        acceptedAt: a.acceptance.acceptedAt,
        ...(a.acceptance.documents ? { documents: a.acceptance.documents } : {}),
      },
    };
    const plan = { ...(await this.planIssue(issueInput, by, { mayOverridePrice: true })), acceptance: a.acceptance };
    const base = { validFrom: startDate, applicationId: id };
    const riders: Rider[] = input.riders
      ? input.riders.map((r) => ({ id: this.d.ids.next('rdr'), description: r.description.trim(), diagnosisCodes: [...r.diagnosisCodes].sort(), ...base, source: 'manual' }))
      : a.underwriting.result.riders.map((r) => ({ id: this.d.ids.next('rdr'), description: r.description, diagnosisCodes: [...r.diagnosisCodes], ...base, source: 'underwriting', question: r.question }));
    const decision: ApplicationDecision = { outcome: 'accepted', riders, note, policyId: plan.policyId, decidedBy: by, decidedAt: now };
    await this.commitIssue(plan, issueInput, by, {
      riders,
      applicationId: id,
      decision: { applicationId: id, decision },
      ...(a.offer ? { offerId: a.offer.offerId } : {}),
      note: `Accepted by ${by} after manual underwriting (${id}): ${note}`,
      events: [this.appEvent('application.accepted', id, plan.policyId, now, { decidedBy: by, riders: riders.length })],
    });
    return this.getApplication(id);
  }

  /** The channel withdraws an application that waits for a person, e.g. when the customer no longer wants it. */
  async withdrawApplication(id: string, input: { reason?: string }, by: string): Promise<Application> {
    await this.waitingApplication(id);
    const now = this.d.clock.now();
    const note = input.reason?.trim();
    const decision: ApplicationDecision = { outcome: 'withdrawn', ...(note ? { note } : {}), decidedBy: by, decidedAt: now };
    await this.d.store.decideApplication(id, decision, [this.appEvent('application.withdrawn', id, undefined, now, { by })]).catch(this.translate);
    return this.getApplication(id);
  }

  /** Ends every referred application whose deadline has passed in its market (ADR 0031). */
  async expireApplications(markets: '*' | ReadonlySet<string>, by: string): Promise<Application[]> {
    const now = this.d.clock.now();
    const out: Application[] = [];
    for (const a of await this.d.store.listApplications({ status: 'referred' })) {
      if ((markets !== '*' && !markets.has(a.market)) || !a.deadline || a.deadline >= marketDate(a.market, now)) continue;
      const decision: ApplicationDecision = { outcome: 'expired', note: `Not decided by ${a.deadline}`, decidedBy: by, decidedAt: now };
      await this.d.store.decideApplication(a.id, decision, [this.appEvent('application.expired', a.id, undefined, now, { deadline: a.deadline })]).catch(this.translate);
      out.push(await this.getApplication(a.id));
    }
    return out;
  }

  /**
   * Makes an offer (ADR 0047): prices it as a quote does, and stores the price,
   * which holds until `validUntil`. The postal code gives the zone and is not
   * stored. Health questions are answered when the customer applies.
   */
  async createOffer(input: OfferInput, by: string): Promise<Offer> {
    if (!OFFER_REQUESTED_VIA.includes(input.requestedVia)) throw new PolicyError('validation', `requestedVia must be one of ${OFFER_REQUESTED_VIA.join(', ')}`);
    const r = input.recipient as Partial<{ partyId: string; name: string; email: string; language: string }> | undefined;
    if (!r || typeof r !== 'object') throw new PolicyError('validation', 'recipient is required');
    let recipient: OfferRecipient;
    if (r.partyId !== undefined) {
      if (r.name !== undefined || r.email !== undefined || r.language !== undefined) throw new PolicyError('validation', 'Give recipient.partyId or name, email and language, not both');
      if (input.postalCode !== undefined) throw new PolicyError('validation', "Give postalCode only for a recipient who is not a party; a party's address gives the zone");
      recipient = { partyId: r.partyId };
    } else {
      const name = r.name?.trim();
      const email = r.email?.trim();
      if (!name) throw new PolicyError('validation', 'recipient.name is required');
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PolicyError('validation', 'recipient.email must be an email address');
      const languages = MARKET_LANGUAGES[input.market];
      const language = r.language ?? languages?.[0];
      if (!language || (languages ? !languages.includes(language) : !/^[a-z]{2}$/.test(language))) {
        throw new PolicyError('validation', `recipient.language must be one of ${languages?.join(', ') ?? 'the ISO 639-1 codes'}`);
      }
      recipient = { name, email, language };
    }
    const a = input.animal as OfferAnimal | undefined;
    if (!a || typeof a !== 'object') throw new PolicyError('validation', 'animal is required');
    const animal = { species: a.species, ...(a.breed ? { breed: a.breed } : {}), birthDate: a.birthDate };
    const product = await this.d.products.offer(input.productVersion, input.startDate);
    const paymentInterval = input.paymentInterval ?? product?.defaultPaymentInterval ?? 'year';
    if (product && !(product.paymentIntervals ?? ['year']).includes(paymentInterval)) {
      throw new PolicyError('validation', `${input.productVersion} allows the payment intervals ${(product.paymentIntervals ?? ['year']).join(', ')}`);
    }
    if (input.facts && 'term.paymentInterval' in input.facts) throw new PolicyError('validation', 'Give the payment interval as paymentInterval');
    const quote = await this.quote({
      market: input.market,
      productVersion: input.productVersion,
      startDate: input.startDate,
      animal,
      ...('partyId' in recipient ? { policyholderPartyId: recipient.partyId } : input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
      ...(input.vetCare ? { vetCare: input.vetCare } : {}),
      ...(input.life ? { life: input.life } : {}),
      ...(input.campaignCode ? { campaignCode: input.campaignCode } : {}),
      facts: { ...input.facts, 'term.paymentInterval': paymentInterval },
    });
    const offer = (await this.d.products.offer(input.productVersion, input.startDate))!;
    const now = this.d.clock.now();
    const today = marketDate(input.market, now);
    const days = Math.min(offer.offerValidDays ?? 30, MAX_OFFER_VALID_DAYS);
    const created: Offer = {
      id: this.d.ids.next('ofr'),
      market: input.market,
      productVersion: input.productVersion,
      startDate: quote.startDate,
      endDate: quote.endDate,
      vetCare: quote.vetCare,
      deductibleOption: quote.deductibleOption,
      ...(quote.life ? { life: quote.life } : {}),
      ...(input.campaignCode ? { campaignCode: input.campaignCode } : {}),
      paymentInterval,
      animal: { ...animal, ...(a.name?.trim() ? { name: a.name.trim() } : {}) },
      price: quote.price,
      premium: { amount: quote.price.termPremium, currency: quote.price.currency },
      hasUnderwriting: offer.underwritingSeries !== undefined,
      recipient,
      requestedVia: input.requestedVia,
      validUntil: addDays(today, days),
      status: 'open',
      createdBy: by,
      createdAt: now,
    };
    // No name or email address in the event: it is published to others.
    const event = this.offerEvent('offer.created', created.id, now, {
      market: created.market,
      productVersion: created.productVersion,
      validUntil: created.validUntil,
      premium: created.premium.amount,
      currency: created.premium.currency,
      ...('partyId' in recipient ? { partyId: recipient.partyId } : {}),
    });
    await this.d.store.addOffer(created, [event]).catch(this.translate);
    return this.getOffer(created.id);
  }

  async getOffer(id: string): Promise<Offer> {
    const o = await this.d.store.getOffer(id);
    if (!o) throw new PolicyError('not_found', `Offer ${id} not found`);
    return o;
  }

  listOffers(filter: OfferFilter = {}): Promise<Offer[]> {
    return this.d.store.listOffers(filter);
  }

  /** Withdraws an open offer, with a reason (ADR 0047). */
  async withdrawOffer(id: string, reason: string, by: string): Promise<Offer> {
    if (!reason?.trim()) throw new PolicyError('validation', 'reason is required');
    const o = await this.getOffer(id);
    if (o.status !== 'open') throw new PolicyError('conflict', `Offer ${id} is ${o.status}, not open`);
    const now = this.d.clock.now();
    const end: OfferEnd = { outcome: 'withdrawn', reason: reason.trim(), endedBy: by, endedAt: now };
    await this.d.store.endOffer(id, end, [this.offerEvent('offer.withdrawn', id, now, { market: o.market, reason: end.reason })]).catch(this.translate);
    return this.getOffer(id);
  }

  /**
   * Ties an open offer to a customer a person has identified, e.g. by personal
   * identity number (ADR 0047). Never by the email address alone: two people
   * may share one. The offer then shows on the customer's page, and only that
   * customer may take it out.
   */
  async linkOffer(id: string, input: { partyId: string; reason: string }, by: string): Promise<Offer> {
    const reason = input.reason?.trim();
    if (!reason) throw new PolicyError('validation', 'reason is required: how the customer was identified');
    if (typeof input.partyId !== 'string' || !input.partyId) throw new PolicyError('validation', 'partyId is required');
    const o = await this.getOffer(id);
    if (o.status !== 'open') throw new PolicyError('conflict', `Offer ${id} is ${o.status}, not open`);
    const customer = offerPartyOf(o);
    if (customer) throw new PolicyError('conflict', `Offer ${id} is for party ${customer} already`);
    if ((await this.d.parties.marketOf(input.partyId)) !== o.market) throw new PolicyError('validation', `The party ${input.partyId} does not exist in market ${o.market}`);
    const link: OfferLink = { partyId: input.partyId, reason, linkedBy: by, linkedAt: this.d.clock.now() };
    await this.d.store.linkOffer(id, link, []).catch(this.translate);
    return this.getOffer(id);
  }

  /** Ends every open offer whose last day has passed in its market (ADR 0047). */
  async expireOffers(markets: '*' | ReadonlySet<string>, by: string): Promise<Offer[]> {
    const now = this.d.clock.now();
    const out: Offer[] = [];
    for (const o of await this.d.store.listOffers({ status: 'open' })) {
      if ((markets !== '*' && !markets.has(o.market)) || o.validUntil >= marketDate(o.market, now)) continue;
      const end: OfferEnd = { outcome: 'expired', endedBy: by, endedAt: now };
      await this.d.store.endOffer(o.id, end, [this.offerEvent('offer.expired', o.id, now, { market: o.market, validUntil: o.validUntil })]).catch(this.translate);
      out.push(await this.getOffer(o.id));
    }
    return out;
  }

  /**
   * Erases an offer's personal data (ADR 0047 §6): the recipient's name and
   * email address and the animal's name. An open offer is withdrawn first. An
   * accepted offer belongs to its policy or application and is erased only with
   * its customer. An offer erased already is returned as it is.
   */
  async eraseOffer(id: string, input: { basis: OfferErasureBasis; reason: string }, by: string): Promise<Offer> {
    const reason = (input.reason ?? '').trim();
    if (!reason) throw new PolicyError('validation', 'A reason is required');
    if (!OFFER_ERASURE_BASES.includes(input.basis)) throw new PolicyError('validation', `basis must be one of ${OFFER_ERASURE_BASES.join(', ')}`);
    let o = await this.getOffer(id);
    if (o.erasure) return o;
    if (o.status === 'accepted' && input.basis !== 'party-anonymized') {
      throw new PolicyError('conflict', `Offer ${id} is accepted; it belongs to its policy or application and is erased with its customer`);
    }
    if (o.status === 'open') o = await this.withdrawOffer(id, `Erased: ${reason}`, by);
    const now = this.d.clock.now();
    const erasure: OfferErasure = { basis: input.basis, reason, erasedBy: by, erasedAt: now };
    await this.d.store.eraseOffer(id, erasure, [this.offerEvent('offer.erased', id, now, { market: o.market, basis: input.basis })]).catch(this.translate);
    return this.getOffer(id);
  }

  /**
   * Offers that were not accepted and whose retention has ended (ADR 0047 §6):
   * `days(market)` days after validUntil, counted to the market's date today.
   */
  async offersDueForErasure(markets: '*' | ReadonlySet<string>, days: (market: string) => number): Promise<{ offer: Offer; retainedUntil: ISODate }[]> {
    const now = this.d.clock.now();
    const out: { offer: Offer; retainedUntil: ISODate }[] = [];
    for (const o of await this.d.store.listOffers({ erased: false })) {
      if (o.status !== 'expired' && o.status !== 'withdrawn') continue;
      if (markets !== '*' && !markets.has(o.market)) continue;
      const retainedUntil = addDays(o.validUntil, days(o.market));
      if (retainedUntil < marketDate(o.market, now)) out.push({ offer: o, retainedUntil });
    }
    return out;
  }

  /** A referred application that has not been decided, withdrawn or expired. */
  private async waitingApplication(id: string): Promise<Application> {
    const a = await this.getApplication(id);
    if (a.status !== 'referred') throw new PolicyError('conflict', `Application ${id} is ${a.status}, not waiting for a decision`);
    if (a.deadline && a.deadline < marketDate(a.market, this.d.clock.now())) throw new PolicyError('conflict', `Application ${id} expired after ${a.deadline}`);
    return a;
  }

  /** Runs the underwriting rules in force on the application date (ADR 0031). */
  private async underwriteFor(
    series: string,
    onDate: ISODate,
    market: string,
    animal: { species: string; breed?: string; birthDate: ISODate },
    startDate: ISODate,
    answers: Answer[] | undefined,
  ): Promise<{ result: UnderwritingResult; input: UnderwritingInput }> {
    const rules = await this.d.underwriting?.underwritingInForce(series, onDate);
    if (!rules) throw new PolicyError('conflict', `The underwriting series ${series} has no published version in force on ${onDate}`);
    const input: UnderwritingInput = {
      market,
      species: animal.species,
      ...(animal.breed ? { breed: animal.breed } : {}),
      birthDate: animal.birthDate,
      startDate,
      answers: structuredClone(answers ?? []),
    };
    try {
      return { result: underwrite(rules, input), input };
    } catch (e) {
      if (e instanceof UnderwritingError) throw new PolicyError('validation', e.message);
      throw e;
    }
  }

  /**
   * The price fields about a policy as stored (ADR 0045): each a policy field
   * with a value of its type. A stored value may keep an inactive field or code.
   */
  private async policyFields(values: PriceFieldValues | undefined, stored?: PriceFieldValues): Promise<PriceFieldValues | undefined> {
    if (values === undefined || (typeof values === 'object' && values !== null && Object.keys(values).length === 0)) return undefined;
    const fields = new Map((await (this.d.priceFields?.() ?? Promise.resolve([]))).map((f) => [f.code, f]));
    const problems = priceFieldValueProblems(values, fields, 'policy', stored ? { stored } : {});
    if (problems.length > 0) throw new PolicyError('validation', problems.join('; '));
    return sortedFieldValues(values);
  }

  /** Everything an issue checks and computes before anything is stored. */
  private async planIssue(input: IssueInput, by: string, rights: CallerRights) {
    const profile = this.profile(input.market);
    const now = this.d.clock.now();
    const today = marketDate(input.market, now);
    if (!validDate(input.startDate)) throw new PolicyError('validation', 'startDate must be YYYY-MM-DD');
    if (input.startDate < today) throw new PolicyError('validation', 'A policy cannot start before the day it is issued');
    const acceptance = this.acceptanceOf(input.acceptance, now);

    const animal = await this.d.animals.get(input.animalId);
    if (!animal || animal.market !== input.market) throw new PolicyError('validation', `The animal ${input.animalId} does not exist in market ${input.market}`);
    if (animal.deceasedOn) throw new PolicyError('validation', `The animal ${input.animalId} has died`);
    if ((await this.d.parties.marketOf(input.policyholderPartyId)) !== input.market) {
      throw new PolicyError('validation', `The party ${input.policyholderPartyId} does not exist in market ${input.market}`);
    }

    const offer = await this.d.products.offer(input.productVersion, input.startDate);
    if (!offer) throw new PolicyError('validation', `The product version ${input.productVersion} does not exist`);
    if (offer.termMonths > profile.maxTermMonths) {
      throw new PolicyError('validation', `${input.productVersion} has terms of ${offer.termMonths} months; ${input.market} allows at most ${profile.maxTermMonths}`);
    }
    if (!offer.onSale) throw new PolicyError('validation', `${input.productVersion} is not on sale on ${input.startDate}`);
    if (offer.market !== input.market) throw new PolicyError('validation', `${input.productVersion} is not sold in market ${input.market}`);
    if (!offer.species.includes(animal.species)) throw new PolicyError('validation', `${input.productVersion} does not cover ${animal.species}`);
    assertStartAhead(offer, input.startDate, today);
    checkAcceptedDocuments(acceptance, offer, input.productVersion);
    let vetCare: VetCareTerms & { deductibleOption: string };
    try {
      vetCare = offer.vetCareTermsFor(input.vetCare ?? {});
    } catch (e) {
      throw new PolicyError('validation', (e as Error).message);
    }
    const endDate = addMonths(input.startDate, offer.termMonths);
    const { deductibleOption, ...terms } = vetCare;
    const fields = await this.policyFields(input.fields);
    const life = input.life ? this.lifeForNew(offer, animal, input.life.sum, input.startDate, endDate, input.productVersion) : undefined;
    let group: { kind: 'litter' | 'household'; memberNo: number } | undefined;
    if (input.groupId !== undefined) {
      const g = await this.getGroup(input.groupId);
      if (g.market !== input.market || g.holderPartyId !== input.policyholderPartyId) {
        throw new PolicyError('validation', `The group ${g.id} belongs to another policyholder or market`);
      }
      group = { kind: g.kind, memberNo: g.members.filter((m) => m.from <= input.startDate && (!m.to || input.startDate < m.to)).length + 1 };
    }
    const postalCode = (await this.d.parties.postalCodeOf?.(input.policyholderPartyId)) ?? undefined;
    // How often the customer pays (ADR 0040): billing makes the premium plan from it, and a price may read it (ADR 0045).
    const allowed = offer.paymentIntervals ?? ['year'];
    const offered = input.offerId === undefined ? undefined : (await this.d.store.getOffer(input.offerId))?.paymentInterval;
    const paymentInterval = input.paymentInterval ?? offered ?? offer.defaultPaymentInterval ?? 'year';
    if (!allowed.includes(paymentInterval)) throw new PolicyError('validation', `${input.productVersion} allows the payment intervals ${allowed.join(', ')}`);
    const pricing = await this.priceFor(offer, {
      market: input.market,
      productVersion: input.productVersion,
      startDate: input.startDate,
      endDate,
      animal,
      ...(postalCode ? { postalCode } : {}),
      ...(group ? { group } : {}),
      ...(input.campaignCode ? { campaignCode: input.campaignCode } : {}),
      transaction: 'issue',
      annualLimit: terms.annualLimit,
      deductibleOption,
      ...(life ? { life } : {}),
    }, {
      animal: animalContext(animal),
      ...(fields ? { policyFields: fields } : {}),
      paymentInterval,
      holder: { partyId: input.policyholderPartyId, onDate: input.startDate, currency: offer.currency },
      channel: acceptance.channel,
    });
    const fromOffer = input.offerId === undefined ? undefined : await this.offerToAccept(input, today, animal, pricing, { annualLimit: terms.annualLimit, deductibleOption, life });
    // The offer's premium, when it holds, as a manual price with the offer as its reason (ADR 0047).
    const premium = fromOffer?.use.priceHeld
      ? this.premiumFor(pricing, fromOffer.offer.premium, { reason: `The offer's price (${fromOffer.offer.id})` }, { mayOverridePrice: true }, by, offer.currency)
      : this.premiumFor(pricing, input.premium, input.priceOverride, rights, by, offer.currency);
    return {
      now,
      today,
      animal,
      offer,
      endDate,
      terms,
      deductibleOption,
      life,
      fields,
      premium,
      acceptance,
      paymentInterval,
      offerUse: fromOffer?.use,
      policyId: this.d.ids.next('pol'),
    };
  }

  /**
   * The offer a new policy or application is taken out from (ADR 0047): open,
   * in the market, for this customer if it has one, and whether its price
   * holds. The start date may move within the product's limit.
   */
  private async offerToAccept(
    input: IssueInput,
    today: ISODate,
    animal: { species: string; breed?: string; birthDate: ISODate },
    pricing: TermPricing | null,
    chosen: { annualLimit: number; deductibleOption: string; life?: LifeTerms | undefined },
  ): Promise<{ offer: Offer; use: OfferUse }> {
    if (input.premium !== undefined || input.priceOverride !== undefined) throw new PolicyError('validation', 'Give offerId or premium, not both');
    const o = await this.d.store.getOffer(input.offerId!);
    if (!o || o.market !== input.market) throw new PolicyError('validation', `The offer ${input.offerId} does not exist in market ${input.market}`);
    if (o.status !== 'open') throw new PolicyError('conflict', `Offer ${o.id} is ${o.status}, not open`);
    if (o.validUntil < today) throw new PolicyError('conflict', `Offer ${o.id} was valid until ${o.validUntil}`);
    const customer = offerPartyOf(o);
    if (customer && customer !== input.policyholderPartyId) throw new PolicyError('validation', `Offer ${o.id} is for party ${customer}`);
    const differences: string[] = [];
    if (o.productVersion !== input.productVersion) differences.push('product-version');
    if (
      o.vetCare.annualLimit !== chosen.annualLimit ||
      o.deductibleOption !== chosen.deductibleOption ||
      (o.life?.sum ?? null) !== (chosen.life?.sum ?? null) ||
      (o.campaignCode ?? null) !== (input.campaignCode ?? null)
    ) {
      differences.push('choices');
    }
    if (o.animal.species !== animal.species || (o.animal.breed ?? null) !== (animal.breed ?? null) || o.animal.birthDate !== animal.birthDate) differences.push('animal');
    if (pricing && o.price.facts.zone !== pricing.result.facts.zone) differences.push('zone');
    // A fact the offer's price read with a known value that is another now (ADR 0045). One unknown then, e.g. a
    // customer not yet identified, does not count: the offer was made without it.
    const now = pricing?.result.facts.used ?? {};
    if (pricing && Object.entries(o.price.facts.used ?? {}).some(([k, v]) => v !== null && k in now && now[k] !== v)) differences.push('facts');
    if (input.groupId !== undefined) differences.push('group');
    return { offer: o, use: { offerId: o.id, priceHeld: !differences.length, ...(differences.length ? { differences } : {}) } };
  }

  /** The offer's end as accepted, and its event, for the transaction that takes it out. */
  private acceptOffer(use: OfferUse, partyId: string, acceptedAs: { policyId?: string; applicationId?: string }, market: string, by: string, now: Timestamp) {
    const end: OfferEnd = { outcome: 'accepted', partyId, acceptedAs, endedBy: by, endedAt: now };
    const event = this.offerEvent('offer.accepted', use.offerId, now, { market, partyId, ...acceptedAs, priceHeld: use.priceHeld });
    return { offerEnd: { offerId: use.offerId, end }, event };
  }

  /** Stores a planned issue: the policy, its first term and version, and the application it came from, in one transaction. */
  private async commitIssue(
    plan: Awaited<ReturnType<PolicyService['planIssue']>>,
    input: IssueInput,
    by: string,
    u: { riders: Rider[]; note: string; events: PolicyEvent[]; application?: Application; applicationId?: string; decision?: IssueExtra['decision']; offerId?: string },
  ): Promise<PolicyRecord> {
    const { now, policyId, offer, endDate, premium } = plan;
    const txId = this.d.ids.next('ptx');
    const offerId = plan.offerUse?.offerId ?? u.offerId;
    const policy: Policy = { id: policyId, market: input.market, animalId: input.animalId, inceptionDate: input.startDate, ...(offerId ? { offerId } : {}), createdBy: by, createdAt: now };
    // Taken out from an offer now: the offer is accepted in the same transaction.
    const accepted = plan.offerUse
      ? this.acceptOffer(plan.offerUse, input.policyholderPartyId, { policyId, ...(u.applicationId ? { applicationId: u.applicationId } : {}) }, input.market, by, now)
      : undefined;
    const term: Term = {
      policyId,
      termNo: 1,
      startDate: input.startDate,
      endDate,
      productVersion: input.productVersion,
      currency: offer.currency,
      vetCare: plan.terms,
      deductibleOption: plan.deductibleOption,
      premium: premium.amount,
      riders: u.riders,
      transactionId: txId,
      ...(premium.pricing ? { pricing: premium.pricing } : {}),
      ...(plan.life ? { life: plan.life } : {}),
      ...(plan.fields ? { fields: plan.fields } : {}),
    };
    const version: PolicyVersion = {
      id: this.d.ids.next('pv'),
      policyId,
      validFrom: input.startDate,
      validTo: endDate,
      sysFrom: now,
      policyholderPartyId: input.policyholderPartyId,
      status: 'active',
      termNo: 1,
      transactionId: txId,
    };
    const tx: PolicyTransaction = {
      id: txId,
      policyId,
      type: 'issue',
      steps: [
        { step: 'draft', at: now },
        { step: 'priced', at: now, note: this.pricedNote(premium.pricing) },
        { step: 'underwritten', at: now, note: u.note },
        { step: 'issued', at: now },
      ],
      requestedBy: by,
      requestedAt: now,
      issue: {
        acceptance: plan.acceptance,
        ...(u.applicationId ? { applicationId: u.applicationId } : {}),
        paymentInterval: plan.paymentInterval,
        ...(plan.offerUse ? { offer: plan.offerUse } : {}),
      },
    };
    await this.d.store
      .issue(
        policy,
        term,
        version,
        tx,
        [
          ...u.events,
          this.event('policy.issued', policyId, now, {
            transactionId: txId,
            animalId: input.animalId,
            policyholderPartyId: input.policyholderPartyId,
            productVersion: input.productVersion,
            startDate: input.startDate,
            endDate,
            premium: { amount: premium.amount, currency: offer.currency },
            paymentInterval: plan.paymentInterval,
            ...(u.applicationId ? { applicationId: u.applicationId } : {}),
            ...(offerId ? { offerId } : {}),
            ...(plan.life ? { life: lifeEventData(plan.life, offer.currency) } : {}),
          }),
          ...(accepted ? [accepted.event] : []),
        ],
        { ...(u.application ? { application: u.application } : {}), ...(u.decision ? { decision: u.decision } : {}), ...(accepted ? { offerEnd: accepted.offerEnd } : {}) },
      )
      .catch(this.translate);
    if (input.groupId !== undefined) await this.addMember(input.groupId, { policyId, from: input.startDate }, by);
    return this.get(policyId);
  }

  /** The currency of a product version on a day, or null when it does not exist then: for an import's control totals (ADR 0049). */
  async productCurrency(productVersion: string, on: ISODate): Promise<string | null> {
    return (await this.d.products.offer(productVersion, on))?.currency ?? null;
  }

  /**
   * Checks a policy from the insurer's old system as importPolicy would, without
   * storing it (ADR 0049). Returns the problems, or an empty list. `inFiles`:
   * the animal and the policyholder are in the same import's files and not
   * registered yet, so the animal is as the file has it and the policyholder is
   * taken to exist.
   */
  async checkImport(input: ImportPolicyInput, inFiles: { animal?: { species: string }; policyholder?: boolean } = {}): Promise<string[]> {
    try {
      await this.planImport(input, 'check', inFiles);
      return [];
    } catch (e) {
      if (e instanceof PolicyError) return [e.message];
      throw e;
    }
  }

  /**
   * Stores a policy from the insurer's old system with its history (ADR 0049):
   * the same first day, every term with its product version, choices, premium
   * and exclusions, and a cancellation. The premium is the old system's; no
   * tariff prices it. Silent: no events, so no confirmation, invoice or webhook
   * is made from it; billing gets the payer separately.
   */
  async importPolicy(input: ImportPolicyInput, by: string): Promise<PolicyRecord> {
    const plan = await this.planImport(input, by);
    const { policy, terms, versions, txs, changes, cancelled } = plan;
    // Each term with its first version, then each change with the version from its day.
    const firstOf = (termNo: number) => versions.filter((v) => v.termNo === termNo && v.changeNo === undefined);
    await this.d.store.issue(policy, terms[0]!, firstOf(1)[0]!, txs[0]!, []).catch(this.translate);
    for (const [i, term] of terms.entries()) {
      if (i > 0) await this.d.store.apply(policy.id, [], firstOf(term.termNo), txs[i]!, [], { terms: [term] }).catch(this.translate);
      for (const c of changes.filter((x) => x.change.termNo === term.termNo)) {
        const version = versions.filter((v) => v.termNo === term.termNo && v.changeNo === c.change.changeNo);
        await this.d.store.apply(policy.id, [], version, c.tx, [], { changes: [c.change] }).catch(this.translate);
      }
    }
    if (cancelled) await this.d.store.apply(policy.id, [], [cancelled.version], cancelled.tx, []).catch(this.translate);
    return this.get(policy.id);
  }

  private async planImport(input: ImportPolicyInput, by: string, inFiles: { animal?: { species: string }; policyholder?: boolean } = {}) {
    const fail = (m: string): never => {
      throw new PolicyError('validation', m);
    };
    this.profile(input.market);
    const now = this.d.clock.now();
    const animal = inFiles.animal ? { market: input.market, species: inFiles.animal.species } : await this.d.animals.get(input.animalId);
    if (!animal || animal.market !== input.market) fail(`The animal ${input.animalId} does not exist in market ${input.market}`);
    if (!inFiles.policyholder && (await this.d.parties.marketOf(input.policyholderPartyId)) !== input.market) fail(`The party ${input.policyholderPartyId} does not exist in market ${input.market}`);
    if (!input.terms.length) fail('A policy has at least one term');
    if (!validDate(input.inceptionDate) || input.inceptionDate > input.terms[0]!.startDate) fail('inceptionDate is a date on or before the first term');
    const policyId = this.d.ids.next('pol');
    const terms: Term[] = [];
    const versions: PolicyVersion[] = [];
    const txs: PolicyTransaction[] = [];
    const changes: { change: TermChange & { policyId: string; termNo: number }; tx: PolicyTransaction }[] = [];
    let currency: string | undefined;
    for (const [i, t] of input.terms.entries()) {
      const at = `term ${i + 1}`;
      if (!validDate(t.startDate) || !validDate(t.endDate) || t.endDate <= t.startDate) fail(`${at}: startDate and endDate are dates, the end after the start`);
      if (i > 0 && t.startDate !== input.terms[i - 1]!.endDate) fail(`${at} does not start the day the term before ends (${input.terms[i - 1]!.endDate})`);
      if (t.endDate > addMonths(t.startDate, this.profile(input.market).maxTermMonths)) fail(`${at} is longer than ${input.market} allows`);
      if (!Number.isSafeInteger(t.premium) || t.premium < 0) fail(`${at}: premium is a whole amount in minor units, not negative`);
      const offer = await this.d.products.offer(t.productVersion, t.startDate);
      if (!offer) fail(`${at}: the product version ${t.productVersion} does not exist`);
      if (offer!.market !== input.market) fail(`${at}: ${t.productVersion} is not sold in market ${input.market}`);
      if (!offer!.species.includes(animal!.species)) fail(`${at}: ${t.productVersion} does not cover ${animal!.species}`);
      if (currency && offer!.currency !== currency) fail(`${at}: ${t.productVersion} is in ${offer!.currency}, the terms before in ${currency}`);
      currency = offer!.currency;
      let vetCare: VetCareTerms & { deductibleOption: string };
      try {
        vetCare = offer!.vetCareTermsFor(t.vetCare ?? {});
      } catch (e) {
        return fail(`${at}: ${(e as Error).message}`);
      }
      const { deductibleOption, ...termsOf } = vetCare;
      const riders: Rider[] = (t.riders ?? []).map((r) => {
        if (!r.description?.trim() || !Array.isArray(r.diagnosisCodes) || !r.diagnosisCodes.length) fail(`${at}: an exclusion has a description and diagnosis codes`);
        if (!validDate(r.validFrom) || (r.validTo !== undefined && !validDate(r.validTo))) fail(`${at}: an exclusion's validFrom and validTo are dates`);
        return { id: this.d.ids.next('rdr'), description: r.description.trim(), diagnosisCodes: [...r.diagnosisCodes].sort(), validFrom: r.validFrom, ...(r.validTo ? { validTo: r.validTo } : {}), source: 'manual' as const };
      });
      const txId = this.d.ids.next('ptx');
      const note = `Imported from the old system: ${input.source}`;
      const imported: ImportedPricing = { source: 'import', from: input.source };
      terms.push({ policyId, termNo: i + 1, startDate: t.startDate, endDate: t.endDate, productVersion: t.productVersion, currency: offer!.currency, vetCare: termsOf, deductibleOption, premium: t.premium, riders, transactionId: txId, pricing: imported });
      // Each change cuts the term's versions at its day, as a change made in Petvold does.
      const cuts = [t.startDate, ...(t.changes ?? []).map((c) => c.from), t.endDate];
      for (const [n, c] of (t.changes ?? []).entries()) {
        if (!validDate(c.from) || c.from <= cuts[n]! || c.from >= t.endDate) fail(`${at}: change ${n + 1} is a day within the term, after the one before`);
        if (!Number.isSafeInteger(c.premium) || c.premium < 0) fail(`${at}: change ${n + 1}: premium is a whole amount in minor units, not negative`);
        let changed: VetCareTerms & { deductibleOption: string };
        try {
          changed = offer!.vetCareTermsFor(c.vetCare ?? {});
        } catch (e) {
          return fail(`${at}: change ${n + 1}: ${(e as Error).message}`);
        }
        const { deductibleOption: option, ...vet } = changed;
        const changeTx = this.d.ids.next('ptx');
        changes.push({
          change: { policyId, termNo: i + 1, changeNo: n + 1, from: c.from, vetCare: vet, deductibleOption: option, premium: c.premium, transactionId: changeTx, pricing: imported },
          tx: {
            id: changeTx,
            policyId,
            type: 'change',
            steps: [{ step: 'issued', at: now, note }],
            requestedBy: by,
            requestedAt: now,
            change: { termNo: i + 1, changeNo: n + 1, from: c.from, annualLimit: vet.annualLimit, deductibleOption: option, premium: { amount: c.premium, currency: offer!.currency }, premiumAdjustment: 0, reason: note },
          },
        });
      }
      for (let n = 0; n + 1 < cuts.length; n++) {
        versions.push({
          id: this.d.ids.next('pv'),
          policyId,
          validFrom: cuts[n]!,
          validTo: cuts[n + 1]!,
          sysFrom: now,
          policyholderPartyId: input.policyholderPartyId,
          status: 'active',
          termNo: i + 1,
          ...(n > 0 ? { changeNo: n } : {}),
          transactionId: n > 0 ? changes.find((c) => c.change.termNo === i + 1 && c.change.changeNo === n)!.tx.id : txId,
        });
      }
      txs.push({
        id: txId,
        policyId,
        type: i === 0 ? 'issue' : 'renew',
        steps: [{ step: 'issued', at: now, note }],
        requestedBy: by,
        requestedAt: now,
        ...(i === 0 ? {} : { renewal: { termNo: i + 1, productVersion: t.productVersion, premium: { amount: t.premium, currency: offer!.currency } } }),
      });
    }
    const first = input.terms[0]!.startDate;
    const last = input.terms.at(-1)!.endDate;
    // The animal has no other policy in the same time (ADR 0007).
    for (const other of await this.d.store.findByAnimal(input.animalId)) {
      const o = await this.d.store.get(other);
      if (o?.versions.some((v) => !v.sysTo && v.status === 'active' && v.validFrom < last && first < v.validTo)) fail(`The animal ${input.animalId} already has the policy ${other} for that time`);
    }
    // A cancellation is stored as it ended: the versions stop on its day and a cancelled one follows. Nothing
    // is superseded, as all of it becomes known at once.
    let cancelled: { version: PolicyVersion; tx: PolicyTransaction } | undefined;
    if (input.cancellation) {
      const { effectiveDate, reason } = input.cancellation;
      if (!(CANCELLATION_REASONS as readonly string[]).includes(reason)) fail(`Unknown cancellation reason '${reason}'`);
      if (!validDate(effectiveDate) || effectiveDate <= first || effectiveDate >= last) fail('The cancellation is a day after the first term starts and before the last one ends');
      if (cancelledEarly(input, effectiveDate)) fail('The cancellation is before a change of the same term');
      const txId = this.d.ids.next('ptx');
      for (let k = versions.length - 1; k >= 0; k--) {
        const v = versions[k]!;
        if (v.validFrom >= effectiveDate) versions.splice(k, 1);
        else if (v.validTo > effectiveDate) v.validTo = effectiveDate;
      }
      const inTerm = terms.find((t) => t.startDate <= effectiveDate && effectiveDate < t.endDate)!;
      cancelled = {
        version: { id: this.d.ids.next('pv'), policyId, validFrom: effectiveDate, validTo: last, sysFrom: now, policyholderPartyId: input.policyholderPartyId, status: 'cancelled', termNo: inTerm.termNo, transactionId: txId },
        tx: {
          id: txId,
          policyId,
          type: 'cancel',
          steps: [{ step: 'issued', at: now, note: `Imported from the old system: ${input.source}` }],
          requestedBy: by,
          requestedAt: now,
          supersedes: [],
          cancellation: { reason: reason as CancellationReason, receivedOn: effectiveDate, effectiveDate, refund: { amount: 0, currency: currency! }, note: 'Imported: any refund was made in the old system' },
        },
      };
    }
    const policy: Policy = { id: policyId, market: input.market, animalId: input.animalId, inceptionDate: input.inceptionDate, createdBy: by, createdAt: now };
    return { policy, terms, versions, txs, changes, cancelled };
  }

  /** The customer's acceptance at issue (ADR 0031): a channel, and a time that is not in the future. */
  private acceptanceOf(a: AcceptanceInput | undefined, now: Timestamp): Acceptance {
    const channel = (a?.channel ?? '').trim();
    if (!channel) throw new PolicyError('validation', 'acceptance.channel is required: where the customer accepted the offer');
    const at = Date.parse(a?.acceptedAt ?? '');
    if (Number.isNaN(at)) throw new PolicyError('validation', 'acceptance.acceptedAt must be a timestamp');
    // A few minutes for clocks that differ between the channel and Petvold.
    if (at > Date.parse(now) + 5 * 60_000) throw new PolicyError('validation', 'acceptance.acceptedAt cannot be in the future');
    const reference = a?.reference?.trim();
    const documents = a?.documents === undefined ? undefined : acceptedDocumentsOf(a.documents);
    return { channel, ...(reference ? { reference } : {}), acceptedAt: new Date(at).toISOString(), receivedAt: now, ...(documents?.length ? { documents } : {}) };
  }

  /**
   * The customer's policies, for a caller bound to the customer (ADR 0048): every
   * policy the party holds or has held, and those it holds now or from a day
   * already decided. A cancelled version does not count as holding.
   */
  async customerPolicies(partyId: string, now: Timestamp): Promise<{ all: string[]; current: string[] }> {
    const records = await this.findByPolicyholder(partyId);
    const current = records.filter((p) => {
      const today = marketDate(p.market, now);
      return p.versions.some((v) => !v.sysTo && v.status === 'active' && v.policyholderPartyId === partyId && v.validTo > today);
    });
    return { all: records.map((p) => p.id), current: current.map((p) => p.id) };
  }

  /** The periods the party held a policy, as known now: for retention, to find the party's claims (ADR 0028). */
  async holderPeriods(partyId: string): Promise<{ policyId: string; from: ISODate; to: ISODate }[]> {
    return (await this.findByPolicyholder(partyId)).flatMap((p) =>
      p.versions.filter((v) => v.policyholderPartyId === partyId).map((v) => ({ policyId: p.id, from: v.validFrom, to: v.validTo })),
    );
  }

  /**
   * For retention (ADR 0028), as an ActivitySource: ongoing while the party is
   * the policyholder of a version that has not ended, else the end of the last one.
   */
  async activityOf(partyId: string): Promise<{ ongoing: true } | { lastDate: ISODate } | null> {
    const now = this.d.clock.now();
    const ends: ISODate[] = [];
    for (const p of await this.findByPolicyholder(partyId)) {
      const today = marketDate(p.market, now);
      for (const v of p.versions.filter((x) => x.policyholderPartyId === partyId && x.status === 'active')) {
        if (v.validTo > today) return { ongoing: true };
        ends.push(v.validTo);
      }
    }
    // An application is a relation too: a referred one is ongoing, the others count from the day they were received.
    for (const a of await this.d.store.listApplications({ policyholderPartyId: partyId })) {
      if (a.status === 'referred') return { ongoing: true };
      ends.push(marketDate(a.market, a.decision?.decidedAt ?? a.receivedAt));
    }
    const last = ends.sort().at(-1);
    return last ? { lastDate: last } : null;
  }
}

/** In-memory store, for tests and the dev server without a database. */
export class InMemoryPolicyStore implements PolicyStore {
  private policies: Policy[] = [];
  private terms: Term[] = [];
  private versions: PolicyVersion[] = [];
  private txs: PolicyTransaction[] = [];
  private outbox: (PolicyEvent & { publishedAt?: string })[] = [];
  private proposals: Proposal[] = [];
  private groups: PolicyGroup[] = [];
  private applications: Application[] = [];

  async addApplication(a: Application, events: PolicyEvent[], offerEnd?: { offerId: string; end: OfferEnd }) {
    if (this.applications.some((x) => x.id === a.id)) throw new PolicyConflictError(`Application ${a.id} exists`);
    if (offerEnd) this.checkOfferOpen(offerEnd.offerId);
    this.applications.push(structuredClone(a));
    if (offerEnd) this.offerEnds.set(offerEnd.offerId, structuredClone(offerEnd.end));
    this.outbox.push(...structuredClone(events));
  }

  private checkOfferOpen(offerId: string) {
    if (!this.offers.some((x) => x.id === offerId) || this.offerEnds.has(offerId)) throw new PolicyConflictError(`Offer ${offerId} is not open`);
  }

  private offerLinks = new Map<string, OfferLink>();

  async linkOffer(offerId: string, link: OfferLink, events: PolicyEvent[]) {
    const o = this.offers.find((x) => x.id === offerId);
    if (!o || 'partyId' in o.recipient || this.offerLinks.has(offerId)) throw new PolicyConflictError(`Offer ${offerId} has a customer already`);
    this.checkOfferOpen(offerId);
    this.offerLinks.set(offerId, structuredClone(link));
    this.outbox.push(...structuredClone(events));
  }

  private applicationDecisions = new Map<string, ApplicationDecision>();

  /** The application as read: its decision, if any, sets the status and the policy. */
  private viewOf(a: Application): Application {
    const d = this.applicationDecisions.get(a.id);
    return structuredClone(d ? { ...a, status: d.outcome, decision: d, ...(d.policyId ? { policyId: d.policyId } : {}) } : a);
  }

  async decideApplication(applicationId: string, decision: ApplicationDecision, events: PolicyEvent[]) {
    this.checkDecidable(applicationId);
    this.applicationDecisions.set(applicationId, structuredClone(decision));
    this.outbox.push(...structuredClone(events));
  }

  private checkDecidable(applicationId: string) {
    const a = this.applications.find((x) => x.id === applicationId);
    if (!a || a.status !== 'referred' || this.applicationDecisions.has(applicationId)) throw new PolicyConflictError(`Application ${applicationId} is not waiting for a decision`);
  }

  async getApplication(id: string) {
    const a = this.applications.find((x) => x.id === id);
    return a ? this.viewOf(a) : null;
  }

  async listApplications(f: ApplicationFilter) {
    return this.applications.map((a) => this.viewOf(a)).filter(
        (a) =>
          (!f.status || a.status === f.status) &&
          (!f.market || a.market === f.market) &&
          (!f.animalId || a.animalId === f.animalId) &&
          (!f.policyholderPartyId || a.policyholderPartyId === f.policyholderPartyId),
      );
  }

  private offers: Offer[] = [];
  private offerEnds = new Map<string, OfferEnd>();

  async addOffer(o: Offer, events: PolicyEvent[]) {
    if (this.offers.some((x) => x.id === o.id)) throw new PolicyConflictError(`Offer ${o.id} exists`);
    this.offers.push(structuredClone(o));
    this.outbox.push(...structuredClone(events));
  }

  private offerView(o: Offer): Offer {
    const end = this.offerEnds.get(o.id);
    const link = this.offerLinks.get(o.id);
    return structuredClone({ ...o, ...(end ? { status: end.outcome, end } : {}), ...(link ? { link } : {}) });
  }

  async eraseOffer(offerId: string, erasure: OfferErasure, events: PolicyEvent[]) {
    const o = this.offers.find((x) => x.id === offerId);
    if (!o || !this.offerEnds.has(offerId) || o.erasure) throw new PolicyConflictError(`Offer ${offerId} is open or erased already`);
    const { name: _name, ...animal } = o.animal;
    o.animal = animal;
    if (!('partyId' in o.recipient)) o.recipient = { language: o.recipient.language, erased: true };
    o.erasure = structuredClone(erasure);
    this.outbox.push(...structuredClone(events));
  }

  async getOffer(id: string) {
    const o = this.offers.find((x) => x.id === id);
    return o ? this.offerView(o) : null;
  }

  async listOffers(f: OfferFilter) {
    const email = f.email?.toLowerCase();
    return this.offers.map((o) => this.offerView(o)).filter(
      (o) =>
        (!f.status || o.status === f.status) &&
        (!f.market || o.market === f.market) &&
        (!email || ('email' in o.recipient && o.recipient.email.toLowerCase() === email)) &&
        (!f.partyId || offerPartyOf(o) === f.partyId) &&
        (!f.from || marketDate(o.market, o.createdAt) >= f.from) &&
        (f.erased === undefined || (o.erasure !== undefined) === f.erased),
    );
  }

  async endOffer(offerId: string, end: OfferEnd, events: PolicyEvent[]) {
    const o = this.offers.find((x) => x.id === offerId);
    if (!o || o.status !== 'open' || this.offerEnds.has(offerId)) throw new PolicyConflictError(`Offer ${offerId} is not open`);
    this.offerEnds.set(offerId, structuredClone(end));
    this.outbox.push(...structuredClone(events));
  }

  async createGroup(g: PolicyGroup) {
    this.groups.push(structuredClone(g));
  }

  async getGroup(id: string) {
    const g = this.groups.find((x) => x.id === id);
    return g ? structuredClone(g) : null;
  }

  async findGroups(filter: { holderPartyId?: string; policyId?: string }) {
    return structuredClone(
      this.groups.filter(
        (g) => (!filter.holderPartyId || g.holderPartyId === filter.holderPartyId) && (!filter.policyId || g.members.some((m) => m.policyId === filter.policyId)),
      ),
    );
  }

  async addMember(groupId: string, m: GroupMembership) {
    if (this.groups.some((g) => g.members.some((x) => x.policyId === m.policyId && !x.to))) {
      throw new PolicyConflictError(`Policy ${m.policyId} is already a member of a group`);
    }
    this.groups.find((g) => g.id === groupId)!.members.push(structuredClone(m));
  }

  async endMember(groupId: string, policyId: string, end: { to: ISODate; endedBy: string; endedAt: string; reason: string }) {
    const m = this.groups.find((g) => g.id === groupId)?.members.find((x) => x.policyId === policyId && !x.to);
    if (!m) throw new PolicyConflictError(`Policy ${policyId} is not a member of group ${groupId}`);
    Object.assign(m, { to: end.to, endedBy: end.endedBy, endedAt: end.endedAt, endReason: end.reason });
  }

  async addProposal(p: Proposal, events: PolicyEvent[]) {
    if (this.proposals.some((x) => x.sourceEventId === p.sourceEventId)) return false;
    this.proposals.push(structuredClone(p));
    this.outbox.push(...structuredClone(events));
    return true;
  }

  async getProposal(id: string) {
    const p = this.proposals.find((x) => x.id === id);
    return p ? structuredClone(p) : null;
  }

  async listProposals(filter: { policyId?: string; pending?: boolean }) {
    return structuredClone(
      this.proposals.filter((p) => (!filter.policyId || p.policyId === filter.policyId) && (filter.pending === undefined || filter.pending === !p.decision)),
    );
  }

  async decideProposal(proposalId: string, decision: ProposalDecision) {
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p || p.decision) throw new PolicyConflictError(`Proposal ${proposalId} is already decided`);
    p.decision = structuredClone(decision);
  }

  async get(id: string): Promise<PolicyRecord | null> {
    const p = this.policies.find((x) => x.id === id);
    if (!p) return null;
    return structuredClone({
      ...p,
      terms: this.terms.filter((t) => t.policyId === id).sort((a, b) => a.termNo - b.termNo),
      versions: this.versions.filter((v) => v.policyId === id && !v.sysTo).sort((a, b) => (a.validFrom < b.validFrom ? -1 : 1)),
    });
  }

  async history(id: string) {
    return structuredClone(
      this.versions
        .filter((v) => v.policyId === id)
        .sort((a, b) => (a.sysFrom === b.sysFrom ? (a.validFrom < b.validFrom ? -1 : 1) : a.sysFrom < b.sysFrom ? -1 : 1)),
    );
  }

  async transactions(id: string) {
    return structuredClone(this.txs.filter((t) => t.policyId === id));
  }

  async versionAt(id: string, onDate: ISODate, knownAt?: Timestamp) {
    const known = (v: PolicyVersion) => (knownAt === undefined ? !v.sysTo : v.sysFrom <= knownAt && (!v.sysTo || knownAt < v.sysTo));
    const v = this.versions.find((x) => x.policyId === id && known(x) && x.validFrom <= onDate && onDate < x.validTo);
    return v ? structuredClone(v) : null;
  }

  async findByAnimal(animalId: string) {
    return this.policies.filter((p) => p.animalId === animalId).map((p) => p.id).sort();
  }

  async findByPolicyholder(partyId: string) {
    return [...new Set(this.versions.filter((v) => !v.sysTo && v.policyholderPartyId === partyId).map((v) => v.policyId))].sort();
  }

  async listIssued(filter: { markets?: string[]; from?: ISODate; to?: ISODate }) {
    const day = (t: Timestamp) => t.slice(0, 10);
    return this.policies
      .filter((p) => (!filter.markets || filter.markets.includes(p.market)) && (!filter.from || day(p.createdAt) >= filter.from) && (!filter.to || day(p.createdAt) <= filter.to))
      .map((p) => ({ id: p.id, market: p.market, createdAt: p.createdAt }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : a.id < b.id ? 1 : -1));
  }

  async startingBetween(from: ISODate, to: ISODate) {
    return [...new Set(this.versions.filter((v) => !v.sysTo && from <= v.validFrom && v.validFrom < to).map((v) => v.policyId))].sort();
  }

  async endingBetween(from: ISODate, to: ISODate) {
    const current = this.versions.filter((v) => !v.sysTo);
    return [
      ...new Set(
        current
          .filter((v) => v.status === 'active' && from <= v.validTo && v.validTo <= to)
          .filter((v) => !current.some((n) => n.policyId === v.policyId && n.validFrom === v.validTo))
          .map((v) => v.policyId),
      ),
    ].sort();
  }

  async apply(
    policyId: string,
    supersede: string[],
    add: PolicyVersion[],
    tx: PolicyTransaction,
    events: PolicyEvent[],
    { terms = [], decision, changes = [], endMemberships = [] }: ApplyExtra = {},
  ) {
    if (decision && this.proposals.find((x) => x.id === decision.proposalId)?.decision) throw new PolicyConflictError(`Proposal ${decision.proposalId} is already decided`);
    if (terms.some((t) => this.terms.some((x) => x.policyId === t.policyId && x.termNo === t.termNo))) throw new PolicyConflictError(`Policy ${policyId} has changed`);
    const current = supersede.map((id) => this.versions.find((v) => v.id === id && v.policyId === policyId && !v.sysTo));
    if (current.some((v) => !v)) throw new PolicyConflictError(`Policy ${policyId} has changed`);
    for (const v of current) v!.sysTo = tx.requestedAt;
    this.terms.push(...structuredClone(terms));
    for (const { policyId: pid, termNo, ...c } of structuredClone(changes)) {
      const t = this.terms.find((x) => x.policyId === pid && x.termNo === termNo)!;
      t.changes = [...(t.changes ?? []), c];
    }
    this.versions.push(...structuredClone(add));
    this.txs.push(structuredClone(tx));
    this.outbox.push(...structuredClone(events));
    if (decision) this.proposals.find((x) => x.id === decision.proposalId)!.decision = structuredClone(decision.decision);
    for (const e of endMemberships) {
      const m = this.groups.find((g) => g.id === e.groupId)?.members.find((x) => x.policyId === e.policyId && !x.to);
      if (m) Object.assign(m, { to: e.to, endedBy: e.endedBy, endedAt: e.endedAt, endReason: e.reason });
    }
  }

  async pendingEvents(limit: number) {
    return structuredClone(this.outbox.map((e, i) => ({ ...e, sequence: i + 1 })).filter((e) => !e.publishedAt).slice(0, limit)).map(({ publishedAt: _p, ...e }) => e);
  }

  async markPublished(ids: string[], at: string) {
    for (const e of this.outbox) if (ids.includes(e.id)) e.publishedAt = at;
  }

  async issue(policy: Policy, term: Term, version: PolicyVersion, tx: PolicyTransaction, events: PolicyEvent[], { application, decision, offerEnd }: IssueExtra = {}) {
    if (this.policies.some((p) => p.id === policy.id)) throw new PolicyConflictError(`Policy ${policy.id} exists`);
    if (offerEnd) this.checkOfferOpen(offerEnd.offerId);
    if (application && this.applications.some((x) => x.id === application.id)) throw new PolicyConflictError(`Application ${application.id} exists`);
    if (decision) this.checkDecidable(decision.applicationId);
    const others = new Set(this.policies.filter((p) => p.animalId === policy.animalId).map((p) => p.id));
    const overlap = this.versions.some(
      (v) => others.has(v.policyId) && !v.sysTo && v.status === 'active' && v.validFrom < version.validTo && version.validFrom < v.validTo,
    );
    if (overlap) throw new PolicyConflictError(`The animal ${policy.animalId} already has a policy for that period`);
    this.policies.push(structuredClone(policy));
    this.terms.push(structuredClone(term));
    this.versions.push(structuredClone(version));
    this.txs.push(structuredClone(tx));
    this.outbox.push(...structuredClone(events));
    if (application) this.applications.push(structuredClone(application));
    if (decision) this.applicationDecisions.set(decision.applicationId, structuredClone(decision.decision));
    if (offerEnd) this.offerEnds.set(offerEnd.offerId, structuredClone(offerEnd.end));
  }
}

/**
 * A new policy starts at most the product's maxStartAheadDays after the day of
 * issue (default 90): the price and the underwriting are set on that day.
 */
function assertStartAhead(offer: Pick<ProductOffer, 'maxStartAheadDays'>, startDate: ISODate, today: ISODate): void {
  const days = offer.maxStartAheadDays ?? 90;
  const latest = addDays(today, days);
  if (startDate > latest) throw new PolicyError('validation', `A policy may start at most ${days} days ahead, by ${latest}`);
}
