/** Import of an existing book through the API (ADR 0049, I1): parties and animals. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Principal } from '@petvold/api';
import { compose } from '../src/composition.ts';
import { seedSampleData } from '../src/seed.ts';
import { createApp } from '../src/index.ts';
import { DEFAULT_ROLES } from '../src/permissions.ts';
import { validatorFor } from '../src/contract.ts';

const tokens: Record<string, Principal> = {
  first: { subject: 'migration-a@example.test', roles: ['migration'], markets: ['SE'] },
  second: { subject: 'migration-b@example.test', roles: ['migration'], markets: ['SE'] },
  danish: { subject: 'migration-dk@example.test', roles: ['migration'], markets: ['DK'] },
  handler: { subject: 'handlaggare@example.test', roles: ['handler'], markets: ['SE'] },
};

const jsonl = (part: string, rows: object[]) => [JSON.stringify({ part, rows: rows.length }), ...rows.map((r) => JSON.stringify(r))].join('\n') + '\n';

const PARTIES = [
  { externalId: 'K-1001', kind: 'person', givenName: 'Anna', familyName: 'Berg', language: 'sv', identifiers: [{ type: 'personal-number', country: 'SE', value: '19800101-1231' }] },
  { externalId: 'K-1002', kind: 'person', givenName: 'Bo', familyName: 'Ek', identifiers: [{ type: 'personal-number', country: 'SE', value: '19850615-2340' }] },
];
const ANIMALS = [{ externalId: 'D-77', species: 'dog', breed: 'dog-labrador-retriever', sex: 'female', neutered: true, name: 'Molly', birthDate: '2021-04-02', identifiers: [{ type: 'microchip', value: '752098100777001' }], owner: { party: 'K-1001', from: '2021-06-01' } }];

async function setup() {
  const clock = { now: () => '2026-12-20T10:00:00.000Z' };
  const inst = await compose({ databases: {}, engineVersion: 'test', clock });
  await seedSampleData(inst, clock);
  const { access: _access, ...deps } = inst.deps;
  const app = createApp({ ...deps, roles: { ...DEFAULT_ROLES, migration: { permissions: ['imports:read', 'imports:run', 'billing:read'] } }, auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
  let n = 0;
  const send = async (method: string, path: string, token: string, body?: BodyInit, json = false): Promise<{ status: number; body: any }> => {
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, ...(method === 'POST' ? { 'idempotency-key': `key-imp-${++n}` } : {}), ...(json ? { 'content-type': 'application/json' } : {}) };
    const res = await app.request(path, { method, headers, ...(body !== undefined ? { body } : {}) });
    const parsed: any = await res.json().catch(() => null);
    return { status: res.status, body: parsed };
  };
  const upload = (token: string, market: string, files: Record<string, string>) => {
    const form = new FormData();
    form.set('market', market);
    for (const [part, text] of Object.entries(files)) form.set(part, new File([text], `${part}.jsonl`, { type: 'application/jsonl' }));
    return send('POST', '/v1/imports', token, form);
  };
  const load = (token: string, id: string) => send('POST', `/v1/imports/${id}/loads`, token, '{}', true);
  return { inst, send, upload, load };
}

test('parties and an animal are tried, loaded by a second person, and found with the old owner and the old date', async () => {
  const { inst, send, upload, load } = await setup();
  const tried = await upload('first', 'SE', { parties: jsonl('parties', PARTIES), animals: jsonl('animals', ANIMALS) });
  assert.equal(tried.status, 201, JSON.stringify(tried.body));
  assert.equal(validatorFor('ImportRun')(tried.body), true, JSON.stringify(validatorFor('ImportRun').errors));
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems));
  assert.equal((await inst.deps.parties!.findByIdentifier({ type: 'personal-number', country: 'SE', value: '198001011231' })).length, 0, 'nothing stored when tried');

  assert.equal((await load('first', tried.body.id)).status, 403, 'four eyes');
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.status, 201, JSON.stringify(loaded.body));
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body));
  assert.deepEqual(loaded.body.parts.map((p: any) => [p.part, p.loaded]), [['parties', 2], ['animals', 1]]);
  assert.equal(loaded.body.loadedBy, 'migration-b@example.test');

  const [anna] = await inst.deps.parties!.findByIdentifier({ type: 'personal-number', country: 'SE', value: '198001011231' });
  assert.equal(anna?.changedBy, 'migration-b@example.test');
  const [molly] = await inst.deps.animals!.findByIdentifier({ type: 'microchip', value: '752098100777001' });
  assert.equal(molly?.name, 'Molly');
  assert.deepEqual([molly?.ownerships[0]?.partyId, molly?.ownerships[0]?.validFrom, molly?.ownerships[0]?.recordedBy], [anna?.id, '2021-06-01', 'migration-b@example.test']);

  const list = await send('GET', '/v1/imports', 'second');
  assert.deepEqual(list.body.items.map((r: any) => r.id), [tried.body.id]);
  assert.equal((await send('GET', `/v1/imports/${tried.body.id}`, 'danish')).status, 404, 'another market');
});

test('problems are given per line, and nothing can be loaded', async () => {
  const { upload, load } = await setup();
  const parties = jsonl('parties', [PARTIES[0]!, { ...PARTIES[1]!, identifiers: PARTIES[0]!.identifiers }, { externalId: 'K-1003', kind: 'person', shoeSize: 42 }]);
  const animals = jsonl('animals', [{ ...ANIMALS[0]!, species: 'dragon', owner: { party: 'K-9999', from: '2021-06-01' } }]);
  const tried = await upload('first', 'SE', { parties, animals });
  assert.equal(tried.body.status, 'invalid');
  assert.deepEqual(
    tried.body.problems.map((p: any) => [p.part, p.line, p.externalId]),
    [['parties', 3, 'K-1002'], ['parties', 4, 'K-1003'], ['animals', 2, 'D-77'], ['animals', 2, 'D-77']],
  );
  assert.match(tried.body.problems[1].message, /unknown field 'shoeSize'/);
  assert.match(tried.body.problems[2].message, /K-9999/);
  assert.equal((await load('second', tried.body.id)).status, 409);
});

test('only a caller who is not bound, in the run\'s market, may import', async () => {
  const { upload } = await setup();
  assert.equal((await upload('handler', 'SE', { parties: jsonl('parties', PARTIES) })).status, 403, 'no permission');
  assert.equal((await upload('danish', 'SE', { parties: jsonl('parties', PARTIES) })).status, 403, 'another market');
  assert.equal((await upload('first', 'SE', { documents: jsonl('documents', []) })).status, 422, 'a part that cannot be imported yet');
});

const POLICIES = [
  {
    externalId: 'F-501',
    animal: 'D-77',
    policyholder: 'K-1001',
    inceptionDate: '2023-01-15',
    terms: [
      {
        startDate: '2026-01-15',
        endDate: '2027-01-15',
        productVersion: 'SE-HUND-PLUS@2026.1',
        vetCare: { deductible: 'standard' },
        premium: 480_000,
        riders: [{ description: 'Left hip', diagnosisCodes: ['M16'], validFrom: '2026-01-15' }],
        changes: [{ from: '2026-07-15', vetCare: { deductible: 'high' }, premium: 420_000 }],
      },
    ],
  },
];
const PAYERS = [
  {
    externalId: 'B-501',
    party: 'K-1001',
    currency: 'SEK',
    plans: [{ policy: 'F-501', invoicedTo: '2027-01-01', premium: 15_000, interval: 'month' }],
    openInvoices: [{ number: 'OLD-2026-9911', reference: { type: 'ocr', value: '99110000017' }, issueDate: '2026-11-20', dueDate: '2026-12-31', amount: 35_000 }],
  },
];

test('a policy with its history and its payer are loaded without a new invoice for what the old system invoiced', async () => {
  const { inst, send, upload, load } = await setup();
  const files = { parties: jsonl('parties', PARTIES), animals: jsonl('animals', ANIMALS), policies: jsonl('policies', POLICIES), payers: jsonl('payers', PAYERS) };
  const tried = await upload('first', 'SE', files);
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems));
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body));
  assert.deepEqual(loaded.body.parts.map((p: any) => [p.part, p.loaded]), [['parties', 2], ['animals', 1], ['policies', 1], ['payers', 1]]);

  const maps = await inst.deps.imports!.mappings(tried.body.id);
  const policyId = maps.find((m) => m.part === 'policies')!.id;
  const policy = await inst.deps.policies!.get(policyId);
  assert.equal(policy.inceptionDate, '2023-01-15');
  assert.deepEqual(policy.terms[0]!.changes?.map((c) => [c.from, c.deductibleOption, c.premium]), [['2026-07-15', 'high', 420_000]]);
  assert.deepEqual(policy.terms[0]!.riders.map((r) => r.diagnosisCodes), [['M16']]);

  // The open invoice is the account's opening balance; a payment with its old reference finds it.
  const accountId = maps.find((m) => m.part === 'payers')!.id;
  const invoices = await send('GET', `/v1/invoices?accountId=${accountId}`, 'second');
  assert.equal(invoices.status, 200, JSON.stringify(invoices.body));
  const [old] = invoices.body.items;
  assert.equal(validatorFor('Invoice')(old), true, JSON.stringify(validatorFor('Invoice').errors));
  assert.deepEqual([old.number, old.total, old.open, old.lines.length, old.imported?.source], ['OLD-2026-9911', 35_000, 35_000, 0, 'payers B-501']);

  // The plan holds only what is left of the term: the installments from the day the old system invoiced to.
  const [plan] = await inst.deps.billing!.plans({ policyId });
  assert.deepEqual([plan!.termNo, plan!.input.termStart, plan!.input.termEnd, plan!.plan.installments.length, plan!.source.eventType], [1, '2027-01-01', '2027-01-15', 1, 'import']);

  // The invoicing run invoices that rest and nothing before it.
  await inst.deps.billing!.invoicingRun({ market: 'SE', onDate: '2026-12-20', dryRun: false }, 'scheduler');
  const after = await send('GET', `/v1/invoices?accountId=${accountId}`, 'second');
  assert.deepEqual(
    after.body.items.map((i: any) => [i.imported ? 'old' : 'new', i.lines.map((l: any) => [l.periodStart, l.periodEnd])]),
    [['old', []], ['new', [['2027-01-01', '2027-01-15']]]],
  );
});

test('a payer who is not the policyholder, and a policy for an animal with another in the files, are problems', async () => {
  const { upload } = await setup();
  const two = [POLICIES[0]!, { ...POLICIES[0]!, externalId: 'F-502' }];
  const payer = [{ ...PAYERS[0]!, party: 'K-1002', openInvoices: [] }];
  const tried = await upload('first', 'SE', { parties: jsonl('parties', PARTIES), animals: jsonl('animals', ANIMALS), policies: jsonl('policies', two), payers: jsonl('payers', payer) });
  assert.equal(tried.body.status, 'invalid');
  assert.deepEqual(
    tried.body.problems.map((p: any) => [p.part, p.externalId, p.message]),
    [
      ['policies', 'F-502', 'The animal D-77 has another policy in the file for that time'],
      ['payers', 'B-501', 'The payer of F-501 is its policyholder, not K-1002'],
    ],
  );
});

const HISTORY = [{ externalId: 'S-42', policy: 'F-501', claimNo: 'GS-2026-0042', treatmentFrom: '2026-10-01', diagnosisCode: 'ORA-OTIT', currency: 'SEK', claimed: 400_000, paid: 150_000, outcome: 'partial', decidedOn: '2026-10-10' }];
const LIMITS = [{ externalId: 'L-1', policy: 'F-501', policyYearStart: '2026-01-15', currency: 'SEK', amount: 1_500_000 }];
const PERIODS = [{ externalId: 'P-1', policy: 'F-501', openedBy: 'S-42', diagnosisGroup: 'ora', validFrom: '2026-10-01', validTo: '2027-02-03', fixed: 200_000 }];

test('claims history, the consumed limit and an open deductible period come with the policy', async () => {
  const { inst, send, upload, load } = await setup();
  const files = {
    parties: jsonl('parties', PARTIES),
    animals: jsonl('animals', ANIMALS),
    policies: jsonl('policies', POLICIES),
    'claim-history': jsonl('claim-history', HISTORY),
    limits: jsonl('limits', LIMITS),
    'deductible-periods': jsonl('deductible-periods', PERIODS),
  };
  const tried = await upload('first', 'SE', files);
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems));
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body));
  assert.deepEqual(loaded.body.parts.map((p: any) => [p.part, p.loaded]), [['parties', 2], ['animals', 1], ['policies', 1], ['claim-history', 1], ['limits', 1], ['deductible-periods', 1]]);

  const policyId = (await inst.deps.imports!.mappings(tried.body.id)).find((m) => m.part === 'policies')!.id;
  const history = await send('GET', `/v1/claim-history?policyId=${policyId}`, 'handler');
  assert.equal(history.status, 200, JSON.stringify(history.body));
  assert.equal(validatorFor('ClaimHistoryEntry')(history.body.items[0]), true, JSON.stringify(validatorFor('ClaimHistoryEntry').errors));
  assert.deepEqual(history.body.items.map((h: any) => [h.claimNo, h.paid, h.source]), [['GS-2026-0042', 150_000, 'claim-history S-42']]);
  assert.equal((await send('GET', '/v1/claim-history', 'handler')).status, 422, 'an animal or a policy');
  const limits = await inst.deps.service.getLimits(policyId, '2026-12-01');
  assert.deepEqual([limits.consumed, limits.remaining], [1_500_000, limits.annualLimit - 1_500_000]);
});

test('a second balance for the same year, a period opened by an unknown claim, in an unknown group or outside the policy, are problems', async () => {
  const { upload } = await setup();
  const files = {
    parties: jsonl('parties', PARTIES),
    animals: jsonl('animals', ANIMALS),
    policies: jsonl('policies', POLICIES),
    'claim-history': jsonl('claim-history', HISTORY),
    limits: jsonl('limits', [...LIMITS, { ...LIMITS[0]!, externalId: 'L-2' }]),
    'deductible-periods': jsonl('deductible-periods', [
      { ...PERIODS[0]!, openedBy: 'S-99' },
      { ...PERIODS[0]!, externalId: 'P-2', diagnosisGroup: 'teeth' },
      { ...PERIODS[0]!, externalId: 'P-3', diagnosisGroup: '*', validFrom: '2027-03-01', validTo: '2027-04-01' },
    ]),
  };
  const tried = await upload('first', 'SE', files);
  assert.deepEqual(
    tried.body.problems.map((p: any) => [p.part, p.externalId, p.message]),
    [
      ['limits', 'L-2', 'The policy F-501 has another row for the year from 2026-01-15'],
      ['deductible-periods', 'P-1', 'The claim S-99 is not in the claim-history part, nor loaded before'],
      ['deductible-periods', 'P-2', "SE-HUND-PLUS@2026.1 has no diagnosis group 'teeth'"],
      ['deductible-periods', 'P-3', 'The policy F-501 applies on neither 2027-03-01 nor 2027-03-31'],
    ],
  );
});

const CLAIMS = [
  {
    externalId: 'S-77',
    policy: 'F-501',
    claimNo: 'GS-2026-0077',
    currency: 'SEK',
    treatmentFrom: '2026-11-02',
    treatmentTo: '2026-11-02',
    diagnosisCode: 'ORA-OTIT',
    lines: [{ description: 'Examination', category: 'examination', amount: 65_000 }, { description: 'Ear flush', category: 'medication', amount: 335_000 }],
    receivedAt: '2026-11-03T08:00:00.000Z',
    basisCompleteAt: '2026-11-10T08:00:00.000Z',
    reserve: 150_000,
    attachments: [{ kind: 'invoice', mediaType: 'application/pdf', size: 52_000, sha256: 'b'.repeat(64), url: 'urn:oldarchive:S-77-1' }],
  },
];

test('an open claim waits for a handler with its old number, and the open invoices get an opening entry', async () => {
  const { inst, send, upload, load } = await setup();
  const files = { parties: jsonl('parties', PARTIES), animals: jsonl('animals', ANIMALS), policies: jsonl('policies', POLICIES), payers: jsonl('payers', PAYERS), claims: jsonl('claims', CLAIMS) };
  const tried = await upload('first', 'SE', files);
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems));
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body));

  const found = await send('GET', '/v1/claims?claimNo=GS-2026-0077', 'handler');
  assert.equal(found.status, 200, JSON.stringify(found.body));
  const [summary] = found.body.items;
  assert.deepEqual([summary.channel, summary.status, summary.basisCompleteAt], ['import', 'awaiting-decision', '2026-11-10T08:00:00.000Z']);
  const claim = await send('GET', `/v1/claims/${summary.id}`, 'handler');
  assert.equal(validatorFor('Claim')(claim.body), true, JSON.stringify(validatorFor('Claim').errors));
  assert.deepEqual([claim.body.claimNo, claim.body.imported], ['GS-2026-0077', { source: 'claims S-77', claimNo: 'GS-2026-0077', basisCompleteAt: '2026-11-10T08:00:00.000Z' }]);

  const verifications = await inst.deps.accounting!.verifications({ objectId: tried.body.id });
  assert.deepEqual(
    verifications.map((v) => v.lines.map((l) => [l.account, l.debit, l.credit])),
    [[['premium-receivable', 35_000, 0], ['opening-balance', 0, 35_000]]],
  );

  // A client cannot register a claim as imported.
  const own = await send('POST', '/v1/claims', 'handler', JSON.stringify({ policyId: 'pol_x', animalId: 'ani_x', market: 'SE', currency: 'SEK', channel: 'import', treatmentFrom: '2026-11-02', treatmentTo: '2026-11-02', diagnosisCode: 'ORA-OTIT', lines: [] }), true);
  assert.equal(own.status, 422);
});

test('the control totals in the headers are checked, and the reconciliation reads back what the modules hold', async () => {
  const { inst, send, upload, load } = await setup();
  const withTotals = (part: string, rows: object[], totals: object) => [JSON.stringify({ part, rows: rows.length, totals }), ...rows.map((r) => JSON.stringify(r))].join('\n') + '\n';
  const files = {
    parties: jsonl('parties', PARTIES),
    animals: jsonl('animals', ANIMALS),
    // The premium the policy ends with: its last term at the last change.
    policies: withTotals('policies', POLICIES, { premium: { SEK: 420_000 } }),
    payers: withTotals('payers', PAYERS, { openInvoices: { SEK: 35_000 } }),
    'claim-history': withTotals('claim-history', HISTORY, { paid: { SEK: 150_000 } }),
    limits: withTotals('limits', LIMITS, { consumed: { SEK: 1_500_000 } }),
    claims: withTotals('claims', CLAIMS, { reserve: { SEK: 150_000 } }),
  };
  const wrong = await upload('first', 'SE', { ...files, claims: withTotals('claims', CLAIMS, { reserve: { SEK: 100_000 } }) });
  assert.equal(wrong.body.status, 'invalid');
  assert.deepEqual(wrong.body.problems.map((p: any) => [p.part, p.line, p.message]), [['claims', 1, 'The header says reserve SEK 100000, the rows add up to 150000']]);

  const tried = await upload('first', 'SE', files);
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems));
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body));
  assert.equal(validatorFor('ImportRun')(loaded.body), true, JSON.stringify(validatorFor('ImportRun').errors));
  assert.deepEqual(
    loaded.body.reconciliation.map((l: any) => [l.part, l.measure, l.currency, l.declared, l.inFile, l.stored]),
    [
      ['policies', 'premium', 'SEK', 420_000, 420_000, 420_000],
      ['payers', 'openInvoices', 'SEK', 35_000, 35_000, 35_000],
      ['claim-history', 'paid', 'SEK', 150_000, 150_000, 150_000],
      ['limits', 'consumed', 'SEK', 1_500_000, 1_500_000, 1_500_000],
      ['claims', 'reserve', 'SEK', 150_000, 150_000, 150_000],
    ],
  );

  // The premium is the old system's, marked so in the policy (ADR 0049, punkt 2).
  const policyId = (await inst.deps.imports!.mappings(tried.body.id)).find((m) => m.part === 'policies')!.id;
  const policy = await send('GET', `/v1/policies/${policyId}`, 'handler');
  assert.equal(validatorFor('PolicyTerm')(policy.body.terms[0]), true, JSON.stringify(validatorFor('PolicyTerm').errors));
  assert.deepEqual([policy.body.terms[0].pricing, policy.body.terms[0].changes[0].pricing], [{ source: 'import', from: 'policies F-501' }, { source: 'import', from: 'policies F-501' }]);
});

test('the example files for the demo are tried and loaded in an installation with the sample data, and reconcile', async () => {
  const { upload, load, send } = await setup();
  const dir = new URL('../seed/import-example/', import.meta.url);
  const files = Object.fromEntries(['parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods', 'claims'].map((p) => [p, readFileSync(new URL(`${p}.jsonl`, dir), 'utf8')]));
  const tried = await upload('first', 'SE', files);
  assert.equal(tried.body.status, 'validated', JSON.stringify(tried.body.problems, null, 2));
  const loaded = await load('second', tried.body.id);
  assert.equal(loaded.body.status, 'loaded', JSON.stringify(loaded.body.failure));
  assert.deepEqual(loaded.body.parts.map((p: any) => [p.part, p.loaded]), [['parties', 3], ['animals', 3], ['policies', 3], ['payers', 3], ['claim-history', 2], ['limits', 1], ['deductible-periods', 1], ['claims', 2]]);
  assert.ok(loaded.body.reconciliation.every((l: any) => l.declared === l.inFile && l.stored === l.inFile), JSON.stringify(loaded.body.reconciliation));
  // The open claims wait for a handler, one with its basis complete in the old system.
  const waiting = await send('GET', '/v1/claims?claimNo=GS-2026-1204', 'handler');
  assert.deepEqual([waiting.body.items[0].status, waiting.body.items[0].channel], ['awaiting-decision', 'import']);
});

test('the sample data adds the role migration through four eyes, as an insurer would for its move', async () => {
  const { inst } = await setup();
  const roles = await inst.deps.access!.current();
  assert.deepEqual(roles.roles.migration, { permissions: ['imports:read', 'imports:run'] });
  assert.deepEqual([roles.changedBy, roles.approvedBy], ['admin@example.test', 'admin-b@example.test']);
});
