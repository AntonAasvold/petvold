/** Erasing an offer's personal data (ADR 0047 §6, O5): on request, by the retention run, and with an anonymized customer. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Principal } from '@petvold/api';
import { compose } from '../src/composition.ts';
import { seedSampleData } from '../src/seed.ts';
import { createApp } from '../src/index.ts';
import { validatorFor } from '../src/contract.ts';

const people: Record<string, Principal> = {
  seller: { subject: 'seller@example.test', roles: ['policy-registrar'], markets: ['SE'] },
  registrar: { subject: 'registrar@example.test', roles: ['party-registrar'], markets: ['SE'] },
  officerA: { subject: 'dpo-a@example.test', roles: ['privacy-officer'], markets: ['SE'] },
  officerB: { subject: 'dpo-b@example.test', roles: ['privacy-officer'], markets: ['SE'] },
};

const valid = (schema: string, body: unknown) => assert.ok(validatorFor(schema)(structuredClone(body)), `${schema}: ${JSON.stringify(validatorFor(schema).errors)}`);

async function setup() {
  let now = '2026-11-20T10:00:00.000Z';
  const clock = { now: () => now };
  const inst = await compose({
    databases: {},
    engineVersion: 'test',
    clock,
    documents: {
      key: Buffer.alloc(32, 1).toString('base64'),
      publicBaseUrl: 'https://petvold.example.test',
      renderer: { render: async () => new TextEncoder().encode('%PDF-1.7 offer') },
    },
  });
  await seedSampleData(inst, clock);
  while ((await inst.relay.tick()) > 0);
  const app = createApp({ ...inst.deps, auth: { authenticate: async (t) => (t ? (people[t] ?? null) : null) } });
  let n = 0;
  const call = async (method: string, path: string, token: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': 'application/json', 'idempotency-key': `key-erase-${++n}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const offer = async (recipient: unknown) => {
    const r = await call('POST', '/v1/offers', 'seller', {
      market: 'SE',
      productVersion: 'SE-HUND-PLUS@2026.1',
      startDate: '2026-12-01',
      animal: { species: 'dog', breed: 'dog-labrador-retriever', birthDate: '2024-03-01', name: 'Rex' },
      ...('partyId' in (recipient as object) ? {} : { postalCode: '111 22' }),
      recipient,
      requestedVia: 'phone',
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  return { inst, app, call, offer, at: (iso: string) => (now = iso) };
}

test('an erasure request from someone who is not a customer: their offers are found by email address and erased with their PDFs', async () => {
  const { inst, call, offer } = await setup();
  const first = await offer({ name: 'Eva Ek', email: 'eva@example.test' });
  const second = await offer({ name: 'Eva Ek', email: 'EVA@example.test' });
  const found = await call('GET', '/v1/offers?email=eva@example.test', 'officerA');
  assert.deepEqual(found.body.items.map((o: any) => o.id), [first.id, second.id]);

  assert.equal((await call('POST', `/v1/offers/${first.id}/erasures`, 'seller', { reason: 'Asked' })).status, 403, 'parties:erase is needed');
  assert.equal((await call('POST', `/v1/offers/${first.id}/erasures`, 'officerA', { reason: '' })).status, 422);
  const erased = await call('POST', `/v1/offers/${first.id}/erasures`, 'officerA', { reason: 'Asked by email on 20 November' });
  assert.equal(erased.status, 201, JSON.stringify(erased.body));
  valid('Offer', erased.body);
  assert.deepEqual(
    [erased.body.status, erased.body.recipient, erased.body.animal.name, erased.body.erasure.basis, erased.body.premium],
    ['withdrawn', { language: 'sv', erased: true }, undefined, 'erasure-request', first.premium],
  );
  assert.doesNotMatch(JSON.stringify(erased.body), /Eva|eva@|Rex/);
  // The PDF is gone from the archive: no link opens it, and none is made again.
  const pdf = first.documents[0].id;
  assert.ok((await inst.deps.documents!.get(pdf)).erasedAt);
  assert.equal((await call('POST', `/v1/offers/${first.id}/documents`, 'seller', {})).status, 409);
  // Asked again: as it is.
  assert.equal((await call('POST', `/v1/offers/${first.id}/erasures`, 'officerA', { reason: 'Again' })).body.erasure.reason, 'Asked by email on 20 November');
  assert.deepEqual((await call('GET', '/v1/offers?email=eva@example.test', 'officerA')).body.items.map((o: any) => o.id), [second.id]);
});

test('the retention run erases offers that were not accepted, the set number of days after their last day (ADR 0047 §6)', async () => {
  const { call, offer, at } = await setup();
  const open = await offer({ name: 'Bo Ek', email: 'bo@example.test' });
  const withdrawn = await offer({ name: 'Cy Ek', email: 'cy@example.test' });
  await call('POST', `/v1/offers/${withdrawn.id}/withdrawals`, 'seller', { reason: 'Chose another insurer' });
  assert.equal(withdrawn.validUntil, '2026-12-20');

  // 90 days by default: kept to 20 March, erased from the 21st. An open offer is never erased by the run.
  at('2027-03-20T12:00:00.000Z');
  assert.deepEqual((await call('POST', '/v1/retention-runs', 'officerA', { dryRun: true })).body.offers, []);
  at('2027-03-21T12:00:00.000Z');
  const dry = await call('POST', '/v1/retention-runs', 'officerA', { dryRun: true });
  valid('RetentionRunResult', dry.body);
  assert.deepEqual(dry.body.offers, [{ offerId: withdrawn.id, market: 'SE', retainedUntil: '2027-03-20' }]);
  assert.equal((await call('GET', `/v1/offers/${withdrawn.id}`, 'seller')).body.erasure, undefined, 'a dry run erases nothing');
  const run = await call('POST', '/v1/retention-runs', 'officerA', {});
  assert.deepEqual(run.body.offers.map((o: any) => o.offerId), [withdrawn.id]);
  const after = (await call('GET', `/v1/offers/${withdrawn.id}`, 'seller')).body;
  assert.deepEqual([after.erasure.basis, after.erasure.erasedBy, after.recipient], ['retention', 'dpo-a@example.test', { language: 'sv', erased: true }]);
  assert.match(after.erasure.reason, /Retention of 90 days after 2026-12-20 ended 2027-03-20/);
  assert.equal((await call('GET', `/v1/offers/${open.id}`, 'seller')).body.erasure, undefined);

  // A market's own number of days.
  const settings = (await call('GET', '/v1/settings/retention', 'officerA')).body;
  const changed = await call('POST', '/v1/settings/retention/versions', 'officerA', {
    basedOnVersion: settings.version,
    reason: 'Offers kept 30 days',
    markets: { ...settings.markets, SE: { ...settings.markets.SE, offerRetentionDays: 30 } },
  });
  assert.equal(changed.status, 201, JSON.stringify(changed.body));
  valid('RetentionSettings', changed.body);
  assert.equal((await call('POST', '/v1/settings/retention/versions', 'officerA', { basedOnVersion: changed.body.version, reason: 'x', markets: { SE: { years: 10, offerRetentionDays: 0 } } })).status, 422);
});

test("an anonymized customer's offers are erased with the customer (ADR 0028)", async () => {
  const { inst, call, offer } = await setup();
  const party = await call('POST', '/v1/parties', 'registrar', {
    kind: 'person',
    market: 'SE',
    givenName: 'Dan',
    familyName: 'Example',
    email: 'dan@example.test',
    address: { street: 'Example Street 1', postalCode: '11122', city: 'Example City', country: 'SE' },
  });
  assert.equal(party.status, 201, JSON.stringify(party.body));
  const o = await offer({ partyId: party.body.id });
  const req = await call('POST', `/v1/parties/${party.body.id}/erasure-requests`, 'officerA', { basis: 'subject-request', reason: 'Asked by phone' });
  const ok = await call('POST', `/v1/erasure-requests/${req.body.id}/approvals`, 'officerB', { reason: 'No policy' });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const after = (await call('GET', `/v1/offers/${o.id}`, 'seller')).body;
  assert.deepEqual([after.status, after.erasure?.basis, after.animal.name, after.recipient], ['withdrawn', 'party-anonymized', undefined, { partyId: party.body.id }]);
  assert.ok((await inst.deps.documents!.get(o.documents[0].id)).erasedAt);
});
