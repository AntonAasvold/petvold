/**
 * The parts of an import (ADR 0049) as the modules that own them check and
 * store them. Each row is checked against its schema in the contract, then by
 * the module, without storing anything; loading calls the module's ordinary
 * registration with the one who loads as the one who did it.
 */
import { AnimalError, type AnimalService, type IdentifierType } from '@petvold/animals';
import type { PartHandlers } from '@petvold/imports';
import { PartyError, type PartyIdentifierType, type PartyService, type RegisterPartyInput } from '@petvold/parties';
import { formatErrors, validatorFor } from './contract.ts';

const schemaProblems = (schema: string, data: unknown): string[] => {
  const v = validatorFor(schema);
  return v(data) ? [] : formatErrors(v.errors).map((e) => `${e.path} ${e.message}`);
};

const moduleProblem = (err: unknown): string[] => {
  if (err instanceof PartyError || err instanceof AnimalError) return [err.message];
  throw err;
};

/** New handlers for one try or load: they remember the identifiers of the run's rows, so a number given twice in the files is found before loading. */
export function importParts(d: { parties: PartyService; animals: AnimalService }): PartHandlers {
  const partyNumbers = new Set<string>();
  const animalNumbers = new Set<string>();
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
        return [...problems, ...(await d.animals.checkRegistration({ ...input, owner: { from: owner.from } }).then(() => [], moduleProblem))];
      },
      async load(row, refs, market, by) {
        const { input, owner } = animalInput(row.data, market);
        return (await d.animals.register({ ...input, owner: { partyId: await refs.idOf('parties', owner.party), from: owner.from } }, by)).id;
      },
    },
  };
}
