/**
 * Issuing and changing policies in the back office (ADR 0029, 0031): the
 * forms, what is missing and the bodies. A product with a tariff is priced by
 * Petvold; without one the person gives the premium for a term. A product with
 * underwriting rules takes an application instead. Pure; tested with node:test.
 */
import { toMinorUnits } from './settings-logic.ts';

export interface ProductLike {
  id: string;
  content: {
    market: string;
    currency: string;
    species: string[];
    tariffSeries?: string;
    underwritingSeries?: string;
    vetCare: { annualLimits: number[]; defaultAnnualLimit?: number; deductibles: { code: string; labels?: Record<string, string> }[]; defaultDeductible?: string };
    documents?: { type: 'terms' | 'pre-contract' | 'ipid'; language: string; sha256: string }[];
    policy?: { maxStartAheadDays?: number };
    billing?: { paymentIntervals?: string[]; defaultPaymentInterval?: string };
    /** Life cover the customer may add (ADR 0043). */
    life?: { sums: number[]; maxEntryAgeYears: number };
  };
}

export interface IssueForm {
  market: string;
  animalId: string;
  policyholderPartyId: string;
  productVersion: string;
  startDate: string;
  annualLimit: number | null;
  deductible: string;
  campaignCode: string;
  /** How often the customer pays (ADR 0040). Empty: the product's default. */
  paymentInterval: string;
  /** The life sum chosen, or null for none (ADR 0043). */
  lifeSum: number | null;
  /** In major units as typed, only for a product without a tariff. */
  premium: string;
  channel: string;
  reference: string;
  /** datetime-local, the customer's acceptance as the channel says. */
  acceptedAt: string;
  /** Documents shown, as "type:language". */
  documents: string[];
  /** The offer it is taken out from (ADR 0047). Empty: none. */
  offerId: string;
  /** Facts for the price the seller gives, as typed, by fact key (ADR 0045). */
  facts?: Record<string, string>;
}

export const CHANNELS = ['phone', 'paper', 'web', 'app'] as const;

export const emptyIssue = (today: string, now: string, o: { animalId?: string; holder?: string } = {}): IssueForm => ({
  market: 'SE',
  animalId: o.animalId ?? '',
  policyholderPartyId: o.holder ?? '',
  productVersion: '',
  startDate: today,
  annualLimit: null,
  deductible: '',
  campaignCode: '',
  paymentInterval: '',
  lifeSum: null,
  premium: '',
  channel: 'phone',
  reference: '',
  acceptedAt: now,
  documents: [],
  offerId: '',
});

/** The product's choices as the form's defaults. */
export function withProductDefaults(f: IssueForm, p: ProductLike): IssueForm {
  const v = p.content.vetCare;
  return {
    ...f,
    productVersion: p.id,
    annualLimit: v.defaultAnnualLimit ?? v.annualLimits[0] ?? null,
    deductible: v.defaultDeductible ?? v.deductibles[0]?.code ?? '',
    paymentInterval: p.content.billing?.defaultPaymentInterval ?? 'year',
    lifeSum: null,
    documents: [],
  };
}

/** The intervals the product lets the customer choose (ADR 0040). */
export const paymentIntervalsOf = (p: ProductLike): string[] => p.content.billing?.paymentIntervals ?? ['year'];

/** Whether the product needs an application with health questions instead of issuing directly. */
export const needsApplication = (p: ProductLike | null): boolean => !!p?.content.underwritingSeries;

/** The animal's age in whole years on a day. */
export function ageOn(birthDate: string, day: string): number {
  const years = Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return day.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

/**
 * Whether life cover may be added (ADR 0043): the product has it, and the
 * animal is not older than maxEntryAgeYears on the start day. Without the
 * birth date the API decides.
 */
export function lifeOpen(p: ProductLike | null, birthDate: string | undefined, startDate: string): boolean {
  if (!p?.content.life) return false;
  return !birthDate || !startDate || ageOn(birthDate, startDate) <= p.content.life.maxEntryAgeYears;
}

/** The share of the life sum paid by age, e.g. "100 % from 0, 75 % from 6" with the word for "from". */
export const lifeSharesText = (valueByAge: { fromYears: number; bp: number }[], from: string): string =>
  valueByAge.map((v) => `${v.bp / 100} % ${from} ${v.fromYears}`).join(', ');

/**
 * The life cover's yearly premium in a price's breakdown (ADR 0043). Each
 * step holds the amount after it, so it is the life step less the step before.
 */
export function lifePremiumOf(breakdown: { code: string; amount: number }[] | undefined): number | null {
  const i = (breakdown ?? []).findIndex((b) => b.code === 'life');
  return i > 0 ? breakdown![i]!.amount - breakdown![i - 1]!.amount : null;
}

/** The life choice as the API takes it, when one is made. */
const lifePart = (f: IssueForm) => (f.lifeSum !== null ? { life: { sum: f.lifeSum } } : {});

/** The last day a new policy of the product may start: the product's maxStartAheadDays after today, 90 by default. */
export function latestStart(p: ProductLike, today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + (p.content.policy?.maxStartAheadDays ?? 90));
  return d.toISOString().slice(0, 10);
}

/** What issuing is missing, as message ids. With the birth date, a life sum is checked against the entry age. */
export function issueProblems(f: IssueForm, p: ProductLike | null, today: string, now: string, birthDate?: string): string[] {
  const out: string[] = [];
  if (!/^ani_[A-Za-z0-9]+$/.test(f.animalId.trim())) out.push('policy.needAnimal');
  if (!/^pty_[A-Za-z0-9]{1,64}$/.test(f.policyholderPartyId.trim())) out.push('policy.needHolder');
  if (!p) out.push('policy.needProduct');
  if (!f.startDate) out.push('policy.needStart');
  else if (f.startDate < today) out.push('application.startInPast');
  else if (p && f.startDate > latestStart(p, today)) out.push('policy.startTooFar');
  if (p && !p.content.tariffSeries && toMinorUnits(f.premium, p.content.currency) === null) out.push('policy.needPremium');
  if (f.lifeSum !== null && !lifeOpen(p, birthDate, f.startDate)) out.push('policy.lifeTooOld');
  if (!f.channel.trim()) out.push('policy.needChannel');
  if (!f.acceptedAt || f.acceptedAt > now) out.push('policy.badAcceptedAt');
  const docs = p?.content.documents ?? [];
  if (docs.length) {
    const shown = new Set(f.documents.map((d) => d.split(':')[0]));
    if (!shown.has('terms') || !shown.has('pre-contract')) out.push('policy.needDocuments');
  }
  return out;
}

/** The body for POST /v1/policies. `acceptedAt` from datetime-local is read in the browser's time zone. */
export function issueBody(f: IssueForm, p: ProductLike, fields: Record<string, string | number | boolean> = {}) {
  const docs = (p.content.documents ?? []).filter((d) => f.documents.includes(`${d.type}:${d.language}`));
  const premium = p.content.tariffSeries ? null : toMinorUnits(f.premium, p.content.currency);
  return {
    market: p.content.market,
    animalId: f.animalId.trim(),
    policyholderPartyId: f.policyholderPartyId.trim(),
    productVersion: p.id,
    startDate: f.startDate,
    vetCare: { ...(f.annualLimit !== null ? { annualLimit: f.annualLimit } : {}), ...(f.deductible ? { deductible: f.deductible } : {}) },
    ...lifePart(f),
    ...(premium !== null ? { premium: { amount: premium, currency: p.content.currency } } : {}),
    ...(f.campaignCode.trim() ? { campaignCode: f.campaignCode.trim().toUpperCase() } : {}),
    ...(f.paymentInterval ? { paymentInterval: f.paymentInterval as 'year' | 'half-year' | 'quarter' | 'month' } : {}),
    ...(f.offerId ? { offerId: f.offerId } : {}),
    ...(Object.keys(fields).length ? { fields } : {}),
    acceptance: {
      channel: f.channel.trim(),
      ...(f.reference.trim() ? { reference: f.reference.trim() } : {}),
      acceptedAt: new Date(f.acceptedAt).toISOString(),
      ...(docs.length ? { documents: docs.map((d) => ({ type: d.type, language: d.language, sha256: d.sha256 })) } : {}),
    },
  };
}

export const CANCELLATION_REASONS = ['customer-term-end', 'customer-immediate', 'withdrawal', 'need-ceased', 'insurer-term-end', 'insurer-breach', 'unpaid-premium'] as const;
export type CancellationReason = (typeof CANCELLATION_REASONS)[number];

export interface CancelForm {
  reason: CancellationReason | '';
  receivedOn: string;
  effectiveDate: string;
  note: string;
}

/** What a cancellation is missing: need-ceased needs the day and a note; a breach needs a note. */
export function cancelProblems(f: CancelForm, today: string): string[] {
  const out: string[] = [];
  if (!f.reason) out.push('policy.needCancelReason');
  if (f.receivedOn && f.receivedOn > today) out.push('policy.futureReceived');
  if (f.reason === 'need-ceased' && !f.effectiveDate) out.push('policy.needEffective');
  if ((f.reason === 'need-ceased' || f.reason === 'insurer-breach') && !f.note.trim()) out.push('policy.needNote');
  return out;
}

export function cancelBody(f: CancelForm) {
  return {
    reason: f.reason as CancellationReason,
    ...(f.receivedOn ? { receivedOn: f.receivedOn } : {}),
    ...(f.effectiveDate && (f.reason === 'need-ceased' || f.reason === 'customer-immediate') ? { effectiveDate: f.effectiveDate } : {}),
    ...(f.note.trim() ? { note: f.note.trim() } : {}),
  };
}

export interface ChangeForm {
  from: string;
  annualLimit: number | null;
  deductible: string;
  /** The life sum from the day, 0 for none (ADR 0043). Sent only when it differs from the sum now. */
  lifeSum?: number;
  premium: string;
  reason: string;
  /** The price fields from the day, all of them (ADR 0045). Omitted: as before. */
  fields?: Record<string, string | number | boolean>;
}

/** The life cover a term has after its changes (ADR 0043), or undefined for none. */
export function currentLife<L extends { sum: number }>(t: { life?: L; changes?: { life?: L; lifeRemoved?: boolean }[] }): L | undefined {
  let life = t.life;
  for (const c of t.changes ?? []) {
    if (c.lifeRemoved) life = undefined;
    else if (c.life) life = c.life;
  }
  return life;
}

/** The price fields a term has after its changes (ADR 0045): a change holds all of them. */
export function currentFields<V>(t: { fields?: Record<string, V>; changes?: { fields?: Record<string, V> }[] }): Record<string, V> {
  const changes = t.changes ?? [];
  return (changes.length ? changes.at(-1)!.fields : t.fields) ?? {};
}

/** The life sum a term has after its changes, 0 for none. */
export const currentLifeSum = (t: Parameters<typeof currentLife>[0]): number => currentLife(t)?.sum ?? 0;

/** What a change of choices is missing: from today, a reason, and a premium without a tariff. */
export function changeProblems(f: ChangeForm, today: string, priced: boolean, currency: string): string[] {
  const out: string[] = [];
  if (!f.from || f.from < today) out.push('policy.changeFrom');
  if (!priced && toMinorUnits(f.premium, currency) === null) out.push('policy.needPremium');
  if (!f.reason.trim()) out.push('settings.needReason');
  return out;
}

export function changeBody(f: ChangeForm, priced: boolean, currency: string, lifeNow = 0) {
  const premium = priced ? null : toMinorUnits(f.premium, currency);
  return {
    from: f.from,
    vetCare: { ...(f.annualLimit !== null ? { annualLimit: f.annualLimit } : {}), ...(f.deductible ? { deductible: f.deductible } : {}) },
    ...(f.lifeSum !== undefined && f.lifeSum !== lifeNow ? { life: { sum: f.lifeSum } } : {}),
    ...(premium !== null ? { premium: { amount: premium, currency } } : {}),
    ...(f.fields ? { fields: f.fields } : {}),
    reason: f.reason.trim(),
  };
}

/** The latest transaction is a cancellation: only then may it be reversed. */
export function reversibleCancellation<T extends { id: string; type: string; requestedAt: string }>(transactions: T[]): T | undefined {
  const latest = [...transactions].sort((a, b) => (a.requestedAt < b.requestedAt ? -1 : a.requestedAt > b.requestedAt ? 1 : 0)).at(-1);
  return latest?.type === 'cancel' ? latest : undefined;
}

/** An answer to one underwriting question (ADR 0031): yes or no, and for a diagnoses question answered yes the codes. */
export interface AnswerForm {
  question: string;
  type: 'boolean' | 'diagnoses';
  value: boolean | null;
  /** Comma or space separated diagnosis codes, for a diagnoses question answered yes. */
  diagnoses: string;
}

export const answersFor = (questions: { id: string; type: 'boolean' | 'diagnoses' }[]): AnswerForm[] =>
  questions.map((q) => ({ question: q.id, type: q.type, value: null, diagnoses: '' }));

const codes = (s: string) => s.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);

/** What the answers are missing: every question answered, and diagnoses named when declared. */
export function answerProblems(answers: AnswerForm[]): string[] {
  const out: string[] = [];
  if (answers.some((a) => a.value === null)) out.push('policy.needAnswers');
  if (answers.some((a) => a.type === 'diagnoses' && a.value === true && !codes(a.diagnoses).length)) out.push('policy.needDiagnoses');
  return out;
}

/** The answers as the API takes them. */
export function answersBody(answers: AnswerForm[]) {
  return answers
    .filter((a) => a.value !== null)
    .map((a) => ({ question: a.question, value: a.value as boolean, ...(a.type === 'diagnoses' && a.value && codes(a.diagnoses).length ? { diagnosisCodes: codes(a.diagnoses) } : {}) }));
}

/** The body for POST /v1/applications: the same as issuing, with the answers. */
export function applicationBody(f: IssueForm, p: ProductLike, answers: AnswerForm[], fields: Record<string, string | number | boolean> = {}) {
  return { ...issueBody(f, p, fields), answers: answersBody(answers) };
}

/**
 * Whether the animal is insured on or after the start date: the policy, and
 * the first day a new one may start (the day the insured period ends). An
 * animal is insured once at a time (ADR 0029). null: free from the start date.
 */
export function insuredFrom(
  policies: { id: string; versions: { validFrom: string; validTo: string; status: string; sysTo?: string }[] }[],
  startDate: string,
): { policyId: string; freeFrom: string } | null {
  let out: { policyId: string; freeFrom: string } | null = null;
  for (const p of policies) {
    for (const v of p.versions) {
      if (v.sysTo || v.status !== 'active' || v.validTo <= startDate) continue;
      if (!out || v.validTo > out.freeFrom) out = { policyId: p.id, freeFrom: v.validTo };
    }
  }
  return out;
}
