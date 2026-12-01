/** The demo's test data (ADR 0041), a short run in memory. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compose } from '../src/composition.ts';
import { DEMO_AUTOGIRO, DemoClock, demoIds, random, runDemo } from '../src/demo-data.ts';
import { claimsEventForWebhooks } from '../src/wiring.ts';

const SECRET = `whsec_${Buffer.alloc(32, 'demo-test').toString('base64')}`;

async function run(seed: number) {
  const clock = new DemoClock('2026-06-01T06:00:00.000Z');
  const inst = await compose({ databases: {}, engineVersion: 'test', clock, ids: demoIds(seed), payments: { fake: { secret: SECRET, markets: [{ market: 'SE', currency: 'SEK' }] }, newPayeeHoldDays: 2 } });
  const sum = await runDemo(inst, clock, { from: '2026-06-01', to: '2026-08-15', seed, customersPerDay: 0.6, bankSecret: SECRET, webhookUrl: 'https://demo.example.com/webhooks/petvold' });
  return { inst, sum };
}

test('months of customers, policies, claims, invoices and payments, the same for the same seed', async () => {
  const a = await run(7);
  assert.ok(a.sum.customers > 20 && a.sum.policies > 20, JSON.stringify(a.sum));
  assert.ok(a.sum.claims > 0 && a.sum.payments > 0, JSON.stringify(a.sum));
  // Some dogs have life cover (ADR 0043), on the product priced by hand.
  assert.ok(a.sum.lifePolicies > 0, JSON.stringify(a.sum));
  // Decided claims are paid out; none waits for long.
  const payouts = await a.inst.deps.payments!.payouts();
  assert.ok(payouts.length > 0 && payouts.filter((p) => p.status === 'paid').length >= payouts.length - 3, JSON.stringify(payouts.map((p) => p.status)));
  assert.equal(a.inst.relay.deadLetters().length, 0);
  // The demo service was subscribed before anything happened: every event waits for it.
  const [sub] = await a.inst.deps.webhooks!.list();
  assert.equal(sub?.url, 'https://demo.example.com/webhooks/petvold');
  const invoices = await a.inst.stores.billing.invoices({});
  assert.ok(invoices.length > a.sum.policies / 2);
  // Every payment carries an invoice's reference and amount.
  const refs = new Map(invoices.map((i) => [i.reference.value, i.total]));
  for (const p of await a.inst.stores.payments.payments({})) if (p.reference) assert.equal(refs.get(p.reference), p.amount);
  // Billing matched them: most invoices are paid.
  const paid = (await a.inst.deps.billing!.invoices({ status: 'paid' })).length;
  assert.ok(paid > invoices.length / 2, `${paid} of ${invoices.length} paid`);
  // The insurer's document system sent the notices: only the last day's wait, none is late.
  assert.ok(a.sum.notices > 0, JSON.stringify(a.sum));
  const pending = await a.inst.deps.communications!.list({ status: 'pending' });
  assert.ok(pending.every((n) => n.createdAt >= '2026-08-14' && n.dueBy >= '2026-08-15'), JSON.stringify(pending.map((n) => [n.createdAt, n.dueBy])));

  const b = await run(7);
  assert.deepEqual(b.sum, a.sum);
  assert.deepEqual((await b.inst.stores.billing.invoices({})).map((i) => [i.id, i.number, i.total]), invoices.map((i) => [i.id, i.number, i.total]));
  const c = await run(8);
  assert.notDeepEqual(c.sum, a.sum);
});

test('the random numbers are the same for a seed', () => {
  const r1 = random(42);
  const r2 = random(42);
  const xs = Array.from({ length: 5 }, () => r1());
  assert.deepEqual(Array.from({ length: 5 }, () => r2()), xs);
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test('a dog with life cover dies: the life claim is decided, paid out and the policy ends (ADR 0043)', async () => {
  const clock = new DemoClock('2026-06-01T06:00:00.000Z');
  const inst = await compose({ databases: {}, engineVersion: 'test', clock, ids: demoIds(5), payments: { fake: { secret: SECRET, markets: [{ market: 'SE', currency: 'SEK' }] }, newPayeeHoldDays: 2 } });
  const sum = await runDemo(inst, clock, { from: '2026-06-01', to: '2026-08-31', seed: 5, customersPerDay: 0.6, bankSecret: SECRET, lifeDeathChance: 0.05 });
  assert.ok(sum.lifeClaims > 0, JSON.stringify(sum));
  const service = inst.deps.service;
  const all = await Promise.all((await service.listClaims()).map((c) => service.getClaim(c.id)));
  const life = all.filter((c) => c.kind === 'life');
  assert.equal(life.length, sum.lifeClaims);
  assert.ok(life.every((c) => c.lines.length === 0));
  // Decided, and the payouts ordered.
  const decided = (await Promise.all(life.map((c) => service.getDecisions(c.id)))).filter((d) => d.length > 0);
  assert.ok(decided.length > 0 && decided.every((d) => d.at(-1)!.payout > 0), JSON.stringify(decided.map((d) => d.at(-1)!.payout)));
  // claim.decided carries the life basis, and the payout is the sum times the share (the demo service's check S4).
  for (const d of decided.map((x) => x.at(-1)!)) {
    const e = await claimsEventForWebhooks({ id: '1', event: { type: 'claim.decided', occurredAt: d.decidedAt, decision: d } as never }, async () => ({ market: 'SE', currency: 'SEK' }));
    const life = (e.data as { life: { sum: { amount: number; currency: string }; valueBp: number } }).life;
    assert.equal(life.sum.currency, 'SEK');
    assert.equal(d.payout, Math.floor((life.sum.amount * life.valueBp + 5_000) / 10_000));
  }
  assert.equal(inst.relay.deadLetters().length, 0);
});

test('Autogiro in the demo: mandates from BankID, draws Bankgirot answers, and invoices paid by them (ADR 0042)', async () => {
  const clock = new DemoClock('2026-06-01T06:00:00.000Z');
  const inst = await compose({ databases: {}, engineVersion: 'test', clock, ids: demoIds(7), payments: { fake: { secret: SECRET, markets: [{ market: 'SE', currency: 'SEK' }] }, newPayeeHoldDays: 2, autogiro: DEMO_AUTOGIRO } });
  const sum = await runDemo(inst, clock, { from: '2026-06-01', to: '2026-10-15', seed: 7, customersPerDay: 0.6, bankSecret: SECRET });
  assert.ok(sum.mandates > 0 && sum.draws > 0, JSON.stringify(sum));
  assert.equal(inst.relay.deadLetters().length, 0);
  // Every draw Bankgirot paid paid its invoice.
  const payments = inst.deps.payments!;
  const billing = inst.deps.billing!;
  const paid = (await payments.collections({})).filter((c) => c.status === 'paid');
  assert.equal(paid.length, sum.draws);
  for (const c of paid) {
    // Its payment has the invoice's OCR, and billing matched it to that invoice.
    const r = await inst.stores.billing.receipt(c.result!.paymentId!);
    assert.equal(r?.match?.invoiceId, c.invoiceId, `draw ${c.id}`);
  }
  assert.ok((await billing.invoices({})).some((i) => i.paymentMethod === 'autogiro'));
});
