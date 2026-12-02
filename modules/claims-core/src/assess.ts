import type {
  Assessment,
  AssessmentInput,
  Calculation,
  Claim,
  ClaimsRules,
  DeductiblePeriod,
  ISODate,
  Outcome,
  MinorUnits,
  PolicySnapshot,
  RuleResult,
  VetCareTerms,
} from './types.ts';
import { addDays, applyBp, assertDate, assertMinorUnits, dateLt, dateLte } from '@petvold/common';
import { sha256 } from './util.ts';

/**
 * The calculation model this code implements (ADR 0018). Stored with every
 * decision. A change that alters results for stored decisions is a new model;
 * old models stay so stored decisions can be recalculated.
 */
export const CALCULATION_MODEL = 'vet-care.v1';

export function validateClaim(claim: Claim): void {
  assertDate(claim.treatmentFrom, 'treatmentFrom');
  assertDate(claim.treatmentTo, 'treatmentTo');
  if (claim.treatmentTo < claim.treatmentFrom) throw new Error('treatmentTo is before treatmentFrom');
  if (!/^[A-Z]{2}$/.test(claim.market)) throw new Error(`market: invalid market code '${claim.market}'`);
  if (!/^[A-Z]{3}$/.test(claim.currency)) throw new Error(`currency: invalid currency code '${claim.currency}'`);
  if (claim.kind === 'life') {
    // A life claim (ADR 0043): the day it died, why, and no invoice lines.
    const l = claim.life;
    if (!l || !['illness', 'accident'].includes(l.cause) || typeof l.euthanized !== 'boolean' || typeof l.vetStatement !== 'boolean') {
      throw new Error('A life claim needs life with cause (illness or accident), euthanized and vetStatement');
    }
    if (claim.treatmentFrom !== claim.treatmentTo) throw new Error('A life claim has one date, the day the animal died: treatmentFrom and treatmentTo must be the same');
    if (claim.lines.length > 0) throw new Error('A life claim has no invoice lines');
    return;
  }
  if (claim.life !== undefined) throw new Error('life is only for a life claim (kind: life)');
  if (claim.lines.length === 0) throw new Error('The claim has no invoice lines');
  for (const l of claim.lines) {
    assertMinorUnits(l.amount, `lines[${l.id}].amount`);
    if (l.amount < 0) throw new Error(`lines[${l.id}].amount must not be negative`);
    if (l.vat !== undefined) {
      assertMinorUnits(l.vat, `lines[${l.id}].vat`);
      if (l.vat < 0 || l.vat > l.amount) throw new Error(`lines[${l.id}].vat must be between 0 and amount`);
    }
  }
}

/** The animal's age in whole years on a date. */
export function ageInYears(birthDate: ISODate, onDate: ISODate): number {
  const [by, bm, bd] = birthDate.split('-').map(Number) as [number, number, number];
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

/**
 * Which deductible period a claim belongs to, per the product's deductible model.
 * null means the fixed deductible is charged on every claim and no period is tracked.
 */
export function deductibleScope(
  claim: Claim,
  policy: PolicySnapshot,
  diagnosisGroup: string | null,
): { diagnosisGroup: string; validFrom: ISODate; validTo: ISODate } | null {
  // A life claim has no deductible (ADR 0043).
  if (claim.kind === 'life') return null;
  const d = policy.vetCare?.deductible;
  if (!d) return null;
  switch (d.fixedPer) {
    case 'claim':
      return null;
    case 'policy_year':
      return { diagnosisGroup: '*', validFrom: policy.policyYearStart, validTo: policy.policyYearEnd };
    case 'period': {
      if (!d.periodDays) throw new Error('The "period" deductible model requires periodDays');
      const fullLength = addDays(claim.treatmentFrom, d.periodDays);
      const endsAtRenewal = d.periodEndsAtRenewal === true && dateLt(policy.policyYearEnd, fullLength);
      return {
        diagnosisGroup: diagnosisGroup ?? `code:${claim.diagnosisCode}`,
        validFrom: claim.treatmentFrom,
        validTo: endsAtRenewal ? policy.policyYearEnd : fullLength,
      };
    }
  }
}

/**
 * Assesses a claim. Deterministic: the same input always gives the same
 * assessment and the same inputHash, so decisions can be reproduced exactly.
 */
export function assess(input: AssessmentInput): Assessment {
  const { claim, policy, rules } = input;
  validateClaim(claim);
  if (claim.kind === 'life') return assessLife(input);

  const out: RuleResult[] = [];
  const rule = (code: RuleResult['code'], status: RuleResult['status'], reason: string, params: RuleResult['params'] = {}) =>
    out.push({ code, status, reason, params });

  const diagnosisGroup = rules.diagnosisGroups[claim.diagnosisCode] ?? null;
  const base = {
    claimId: claim.id,
    market: claim.market,
    currency: claim.currency,
    policyVersionId: policy?.policyVersionId ?? null,
    productVersion: policy?.productVersion ?? null,
    rulesVersion: rules.rulesVersion,
    diagnosisGroup,
    inputHash: sha256(input),
  };
  const stop = (): Assessment => ({ ...base, rules: out, calculation: null, proposedOutcome: 'rejected', mode: 'manual' });

  // 1. Policy version in force on the treatment date
  if (!policy) {
    rule('POLICY_FOUND', 'fail', 'policy.not_found', { date: claim.treatmentFrom });
    return stop();
  }
  rule('POLICY_FOUND', 'pass', 'policy.found', { version: policy.policyVersionId, date: claim.treatmentFrom });

  // 2. Market and currency must match – we never convert currency in a claim
  if (claim.market !== policy.market || claim.market !== rules.market) {
    rule('MARKET_CURRENCY', 'fail', 'market.mismatch', { claimMarket: claim.market, policyMarket: policy.market });
    return stop();
  }
  if (claim.currency !== policy.currency) {
    rule('MARKET_CURRENCY', 'fail', 'currency.mismatch', { claimCurrency: claim.currency, policyCurrency: policy.currency });
    return stop();
  }
  rule('MARKET_CURRENCY', 'pass', 'market.ok', { market: claim.market, currency: claim.currency });

  if (policy.animalId !== claim.animalId) rule('ANIMAL_MATCHES', 'fail', 'animal.mismatch');

  if (policy.status !== 'active') {
    rule('POLICY_ACTIVE', 'fail', 'policy.inactive');
  } else if (policy.validTo && !dateLt(claim.treatmentTo, policy.validTo)) {
    // The treatment goes past this version. If the policy goes on without a break, e.g. renewed, the claim
    // belongs to the year the treatment began and needs no person (ADR 0044); otherwise a person looks.
    if (input.coveredThroughTreatment) rule('POLICY_ACTIVE', 'pass', 'policy.continues_during_treatment', { validTo: policy.validTo });
    else rule('POLICY_ACTIVE', 'review', 'policy.ends_during_treatment', { validTo: policy.validTo });
  } else {
    rule('POLICY_ACTIVE', 'pass', 'policy.active');
  }

  // 3. Coverage
  const terms = policy.vetCare;
  if (!terms) {
    rule('COVERAGE', 'fail', 'coverage.missing', { coverage: 'vet_care' });
    return stop();
  }
  rule('COVERAGE', 'pass', 'coverage.ok', { coverage: 'vet_care' });

  // 4. Waiting period
  const waitingEnds = addDays(policy.inceptionDate, terms.waitingPeriodDays);
  if (dateLt(claim.treatmentFrom, waitingEnds)) rule('WAITING_PERIOD', 'fail', 'waiting.within', { endsOn: waitingEnds });
  else rule('WAITING_PERIOD', 'pass', 'waiting.passed');

  // 5. Diagnosis known to the product's rules
  if (!diagnosisGroup) rule('DIAGNOSIS_KNOWN', 'review', 'diagnosis.unknown', { diagnosisCode: claim.diagnosisCode });
  else rule('DIAGNOSIS_KNOWN', 'pass', 'diagnosis.known', { diagnosisGroup });

  // 6. Riders: exact code = excluded, same diagnosis group = possible link
  out.push(...riderRules(claim, policy, rules, diagnosisGroup));

  // 7. Calculation
  const usePeriod = terms.deductible.fixedPer !== 'claim';
  const calculation = calculate(claim, policy, terms, rules, usePeriod ? input.openDeductiblePeriod : null, input.consumedBefore, input.raisePaidInPeriod === true);
  if (calculation.cappedByLimit) {
    rule('LIMIT', 'info', 'limit.capped', { remaining: calculation.remainingBefore, currency: claim.currency });
  }

  const proposedOutcome = proposeOutcome(out, calculation);
  const allClear = out.every((r) => r.status === 'pass' || r.status === 'info');
  const mode = allClear && proposedOutcome !== 'rejected' && calculation.payout <= rules.autoSettleMax ? 'auto' : 'manual';

  return { ...base, rules: out, calculation, proposedOutcome, mode };
}

function riderRules(claim: Claim, policy: PolicySnapshot, rules: ClaimsRules, diagnosisGroup: string | null): RuleResult[] {
  const out: RuleResult[] = [];
  const active = policy.riders.filter(
    (r) => dateLte(r.validFrom, claim.treatmentFrom) && (!r.validTo || dateLt(claim.treatmentFrom, r.validTo)),
  );
  const codes = new Set([claim.diagnosisCode, ...claim.lines.flatMap((l) => (l.diagnosisCode ? [l.diagnosisCode] : []))]);

  for (const rider of active) {
    if (rider.diagnosisCodes.some((c) => codes.has(c))) {
      out.push({ code: 'RIDER', status: 'fail', reason: 'rider.excluded', params: { riderId: rider.id, description: rider.description } });
      continue;
    }
    const riderGroups = new Set(rider.diagnosisCodes.map((c) => rules.diagnosisGroups[c]).filter(Boolean));
    if (diagnosisGroup && riderGroups.has(diagnosisGroup)) {
      out.push({
        code: 'RIDER',
        status: 'review',
        reason: 'rider.possible',
        params: { riderId: rider.id, description: rider.description, diagnosisGroup },
      });
    }
  }
  if (out.length === 0) out.push({ code: 'RIDER', status: 'pass', reason: 'rider.none', params: {} });
  return out;
}

export function variableBpFor(terms: VetCareTerms, ageYears: number): number {
  const steps = (terms.deductible.variableBpByAge ?? []).filter((s) => ageYears >= s.fromAgeYears);
  return steps.reduce((bp, s) => Math.max(bp, s.bp), terms.deductible.variableBp);
}

export function calculate(
  claim: Claim,
  policy: PolicySnapshot,
  terms: VetCareTerms,
  rules: ClaimsRules,
  openPeriod: DeductiblePeriod | null,
  consumedBefore: MinorUnits,
  raisePaidInPeriod = false,
): Calculation {
  const nonReimb = new Set(rules.nonReimbursableCategories);
  const billed = claim.lines.reduce((s, l) => s + l.amount, 0);
  const nonReimbursableLines = claim.lines.filter((l) => nonReimb.has(l.category));
  const nonReimbursable = nonReimbursableLines.reduce((s, l) => s + l.amount, 0);
  const vatExcluded = rules.vatReimbursable
    ? 0
    : claim.lines.filter((l) => !nonReimb.has(l.category)).reduce((s, l) => s + (l.vat ?? 0), 0);
  const base = billed - nonReimbursable - vatExcluded;

  const d = terms.deductible;
  const chargeFixed = d.fixedPer === 'claim' || openPeriod === null;
  // A fixed deductible raised at the renewal, within a period opened before it: the difference, once (ADR 0044).
  const raise =
    !chargeFixed && d.fixedPer === 'period' && d.raiseInOpenPeriod === true && openPeriod?.fixed !== undefined && openPeriod.validFrom < policy.policyYearStart && !raisePaidInPeriod
      ? Math.max(0, d.fixed - openPeriod.fixed)
      : 0;
  const deductibleFixed = chargeFixed ? Math.min(d.fixed, base) : Math.min(raise, base);
  const afterFixed = base - deductibleFixed;
  const deductibleVariableBp = variableBpFor(terms, ageInYears(policy.animalBirthDate, claim.treatmentFrom));
  const deductibleVariable = applyBp(afterFixed, deductibleVariableBp);
  const payableBeforeLimit = afterFixed - deductibleVariable;

  const remainingBefore = Math.max(0, terms.annualLimit - consumedBefore);
  const payout = Math.min(payableBeforeLimit, remainingBefore);

  return {
    currency: claim.currency,
    billed,
    nonReimbursable,
    vatExcluded,
    base,
    opensDeductiblePeriod: chargeFixed && d.fixedPer !== 'claim',
    deductibleFixed,
    deductibleVariableBp,
    deductibleVariable,
    payableBeforeLimit,
    annualLimit: terms.annualLimit,
    consumedBefore,
    remainingBefore,
    payout,
    customerShare: billed - payout,
    cappedByLimit: payout < payableBeforeLimit,
    ...(!chargeFixed && deductibleFixed > 0 ? { deductibleRaise: deductibleFixed } : {}),
  };
}

function proposeOutcome(rules: RuleResult[], calc: Calculation): Outcome {
  if (rules.some((r) => r.status === 'fail')) return 'rejected';
  if (calc.payout === 0) return 'rejected';
  if (calc.cappedByLimit || calc.nonReimbursable > 0 || calc.vatExcluded > 0) return 'partial';
  return 'approved';
}

/** The share of a life sum paid at an age (ADR 0043): the highest fromYears not above it. Pure. */
export function lifeValueBp(valueByAge: { fromYears: number; bp: number }[], ageYears: number): number {
  return [...valueByAge].filter((x) => x.fromYears <= ageYears).sort((a, b) => b.fromYears - a.fromYears)[0]?.bp ?? 0;
}

/**
 * Assesses a life claim (ADR 0043): the animal died or was put down because of
 * illness or an accident. The policy must have life cover on the day it died,
 * an illness must come after the waiting period, and euthanasia needs a vet's
 * statement. The payout is the sum times the share for the animal's age, rounded
 * once half up. No deductible, and nothing of the vet care annual limit is used.
 */
function assessLife(input: AssessmentInput): Assessment {
  const { claim, policy, rules } = input;
  const life = claim.life!;
  const day = claim.treatmentFrom;
  const out: RuleResult[] = [];
  const rule = (code: RuleResult['code'], status: RuleResult['status'], reason: string, params: RuleResult['params'] = {}) => out.push({ code, status, reason, params });
  const diagnosisGroup = rules.diagnosisGroups[claim.diagnosisCode] ?? null;
  const base = {
    claimId: claim.id,
    market: claim.market,
    currency: claim.currency,
    policyVersionId: policy?.policyVersionId ?? null,
    productVersion: policy?.productVersion ?? null,
    rulesVersion: rules.rulesVersion,
    diagnosisGroup,
    inputHash: sha256(input),
  };
  const stop = (): Assessment => ({ ...base, rules: out, calculation: null, proposedOutcome: 'rejected', mode: 'manual' });

  if (!policy) {
    rule('POLICY_FOUND', 'fail', 'policy.not_found', { date: day });
    return stop();
  }
  rule('POLICY_FOUND', 'pass', 'policy.found', { version: policy.policyVersionId, date: day });
  if (claim.market !== policy.market || claim.market !== rules.market) {
    rule('MARKET_CURRENCY', 'fail', 'market.mismatch', { claimMarket: claim.market, policyMarket: policy.market });
    return stop();
  }
  if (claim.currency !== policy.currency) {
    rule('MARKET_CURRENCY', 'fail', 'currency.mismatch', { claimCurrency: claim.currency, policyCurrency: policy.currency });
    return stop();
  }
  rule('MARKET_CURRENCY', 'pass', 'market.ok', { market: claim.market, currency: claim.currency });
  if (policy.animalId !== claim.animalId) rule('ANIMAL_MATCHES', 'fail', 'animal.mismatch');
  rule('POLICY_ACTIVE', policy.status === 'active' ? 'pass' : 'fail', policy.status === 'active' ? 'policy.active' : 'policy.inactive');

  // Cover on the day it died: the cover starts with coverFrom and ends at coverTo, for instance when the animal reached the age.
  const cover = policy.life;
  if (!cover) {
    rule('COVERAGE', 'fail', 'coverage.life_missing', { coverage: 'life' });
    return stop();
  }
  if (dateLt(day, cover.coverFrom) || !dateLt(day, cover.coverTo)) {
    rule('COVERAGE', 'fail', 'coverage.life_ended', { coverage: 'life', coverFrom: cover.coverFrom, coverTo: cover.coverTo });
    return stop();
  }
  rule('COVERAGE', 'pass', 'coverage.life_ok', { coverage: 'life', sum: cover.sum, currency: claim.currency });

  // An illness only after the waiting period; an accident at once.
  const waitingEnds = addDays(cover.coverFrom, cover.waitingPeriodDays);
  // A raised sum has its own waiting period: an illness within it gets the sum before (ADR 0043).
  let sum = cover.sum;
  let raisedEnds = '';
  if (life.cause === 'illness') {
    for (const r of [...(cover.raises ?? [])].sort((a, b) => (a.from < b.from ? 1 : -1))) {
      const ends = addDays(r.from, cover.waitingPeriodDays);
      if (dateLt(day, ends)) {
        sum = r.previousSum;
        raisedEnds = ends;
      }
    }
  }
  if (life.cause === 'illness' && dateLt(day, waitingEnds)) rule('WAITING_PERIOD', 'fail', 'waiting.within', { endsOn: waitingEnds });
  else if (raisedEnds) rule('WAITING_PERIOD', 'pass', 'waiting.raised', { sum, currency: claim.currency, endsOn: raisedEnds });
  else rule('WAITING_PERIOD', 'pass', life.cause === 'accident' ? 'waiting.accident' : 'waiting.passed');

  if (!diagnosisGroup) rule('DIAGNOSIS_KNOWN', 'review', 'diagnosis.unknown', { diagnosisCode: claim.diagnosisCode });
  else rule('DIAGNOSIS_KNOWN', 'pass', 'diagnosis.known', { diagnosisGroup });
  // An excluded condition is excluded for life cover too.
  out.push(...riderRules(claim, policy, rules, diagnosisGroup));
  if (life.euthanized) rule('VET_STATEMENT', life.vetStatement ? 'pass' : 'review', life.vetStatement ? 'vet_statement.attached' : 'vet_statement.missing');

  const ageYears = ageInYears(policy.animalBirthDate, day);
  const valueBp = lifeValueBp(cover.valueByAge, ageYears);
  const payout = applyBp(sum, valueBp);
  const calculation: Calculation = {
    currency: claim.currency,
    billed: 0,
    nonReimbursable: 0,
    vatExcluded: 0,
    base: 0,
    opensDeductiblePeriod: false,
    deductibleVariableBp: 0,
    deductibleFixed: 0,
    deductibleVariable: 0,
    payableBeforeLimit: payout,
    annualLimit: sum,
    consumedBefore: 0,
    remainingBefore: sum,
    payout,
    customerShare: 0,
    cappedByLimit: false,
    life: { sum, ageYears, valueBp },
  };
  const proposedOutcome: Outcome = out.some((r) => r.status === 'fail') || payout === 0 ? 'rejected' : valueBp < 10_000 ? 'partial' : 'approved';
  const allClear = out.every((r) => r.status === 'pass' || r.status === 'info');
  const mode = allClear && proposedOutcome !== 'rejected' && payout <= rules.autoSettleMax ? 'auto' : 'manual';
  return { ...base, rules: out, calculation, proposedOutcome, mode };
}
