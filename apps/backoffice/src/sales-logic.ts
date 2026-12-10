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
export function salesQuoteBody(f: IssueForm, p: ProductLike, x: Prospect, answers: { question: string; value: boolean; diagnosisCodes?: string[] }[] = []) {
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
  };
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

/** A species matches a product when the product sells for it. */
export const sellsFor = (p: ProductLike, species: string): boolean => !species || p.content.species.includes(species);

/** The final price differs from the indication the customer heard first. */
export const priceChanged = (indication: number | null, final: number | null): boolean => indication !== null && final !== null && indication !== final;

