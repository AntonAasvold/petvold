/**
 * New policy, the guided way for customer service: price first, then the
 * customer, the animal, the health questions, the information and acceptance,
 * payment and a summary to read aloud. Which steps there are, what each is
 * missing and the bodies. Pure; tested with node:test. Nothing is stored until
 * the last step issues the policy or sends the application.
 */
import { toMinorUnits } from './settings-logic.ts';
import { answerProblems, issueProblems, latestStart, needsApplication, type AnswerForm, type IssueForm, type ProductLike } from './policy-form.ts';

export const STEPS = ['price', 'customer', 'animal', 'health', 'acceptance', 'payment', 'summary', 'result'] as const;
export type Step = (typeof STEPS)[number];

/** The steps for the product: the health questions only when it has underwriting rules. */
export const stepsFor = (p: ProductLike | null): Step[] => STEPS.filter((s) => s !== 'health' || needsApplication(p));

/** What is known of the animal before it is chosen or registered: enough for a price. */
export interface Prospect {
  species: string;
  breed: string;
  birthDate: string;
  /** Only for the zone; never stored (TECK-25). */
  postalCode: string;
}

export const emptyProspect = (): Prospect => ({ species: '', breed: '', birthDate: '', postalCode: '' });

/** What a price for a prospect is missing, as message ids. */
export function prospectProblems(x: Prospect, startDate: string, today: string): string[] {
  const out: string[] = [];
  if (!x.species) out.push('animal.needSpecies');
  if (!x.birthDate) out.push('animal.needBirthDate');
  else if (x.birthDate > today) out.push('animal.futureBirth');
  if (!startDate) out.push('policy.needStart');
  else if (startDate < today) out.push('application.startInPast');
  return out;
}

/**
 * The body for POST /v1/quotes. With a chosen animal and customer the API
 * reads them (age, breed, zone, group); before that the prospect is sent.
 */
export function salesQuoteBody(f: IssueForm, p: ProductLike, x: Prospect, answers: { question: string; value: boolean; diagnosisCodes?: string[] }[] = [], facts: Record<string, FactValue> = {}) {
  const animalId = f.animalId.trim();
  const holder = f.policyholderPartyId.trim();
  return {
    market: p.content.market,
    productVersion: p.id,
    startDate: f.startDate,
    ...(animalId ? { animalId } : { animal: { species: x.species, ...(x.breed ? { breed: x.breed } : {}), birthDate: x.birthDate } }),
    ...(holder ? { policyholderPartyId: holder } : x.postalCode.trim() ? { postalCode: x.postalCode.replace(/\s/g, '') } : {}),
    vetCare: { ...(f.annualLimit !== null ? { annualLimit: f.annualLimit } : {}), ...(f.deductible ? { deductible: f.deductible } : {}) },
    ...(f.lifeSum !== null ? { life: { sum: f.lifeSum } } : {}),
    ...(f.campaignCode.trim() ? { campaignCode: f.campaignCode.trim().toUpperCase() } : {}),
    ...(answers.length ? { answers } : {}),
    ...(Object.keys(facts).length ? { facts } : {}),
  };
}

// ---- Facts for the price (ADR 0045) ----

export type FactValue = string | number | boolean;

/** A fact as GET /v1/price-facts gives it, as far as New policy needs it. */
export interface PriceFactLike {
  key: string;
  type: 'integer' | 'boolean' | 'code' | 'date';
  givenByChannel: boolean;
  label?: string;
  active?: boolean;
  values?: { code: string; label?: string; labels: Record<string, string>; active: boolean }[];
  min?: number;
  max?: number;
}

/**
 * The facts the product reads that the seller is asked for: the animal's
 * while it is not registered (then they come from the register), the
 * policy's fields, and the payment method while no customer is chosen (then
 * it comes from the payer account). The payment interval and the channel
 * come from the form, a campaign code from its own field.
 */
export function factsToAsk(read: PriceFactLike[], registered: { animal: boolean; holder: boolean }): PriceFactLike[] {
  return read.filter(
    (f) =>
      f.givenByChannel &&
      !f.key.startsWith('sale.') &&
      f.key !== 'term.paymentInterval' &&
      !(registered.animal && f.key.startsWith('animal.')) &&
      !(registered.holder && f.key === 'holder.paymentMethod'),
  );
}

/** A fact's value from the text typed: undefined when not given, null when not a value of its type. */
export function factValueOf(f: PriceFactLike, text: string | undefined): FactValue | undefined | null {
  const t = (text ?? '').trim();
  if (!t) return undefined;
  if (f.type === 'boolean') return t === 'true' ? true : t === 'false' ? false : null;
  if (f.type === 'integer') {
    if (!/^-?\d+$/.test(t)) return null;
    const n = Number(t);
    return (f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max) ? null : n;
  }
  return t;
}

/** The keys of asked facts whose text is not a value. */
export const badFacts = (asked: PriceFactLike[], text: Record<string, string> = {}): string[] => asked.filter((f) => factValueOf(f, text[f.key]) === null).map((f) => f.key);

/**
 * The facts given for a price indication or an offer: those asked for and
 * given, and the payment interval and the channel when the product reads
 * them. An offer takes its payment interval as paymentInterval instead.
 */
export function givenFacts(f: IssueForm, asked: PriceFactLike[], read: string[], o: { interval?: boolean } = {}): Record<string, FactValue> {
  const out: Record<string, FactValue> = {};
  for (const fact of asked) {
    const v = factValueOf(fact, f.facts?.[fact.key]);
    if (v !== undefined && v !== null) out[fact.key] = v;
  }
  if ((o.interval ?? true) && read.includes('term.paymentInterval') && f.paymentInterval) out['term.paymentInterval'] = f.paymentInterval;
  if (read.includes('sale.channel') && f.channel.trim()) out['sale.channel'] = f.channel.trim();
  return out;
}

/** The fields given for `prefix` (policy.field. or animal.field.), by the field's code, for storing on the policy or the animal. */
export function fieldsOf(facts: Record<string, FactValue>, prefix: 'policy.field.' | 'animal.field.'): Record<string, FactValue> {
  return Object.fromEntries(Object.entries(facts).filter(([k]) => k.startsWith(prefix)).map(([k, v]) => [k.slice(prefix.length), v]));
}

export interface SalesState {
  form: IssueForm;
  prospect: Prospect;
  product: ProductLike | null;
  answers: AnswerForm[];
  /** The chosen animal's birth date, for the life cover's entry age. */
  birthDate?: string;
  /** The chosen customer may not take a policy: restricted, anonymized or ended (TECK-02). */
  holderBlocked?: boolean;
  /** The chosen animal's species, which the product must sell for. */
  animalSpecies?: string;
  /** The chosen animal is insured on the start date already (TECK-05). */
  insured?: boolean;
  /** Facts for the price whose text is not a value (ADR 0045). */
  badFacts?: string[];
}

/** What a step is missing before the next one, as message ids. */
export function stepProblems(step: Step, s: SalesState, today: string, now: string): string[] {
  const f = s.form;
  const p = s.product;
  switch (step) {
    case 'price': {
      const out = f.animalId ? [] : prospectProblems(s.prospect, f.startDate, today);
      if (!p) out.push('policy.needProduct');
      else if (f.startDate > latestStart(p, today)) out.push('policy.startTooFar');
      if (p && !p.content.tariffSeries && toMinorUnits(f.premium, p.content.currency) === null) out.push('policy.needPremium');
      if (f.animalId && f.startDate < today) out.push('application.startInPast');
      if (s.badFacts?.length) out.push('sales.badFact');
      return out;
    }
    case 'customer':
      if (!/^pty_[A-Za-z0-9]{1,64}$/.test(f.policyholderPartyId.trim())) return ['sales.needCustomer'];
      return s.holderBlocked ? ['sales.holderBlocked'] : [];
    case 'animal':
      if (!/^ani_[A-Za-z0-9]+$/.test(f.animalId.trim())) return ['sales.needAnimal'];
      if (p && s.animalSpecies && !sellsFor(p, s.animalSpecies)) return ['sales.speciesNotSold'];
      return s.insured ? ['sales.insured'] : [];
    case 'health':
      return answerProblems(s.answers);
    case 'acceptance':
      return issueProblems(f, p, today, now, s.birthDate).filter((x) => ACCEPTANCE.has(x));
    case 'payment':
      return f.paymentInterval ? [] : ['sales.needInterval'];
    case 'summary':
      return [...issueProblems(f, p, today, now, s.birthDate), ...(needsApplication(p) ? answerProblems(s.answers) : [])];
    case 'result':
      return [];
  }
}

const ACCEPTANCE = new Set(['policy.needChannel', 'policy.badAcceptedAt', 'policy.needDocuments']);

/** The first step with something missing, up to the given one: where "continue" may not pass. */
export function firstOpen(steps: Step[], upTo: Step, s: SalesState, today: string, now: string): Step | null {
  for (const step of steps) {
    if (step === upTo) return null;
    if (stepProblems(step, s, today, now).length) return step;
  }
  return null;
}

/**
 * The steps settled when New policy opened, e.g. the customer and the animal
 * from the animal's page. Continue and back pass over them while nothing is
 * missing in them; the step list still shows them, to go back and change.
 */
export type Given = ReadonlySet<Step>;

/** The step continue goes to: the next one that is not given and settled. */
export function stepAfter(steps: Step[], from: Step, given: Given, s: SalesState, today: string, now: string): Step | undefined {
  return steps.slice(steps.indexOf(from) + 1).find((step) => !given.has(step) || stepProblems(step, s, today, now).length > 0);
}

/** The step back goes to: the one before that is not given and settled. */
export function stepBefore(steps: Step[], from: Step, given: Given, s: SalesState, today: string, now: string): Step | undefined {
  return steps
    .slice(0, steps.indexOf(from))
    .reverse()
    .find((step) => !given.has(step) || stepProblems(step, s, today, now).length > 0);
}

/**
 * What the animal step starts with, from the customer's animals and what the
 * price step was told: the one animal of that species and birth date, chosen;
 * the register form when the customer has no animal of that species; else the
 * choice.
 */
export function animalStepStart(animals: { id: string; species: string; birthDate: string }[], x: Prospect): { choose: string } | 'register' | 'choice' {
  const sameSpecies = animals.filter((a) => a.species === x.species);
  if (!sameSpecies.length) return 'register';
  const same = sameSpecies.filter((a) => a.birthDate === x.birthDate);
  return same.length === 1 ? { choose: same[0]!.id } : 'choice';
}

/** A species matches a product when the product sells for it. */
export const sellsFor = (p: ProductLike, species: string): boolean => !species || p.content.species.includes(species);

/** The final price differs from the indication the customer heard first. */
export const priceChanged = (indication: number | null, final: number | null): boolean => indication !== null && final !== null && indication !== final;


// ---- Offers (ADR 0047) ----

export const REQUESTED_VIA = ['phone', 'email', 'web', 'other'] as const;
export type RequestedVia = (typeof REQUESTED_VIA)[number];

/** Who the offer goes to, when it is not a customer, and how they asked for it. */
export interface OfferForm {
  name: string;
  email: string;
  /** Empty: the market's first language. */
  language: string;
  requestedVia: RequestedVia | '';
  /** The animal's name, for the letter; optional. */
  animalName: string;
}

export const emptyOfferForm = (): OfferForm => ({ name: '', email: '', language: '', requestedVia: '', animalName: '' });

/** What sending the offer is missing, as message ids. To a chosen customer, the name and address are the customer's. */
export function offerFormProblems(o: OfferForm, toCustomer: boolean): string[] {
  const out: string[] = [];
  if (!toCustomer) {
    if (!o.name.trim()) out.push('offer.needName');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email.trim())) out.push('offer.needEmail');
  }
  if (!o.requestedVia) out.push('offer.needRequestedVia');
  return out;
}

/**
 * The body for POST /v1/offers: the choices priced in the first step, for the
 * chosen customer or for a name and email address, with the animal as told or
 * as registered. Nothing else is registered.
 */
export function offerBody(f: IssueForm, p: ProductLike, x: Prospect, o: OfferForm, animal: { species: string; breed?: string; birthDate: string; name?: string } | null, facts: Record<string, FactValue> = {}) {
  const holder = f.policyholderPartyId.trim();
  const a = animal ?? { species: x.species, ...(x.breed ? { breed: x.breed } : {}), birthDate: x.birthDate, ...(o.animalName.trim() ? { name: o.animalName.trim() } : {}) };
  return {
    market: p.content.market,
    productVersion: p.id,
    startDate: f.startDate,
    animal: { species: a.species, ...(a.breed ? { breed: a.breed } : {}), birthDate: a.birthDate, ...(a.name ? { name: a.name } : {}) },
    ...(holder ? {} : x.postalCode.trim() ? { postalCode: x.postalCode.replace(/\s/g, '') } : {}),
    vetCare: { ...(f.annualLimit !== null ? { annualLimit: f.annualLimit } : {}), ...(f.deductible ? { deductible: f.deductible } : {}) },
    ...(f.lifeSum !== null ? { life: { sum: f.lifeSum } } : {}),
    ...(f.campaignCode.trim() ? { campaignCode: f.campaignCode.trim().toUpperCase() } : {}),
    ...(f.paymentInterval ? { paymentInterval: f.paymentInterval } : {}),
    ...(Object.keys(facts).length ? { facts } : {}),
    recipient: holder ? { partyId: holder } : { name: o.name.trim(), email: o.email.trim(), ...(o.language ? { language: o.language } : {}) },
    requestedVia: o.requestedVia as RequestedVia,
  };
}

/** An offer as New policy needs it, to fill in and to compare. */
export interface OfferToTake {
  id: string;
  market: string;
  productVersion: string;
  startDate: string;
  vetCare: { annualLimit: number };
  deductibleOption: string;
  life?: { sum: number };
  campaignCode?: string;
  paymentInterval: string;
  animal: { species: string; breed?: string; birthDate: string; name?: string };
  price: { facts: { zone: string } };
  premium: { amount: number; currency: string };
  partyId?: string;
  validUntil: string;
}

/** The form and the animal as told, filled in from the offer. */
export function fromOffer(o: OfferToTake, f: IssueForm): { form: IssueForm; prospect: Prospect } {
  return {
    form: {
      ...f,
      market: o.market,
      offerId: o.id,
      productVersion: o.productVersion,
      startDate: o.startDate,
      annualLimit: o.vetCare.annualLimit,
      deductible: o.deductibleOption,
      lifeSum: o.life?.sum ?? null,
      campaignCode: o.campaignCode ?? '',
      paymentInterval: o.paymentInterval,
      premium: '',
    },
    prospect: { species: o.animal.species, breed: o.animal.breed ?? '', birthDate: o.animal.birthDate, postalCode: '' },
  };
}

/**
 * Why the offer's price would not hold, as the API decides it at issue (ADR
 * 0047): product-version, choices, animal or zone. Empty: it holds. A group is
 * not chosen here, so it is never a reason.
 */
export function offerDifferences(o: OfferToTake, f: IssueForm, animal: { species: string; breed?: string; birthDate: string } | null, zone: string | undefined): string[] {
  const out: string[] = [];
  if (o.productVersion !== f.productVersion) out.push('product-version');
  if (o.vetCare.annualLimit !== f.annualLimit || o.deductibleOption !== f.deductible || (o.life?.sum ?? null) !== f.lifeSum || (o.campaignCode ?? '') !== f.campaignCode.trim().toUpperCase()) {
    out.push('choices');
  }
  if (animal && (o.animal.species !== animal.species || (o.animal.breed ?? '') !== (animal.breed ?? '') || o.animal.birthDate !== animal.birthDate)) out.push('animal');
  if (zone !== undefined && zone !== o.price.facts.zone) out.push('zone');
  return out;
}
