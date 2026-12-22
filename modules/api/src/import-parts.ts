/**
 * The parts of an import (ADR 0049) as the modules that own them check and
 * store them. Each row is checked against its schema in the contract, then by
 * the module, without storing anything; loading calls the module's ordinary
 * registration with the one who loads as the one who did it.
 */
import { AnimalError, type AnimalService, type IdentifierType } from '@petvold/animals';
import { DomainError, type ClaimsService, type ImportClaimInput, type PolicyFacts } from '@petvold/claims-core';
import { BillingError, type BillingService, type ImportPayerInput } from '@petvold/billing';
import type { ControlAmount, PartHandlers, RefResolver } from '@petvold/imports';
import { PartyError, type PartyIdentifierType, type PartyService, type RegisterPartyInput } from '@petvold/parties';
import { PolicyError, type ImportPolicyInput, type PolicyService } from '@petvold/policies';
import { formatErrors, validatorFor } from './contract.ts';

const schemaProblems = (schema: string, data: unknown): string[] => {
  const v = validatorFor(schema);
  return v(data) ? [] : formatErrors(v.errors).map((e) => `${e.path} ${e.message}`);
};

const moduleProblem = (err: unknown): string[] => {
  if (err instanceof PartyError || err instanceof AnimalError || err instanceof PolicyError || err instanceof BillingError || err instanceof DomainError) return [err.message];
  throw err;
};

type PolicyRow = Omit<ImportPolicyInput, 'market' | 'animalId' | 'policyholderPartyId' | 'source'> & { externalId: string; animal: string; policyholder: string };
type PayerRow = { externalId: string; party: string; currency: string; plans?: { policy: string; invoicedTo: string; premium: number; interval: string }[]; openInvoices?: ImportPayerInput['openInvoices'] };
type HistoryRow = { externalId: string; policy: string; claimNo: string; treatmentFrom: string; diagnosisCode: string; currency: string; claimed: number; paid: number; outcome: 'approved' | 'partial' | 'rejected' | 'withdrawn'; decidedOn: string };
type LimitRow = { externalId: string; policy: string; policyYearStart: string; currency: string; amount: number };
type PeriodRow = { externalId: string; policy: string; openedBy: string; diagnosisGroup: string; validFrom: string; validTo: string; fixed?: number };
type ClaimRow = Omit<ImportClaimInput, 'policyId' | 'source'> & { externalId: string; policy: string };
type TermOf = { termNo: number; productVersion: string; endDate: string } | undefined;

/** An amount of a row for a control total, when the row has it right; a row with problems may give none. */
const amountOf = (measure: string, currency: unknown, amount: unknown): ControlAmount[] =>
  typeof currency === 'string' && /^[A-Z]{3}$/.test(currency) && Number.isSafeInteger(amount) && (amount as number) >= 0 ? [{ measure, currency, amount: amount as number }] : [];

/** The premium a policy ends with: its last term's, at the last change within it. */
const lastPremium = (terms: { premium: number; changes?: { premium: number }[] }[] | undefined) => {
  const last = Array.isArray(terms) ? terms.at(-1) : undefined;
  return last ? (last.changes?.at(-1)?.premium ?? last.premium) : undefined;
};

/** The term a day falls in: the one the old system invoices when it has invoiced to that day. */
const termOn = (terms: { startDate: string; endDate: string; productVersion: string }[], day: string): TermOf => {
  const i = terms.findIndex((t) => t.startDate <= day && day < t.endDate);
  return i < 0 ? undefined : { termNo: i + 1, productVersion: terms[i]!.productVersion, endDate: terms[i]!.endDate };
};

/** New handlers for one try or load: they remember the identifiers of the run's rows, so a number given twice in the files is found before loading. */
export function importParts(d: { parties: PartyService; animals: AnimalService; policies: PolicyService; billing: BillingService; claims: ClaimsService }): PartHandlers {
  const partyNumbers = new Set<string>();
  const animalNumbers = new Set<string>();
  /** The rows of this run's files not loaded yet, as later parts need them before they are stored. */
  const newAnimals = new Map<string, { species: string }>();
  const newPolicies = new Map<string, PolicyRow>();
  const animalPeriods = new Map<string, [string, string][]>();
  const paidPolicies = new Set<string>();
  /** History rows of this run: the policy they are on, so a period they opened is checked against it. */
  const newHistory = new Map<string, string>();
  const limitKeys = new Set<string>();
  const claimNumbers = new Set<string>();
  const periodsInFiles: { policy: string; group: string; from: string; to: string }[] = [];
  /** The policy a row of a later part is on: Petvold's id when loaded before, or its facts from the files. */
  const claimPolicy = async (ref: string, refs: RefResolver, market: string): Promise<{ policyId: string; inFiles?: PolicyFacts } | string> => {
    const fromFiles = newPolicies.get(ref);
    if (fromFiles) return { policyId: ref, inFiles: { market, terms: fromFiles.terms.map((t) => ({ startDate: t.startDate, endDate: t.endDate, productVersion: t.productVersion })) } };
    if (!(await refs.exists('policies', ref))) return `The policy ${ref} is not in the policies part, nor loaded before`;
    const id = await refs.idOf('policies', ref).catch(() => null);
    return id ? { policyId: id } : `The policy ${ref} has problems of its own in the file`;
  };
  const policyInput = async (row: PolicyRow, refs: RefResolver, market: string): Promise<ImportPolicyInput> => {
    const { externalId, animal, policyholder, ...rest } = row;
    return { ...rest, market, animalId: await refs.idOf('animals', animal), policyholderPartyId: await refs.idOf('parties', policyholder), source: `policies ${externalId}` };
  };
  /** A payer's policy: its holder, and the term it has been invoiced into. From the files, or from the policy loaded before. */
  const policyOf = async (ref: string, invoicedTo: string, refs: RefResolver): Promise<{ id?: string; holder: string; holderId?: string; term: TermOf } | null> => {
    const fromFiles = newPolicies.get(ref);
    if (fromFiles) return { holder: fromFiles.policyholder, term: termOn(fromFiles.terms, invoicedTo) };
    if (!(await refs.exists('policies', ref))) return null;
    const p = await d.policies.get(await refs.idOf('policies', ref));
    const term = p.terms.find((t) => t.startDate <= invoicedTo && invoicedTo < t.endDate);
    const holder = p.versions.find((v) => v.termNo === term?.termNo)?.policyholderPartyId ?? p.versions.at(-1)!.policyholderPartyId;
    return { id: p.id, holder: '', holderId: holder, term: term && { termNo: term.termNo, productVersion: term.productVersion, endDate: term.endDate } };
  };
  const partyInput = (data: Record<string, unknown>, market: string): RegisterPartyInput => {
    const { externalId: _id, ...rest } = data;
    return { ...(rest as Omit<RegisterPartyInput, 'market'>), market };
  };
  const animalInput = (data: Record<string, unknown>, market: string) => {
    const { externalId: _id, owner, ...rest } = data as Record<string, unknown> & { owner: { party: string; from: string } };
    return { input: { ...(rest as { species: string; sex: string; name: string; birthDate: string }), market }, owner };
  };
  return {
    parties: {
      async check(row, _refs, market) {
        const problems = schemaProblems('ImportPartyRow', row.data);
        if (problems.length) return problems;
        const input = partyInput(row.data, market);
        for (const i of input.identifiers ?? []) {
          const key = `${i.type as PartyIdentifierType}:${i.country}:${i.value}`;
          if (partyNumbers.has(key)) return [`The ${i.type} ${i.value} is on another row of the file`];
          partyNumbers.add(key);
        }
        return d.parties.checkRegistration(input).then(() => [], moduleProblem);
      },
      async load(row, _refs, market, by) {
        return (await d.parties.register(partyInput(row.data, market), by)).id;
      },
    },
    animals: {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportAnimalRow', row.data);
        if (problems.length) return problems;
        const { input, owner } = animalInput(row.data, market);
        if (!(await refs.exists('parties', owner.party))) problems.push(`The owner ${owner.party} is not in the parties part, nor loaded before`);
        for (const i of (input as { identifiers?: { type: IdentifierType; value: string }[] }).identifiers ?? []) {
          const key = `${i.type}:${i.value}`;
          if (animalNumbers.has(key)) problems.push(`The ${i.type} ${i.value} is on another row of the file`);
          animalNumbers.add(key);
        }
        const checked = [...problems, ...(await d.animals.checkRegistration({ ...input, owner: { from: owner.from } }).then(() => [], moduleProblem))];
        newAnimals.set(row.externalId, { species: input.species });
        return checked;
      },
      async load(row, refs, market, by) {
        const { input, owner } = animalInput(row.data, market);
        return (await d.animals.register({ ...input, owner: { partyId: await refs.idOf('parties', owner.party), from: owner.from } }, by)).id;
      },
    },
    policies: {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportPolicyRow', row.data);
        if (problems.length) return problems;
        const data = row.data as PolicyRow;
        if (!(await refs.exists('animals', data.animal))) problems.push(`The animal ${data.animal} is not in the animals part, nor loaded before`);
        if (!(await refs.exists('parties', data.policyholder))) problems.push(`The policyholder ${data.policyholder} is not in the parties part, nor loaded before`);
        if (problems.length) return problems;
        // Two policies of the files for the same animal in the same time: the store sees only those loaded before.
        const first = data.terms[0]!.startDate;
        const last = data.cancellation?.effectiveDate ?? data.terms.at(-1)!.endDate;
        const periods = animalPeriods.get(data.animal) ?? [];
        if (periods.some(([a, b]) => a < last && first < b)) problems.push(`The animal ${data.animal} has another policy in the file for that time`);
        animalPeriods.set(data.animal, [...periods, [first, last]]);
        // Rows of these files are not stored yet: the animal is as its row has it, and the policyholder is taken to exist.
        const animal = newAnimals.get(data.animal);
        const animalId = animal ? 'ani_new' : await refs.idOf('animals', data.animal).catch(() => null);
        const holderId = await refs.idOf('parties', data.policyholder).catch(() => null);
        if (!animalId) return [...problems, `The animal ${data.animal} has problems of its own in the file`];
        const { externalId: _id, animal: _a, policyholder: _h, ...rest } = data;
        const input: ImportPolicyInput = { ...rest, market, animalId, policyholderPartyId: holderId ?? 'pty_new', source: `policies ${row.externalId}` };
        problems.push(...(await d.policies.checkImport(input, { ...(animal ? { animal } : {}), ...(holderId ? {} : { policyholder: true }) })));
        newPolicies.set(row.externalId, data);
        return problems;
      },
      async load(row, refs, market, by) {
        return (await d.policies.importPolicy(await policyInput(row.data as PolicyRow, refs, market), by)).id;
      },
      measures: ['premium'],
      async totals(row) {
        const last = (row.data as PolicyRow).terms?.at?.(-1);
        if (!last || typeof last.productVersion !== 'string' || typeof last.startDate !== 'string') return [];
        return amountOf('premium', await d.policies.productCurrency(last.productVersion, last.startDate), lastPremium((row.data as PolicyRow).terms));
      },
      async stored(id) {
        const p = await d.policies.get(id);
        return amountOf('premium', p.terms.at(-1)?.currency, lastPremium(p.terms));
      },
    },
    'claim-history': {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportClaimHistoryRow', row.data);
        if (problems.length) return problems;
        const { externalId, policy: ref, ...rest } = row.data as HistoryRow;
        const policy = await claimPolicy(ref, refs, market);
        if (typeof policy === 'string') return [policy];
        newHistory.set(externalId, ref);
        return d.claims.checkHistoryImport({ ...rest, policyId: policy.policyId, source: `claim-history ${externalId}` }, policy.inFiles);
      },
      async load(row, refs, _market, by) {
        const { externalId, policy, ...rest } = row.data as HistoryRow;
        return (await d.claims.importHistory({ ...rest, policyId: await refs.idOf('policies', policy), source: `claim-history ${externalId}` }, by)).id;
      },
      measures: ['paid'],
      totals: async (row) => amountOf('paid', row.data.currency, row.data.paid),
      async stored(id) {
        const e = await d.claims.historyEntry(id);
        return e ? amountOf('paid', e.currency, e.paid) : [];
      },
    },
    limits: {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportLimitRow', row.data);
        if (problems.length) return problems;
        const { externalId, policy: ref, ...rest } = row.data as LimitRow;
        const key = `${ref}:${rest.policyYearStart}:${rest.currency}`;
        if (limitKeys.has(key)) return [`The policy ${ref} has another row for the year from ${rest.policyYearStart}`];
        limitKeys.add(key);
        const policy = await claimPolicy(ref, refs, market);
        if (typeof policy === 'string') return [policy];
        return d.claims.checkLimitImport({ ...rest, policyId: policy.policyId, source: `limits ${externalId}` }, policy.inFiles);
      },
      async load(row, refs, _market, by) {
        const { externalId, policy, ...rest } = row.data as LimitRow;
        return (await d.claims.importLimit({ ...rest, policyId: await refs.idOf('policies', policy), source: `limits ${externalId}` }, by)).id;
      },
      measures: ['consumed'],
      totals: async (row) => amountOf('consumed', row.data.currency, row.data.amount),
      async stored(id) {
        const o = await d.claims.limitOpening(id);
        return o ? amountOf('consumed', o.limit.currency, o.amount) : [];
      },
    },
    'deductible-periods': {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportDeductiblePeriodRow', row.data);
        if (problems.length) return problems;
        const { policy: ref, openedBy, diagnosisGroup, validFrom, validTo, fixed } = row.data as PeriodRow;
        if (periodsInFiles.some((p) => p.policy === ref && p.group === diagnosisGroup && p.from < validTo && validFrom < p.to)) return [`Another row has a period for ${diagnosisGroup} on ${ref} in the same time`];
        periodsInFiles.push({ policy: ref, group: diagnosisGroup, from: validFrom, to: validTo });
        const policy = await claimPolicy(ref, refs, market);
        if (typeof policy === 'string') return [policy];
        const openerInFiles = newHistory.has(openedBy);
        if (openerInFiles && newHistory.get(openedBy) !== ref) return [`The claim ${openedBy} that opened the period is on another policy`];
        if (!openerInFiles && !(await refs.exists('claim-history', openedBy))) return [`The claim ${openedBy} is not in the claim-history part, nor loaded before`];
        const opener = openerInFiles ? openedBy : await refs.idOf('claim-history', openedBy);
        const input = { policyId: policy.policyId, openedBy: opener, diagnosisGroup, validFrom, validTo, ...(fixed !== undefined ? { fixed } : {}) };
        return d.claims.checkPeriodImport(input, { ...(policy.inFiles ? { policy: policy.inFiles } : {}), opener: openerInFiles });
      },
      async load(row, refs) {
        const { policy, openedBy, diagnosisGroup, validFrom, validTo, fixed } = row.data as PeriodRow;
        const input = { policyId: await refs.idOf('policies', policy), openedBy: await refs.idOf('claim-history', openedBy), diagnosisGroup, validFrom, validTo, ...(fixed !== undefined ? { fixed } : {}) };
        return (await d.claims.importPeriod(input)).id;
      },
    },
    claims: {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportClaimRow', row.data);
        if (problems.length) return problems;
        const { externalId, policy: ref, ...rest } = row.data as ClaimRow;
        if (claimNumbers.has(rest.claimNo)) return [`The claim number ${rest.claimNo} is on another row of the file`];
        claimNumbers.add(rest.claimNo);
        const policy = await claimPolicy(ref, refs, market);
        if (typeof policy === 'string') return [policy];
        return d.claims.checkClaimImport({ ...rest, policyId: policy.policyId, source: `claims ${externalId}` }, policy.inFiles);
      },
      async load(row, refs, _market, by) {
        const { externalId, policy, ...rest } = row.data as ClaimRow;
        return (await d.claims.importClaim({ ...rest, policyId: await refs.idOf('policies', policy), source: `claims ${externalId}` }, by)).id;
      },
      measures: ['reserve'],
      totals: async (row) => amountOf('reserve', row.data.currency, row.data.reserve),
      async stored(id) {
        const r = await d.claims.openReserve(id);
        return r ? amountOf('reserve', r.currency, r.amount) : [];
      },
    },
    payers: {
      async check(row, refs, market) {
        const problems = schemaProblems('ImportPayerRow', row.data);
        if (problems.length) return problems;
        const data = row.data as PayerRow;
        if (!(await refs.exists('parties', data.party))) return [`The payer ${data.party} is not in the parties part, nor loaded before`];
        const partyId = await refs.idOf('parties', data.party).catch(() => 'pty_new');
        const plans: ImportPayerInput['plans'] = [];
        for (const p of data.plans ?? []) {
          if (paidPolicies.has(p.policy)) problems.push(`The policy ${p.policy} has a plan on another payer row`);
          paidPolicies.add(p.policy);
          const policy = await policyOf(p.policy, p.invoicedTo, refs);
          if (!policy) {
            problems.push(`The policy ${p.policy} is not in the policies part, nor loaded before`);
            continue;
          }
          if (policy.holderId ? policy.holderId !== partyId : policy.holder !== data.party) problems.push(`The payer of ${p.policy} is its policyholder, not ${data.party}`);
          if (!policy.term) {
            problems.push(`${p.policy} has no term on ${p.invoicedTo}`);
            continue;
          }
          plans.push({ policyId: policy.id ?? `pol_new_${plans.length}`, termNo: policy.term.termNo, productVersion: policy.term.productVersion, termEnd: policy.term.endDate, invoicedTo: p.invoicedTo, premium: p.premium, interval: p.interval });
        }
        if (problems.length) return problems;
        return d.billing.checkPayerImport({ market, partyId, currency: data.currency, plans, openInvoices: data.openInvoices ?? [], source: `payers ${row.externalId}` });
      },
      async load(row, refs, market, by) {
        const data = row.data as PayerRow;
        const plans: ImportPayerInput['plans'] = [];
        for (const p of data.plans ?? []) {
          const policyId = await refs.idOf('policies', p.policy);
          const policy = await d.policies.get(policyId);
          const term = policy.terms.find((t) => t.startDate <= p.invoicedTo && p.invoicedTo < t.endDate)!;
          plans.push({ policyId, termNo: term.termNo, productVersion: term.productVersion, termEnd: term.endDate, invoicedTo: p.invoicedTo, premium: p.premium, interval: p.interval });
        }
        const partyId = await refs.idOf('parties', data.party);
        return (await d.billing.importPayer({ market, partyId, currency: data.currency, plans, openInvoices: data.openInvoices ?? [], source: `payers ${row.externalId}` }, by)).account.id;
      },
      measures: ['openInvoices'],
      async totals(row) {
        const invoices = (row.data as PayerRow).openInvoices;
        return Array.isArray(invoices) ? invoices.flatMap((i) => amountOf('openInvoices', row.data.currency, i?.amount)) : [];
      },
      async stored(id) {
        return (await d.billing.invoices({ accountId: id })).flatMap((i) => (i.imported ? amountOf('openInvoices', i.currency, i.total) : []));
      },
    },
  };
}
