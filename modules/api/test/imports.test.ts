/** Import of an existing book through the API (ADR 0049, I1): parties and animals. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  const app = createApp({ ...deps, roles: { ...DEFAULT_ROLES, migration: { permissions: ['imports:read', 'imports:run'] } }, auth: { authenticate: async (t) => (t ? (tokens[t] ?? null) : null) } });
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
  assert.equal((await upload('first', 'SE', { policies: jsonl('policies', []) })).status, 422, 'a part that cannot be imported yet');
});
