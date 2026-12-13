/**
 * The demo service's HTTP app: the receiver for Petvold's webhooks, and the
 * pages. The receiver checks the signature, stores the event as received and
 * answers at once, so that Petvold's retries never depend on how the demo
 * reads the event afterwards.
 */
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { accounts as bankAccounts, AUTO_SETTING, BANK_JOBS, BANK_KINDS, dueToPay, makePayments, send, type AutoMode, type BankApi, type BankJob, type BankKind } from './bank.ts';
import { bankChecks, type PetvoldMoney } from './bank-checks.ts';
import { bankPage } from './bank-views.ts';
import { addMails, MAILBOX_SETTING, sendOffer, waitingOffers, type Mail } from './mail.ts';
import { mailPage } from './mail-views.ts';
import { BANK_CHECK_IDS, runChecks } from './checks.ts';
import { moneyChecks } from './money-checks.ts';
import { policiesOfParty, policyStory } from './objects.ts';
import { contentHash, parseCloudEvent, shortType } from './cloud-event.ts';
import { claimPage, partyPage, policyPage } from './object-views.ts';
import { call, got, read, type Got, type Invoice, type PetvoldApi, type PremiumPlan } from './petvold.ts';
import { verify } from './signature.ts';
import { T } from './texts-sv.ts';
import type { BankPayment, EventFilter, Store, StoredEvent } from './store.ts';
import { checksLive, checksPage, eventPage, eventsPage, live, overviewLive, overviewPage, rejectedPage, type CheckRun, type Ctx, type SubscriptionStatus, type UiFilter } from './views.ts';

export interface AppDeps {
  store: Store;
  /** The subscription's secret, or null before the demo has it. */
  secret: () => string | null;
  status: () => SubscriptionStatus;
  now: () => Date;
  /** Where the pages are served, e.g. '/' or '/demo/'. The receiver is always at /webhooks/petvold. */
  basePath: string;
  backofficeUrl: string;
  css: string;
  /** How long an object may wait for its next event before a check fails it. */
  waitMs?: number;
  /** Petvold's API with a token that reads policies, claims, parties and money; without it the pages show the events only. */
  readApi?: PetvoldApi;
  /** The fake bank: where it sends payments, and each customer's start balance in minor units. */
  bank?: { api: BankApi; startBalance: number; /** Starts Petvold's runs from the bank's page, e.g. dev-operations. */ operations?: PetvoldApi };
  /** The mailbox: Petvold's API as the insurer's document system (role document-service), to send offers. */
  documentsApi?: PetvoldApi;
}

/** The day in Stockholm, as the bank books a payment. */
const bankDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Stockholm' }).format(d);

export const RECEIVER_PATH = '/webhooks/petvold';
const PAGE = 100;
/** Headers kept with each call: the ones Petvold sets, never anything else. */
const KEPT = ['webhook-id', 'webhook-timestamp', 'webhook-signature', 'content-type', 'user-agent'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The setting with the highest rejected call acknowledged (check H1). */
const SEEN = 'rejectedSeen';
/** A check run is reused for this long unless something was received. */
const FRESH_MS = 30_000;
const PLANS_FRESH_MS = 5 * 60_000;

/** Midnight in Stockholm at the start of a day, as a UTC time. */
export function stockholmMidnight(day: string): string {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Stockholm', hour: '2-digit', hourCycle: 'h23' }).format(new Date(utc)));
  return new Date(utc - hour * 3_600_000).toISOString();
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

/** The page's filter from the query, and the store's filter from it. */
export function filtersOf(q: (k: string) => string | undefined): { ui: UiFilter; store: EventFilter; offset: number } {
  const v = (k: string) => q(k)?.trim() || undefined;
  const ui: UiFilter = { type: v('type'), market: v('market')?.toUpperCase(), subject: v('subject'), fromDay: v('fromDay'), toDay: v('toDay') };
  const store: EventFilter = { type: ui.type, market: ui.market, subject: ui.subject };
  if (ui.fromDay && DAY.test(ui.fromDay)) store.from = stockholmMidnight(ui.fromDay);
  if (ui.toDay && DAY.test(ui.toDay)) store.to = stockholmMidnight(nextDay(ui.toDay));
  const offset = Math.max(0, Math.floor(Number(q('offset') ?? 0)) || 0);
  return { ui, store, offset };
}

export function createApp(d: AppDeps) {
  const app = new Hono();
  const base = d.basePath.endsWith('/') ? d.basePath : `${d.basePath}/`;
  const ctx: Ctx = { base, backofficeUrl: d.backofficeUrl.replace(/\/$/, '') };
  const listeners = new Set<() => void>();
  // Answers to drop on purpose: the event is stored but Petvold gets 500, so it sends it again (a duplicate).
  let drop = 0;
  const waitMs = d.waitMs ?? 120_000;
  let cached: { at: number; run: CheckRun; events: StoredEvent[]; sent: BankPayment[] } | null = null;
  const changed = () => {
    cached = null;
    listeners.forEach((l) => l());
  };

  // The premium plans are read per policy, so a few hundred calls: kept for five minutes, unless a new term came.
  let plansCache: { at: number; terms: number; plans: Got<PremiumPlan[]> } | null = null;
  async function premiumPlans(api: PetvoldApi, events: StoredEvent[], now: Date): Promise<Got<PremiumPlan[]>> {
    const terms = events.filter((e) => /^petvold\.policy\.(issued|renewed)\./.test(e.event.type));
    if (plansCache && plansCache.terms === terms.length && now.getTime() - plansCache.at < PLANS_FRESH_MS) return plansCache.plans;
    const plans = await got(read.plansOf(api, [...new Set(terms.map((e) => e.event.subject))]));
    plansCache = { at: now.getTime(), terms: terms.length, plans };
    return plans;
  }

  /** The checks over everything received, run again when something came or the run is old. */
  async function checks(): Promise<CheckRun> {
    return (await received()).run;
  }

  /** Every event received, and the checks over them. */
  async function received(): Promise<{ run: CheckRun; events: StoredEvent[]; sent: BankPayment[] }> {
    const now = d.now();
    if (cached && now.getTime() - cached.at < FRESH_MS) return cached;
    const seen = (await d.store.setting<number>(SEEN)) ?? 0;
    const [events, rejected, sent] = await Promise.all([d.store.all(), d.store.rejected(1000, seen), d.store.bankPayments()]);
    const api = d.readApi;
    const [money, invoices, plans] = api
      ? await Promise.all([
          got(Promise.all([read.payments(api), read.receivedPayments(api), read.payouts(api)]).then(([payments, received, payouts]): PetvoldMoney => ({ payments, received, payouts }))),
          got(read.invoices(api)),
          premiumPlans(api, events, now),
        ])
      : [null, null, null];
    const hour = new Map<string, number>();
    for (const e of events) {
      if (now.getTime() - Date.parse(e.receivedAt) > 3_600_000) continue;
      const t = shortType(e.event.type);
      hour.set(t, (hour.get(t) ?? 0) + 1);
    }
    const run: CheckRun = {
      at: now.toISOString(),
      results: [...runChecks({ events, rejected, now, waitMs }), ...[...bankChecks({ events, sent, petvold: money, now, waitMs }), ...moneyChecks({ events, invoices, plans, now, waitMs })].sort((a, b) => BANK_CHECK_IDS.indexOf(a.id as never) - BANK_CHECK_IDS.indexOf(b.id as never))],
      lastHour: [...hour].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
      events: events.length,
    };
    cached = { at: now.getTime(), run, events, sent };
    return cached;
  }

  app.get('/health', (c) => c.json({ status: 'ok', subscription: d.status().state }));

  app.post(RECEIVER_PATH, bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ title: 'The body is too large' }, 413) }), async (c) => {
    const body = await c.req.text();
    const headers: Record<string, string> = {};
    for (const k of KEPT) {
      const v = c.req.header(k);
      if (v !== undefined) headers[k] = v;
    }
    const webhookId = headers['webhook-id'] ?? null;
    const receivedAt = d.now().toISOString();
    const secret = d.secret();
    // Before the demo has the secret it cannot tell; Petvold tries again later.
    if (!secret) return c.json({ title: 'The demo has no subscription yet' }, 503);
    const problem = verify(secret, { id: headers['webhook-id'], timestamp: headers['webhook-timestamp'], signature: headers['webhook-signature'] }, body, Math.floor(d.now().getTime() / 1000));
    if (problem) {
      await d.store.reject({ webhookId, receivedAt, reason: problem, headers, body: body.slice(0, 65_536) });
      changed();
      return c.json({ title: 'The signature does not hold', detail: problem }, 401);
    }
    const event = parseCloudEvent(body);
    if (typeof event === 'string') {
      await d.store.reject({ webhookId, receivedAt, reason: `not-a-cloud-event: ${event}`, headers, body: body.slice(0, 65_536) });
      changed();
      return c.json({ title: 'Not a CloudEvent', detail: event }, 400);
    }
    await d.store.receive(event, { webhookId: webhookId!, receivedAt, headers, bodySha256: contentHash(event) });
    // An offer's notice or its PDF: the mailbox sends it after the answer, so the receiver never waits for it.
    if (/^petvold\.notice\.(created|document_made)\./.test(event.type) && (event.data as Record<string, unknown> | undefined)?.noticeType === 'offer') {
      setTimeout(() => void sendMail().catch((err) => console.error(`The mailbox failed: ${err instanceof Error ? err.message : err}`)), 0);
    }
    if (drop > 0) {
      drop--;
      changed();
      return c.json({ title: 'The demo dropped this answer on purpose', detail: 'The event is stored; send it again' }, 500);
    }
    changed();
    return c.body(null, 204);
  });

  app.post('/drop-answer', (c) => {
    drop++;
    changed();
    return c.redirect(`${base}events`, 303);
  });

  app.get('/assets/demo.css', (c) => c.body(d.css, 200, { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' }));

  app.get('/', async (c) => {
    const [counts, run] = await Promise.all([d.store.counts(), checks()]);
    return c.html(overviewPage(ctx, d.status(), counts, run));
  });

  app.get('/live/overview', async (c) => {
    const [counts, run] = await Promise.all([d.store.counts(), checks()]);
    return c.html(overviewLive(ctx, d.status(), counts, run));
  });

  app.get('/checks', async (c) => c.html(checksPage(ctx, await checks(), Math.round(waitMs / 60_000))));
  app.get('/live/checks', async (c) => c.html(checksLive(ctx, await checks(), Math.round(waitMs / 60_000))));

  // A policy, a claim and a customer: the events, the checks and what Petvold's API says now.
  app.get('/policies/:id', async (c) => {
    const id = c.req.param('id');
    const { run, events } = await received();
    const api = d.readApi;
    if (!api) return c.html(policyPage(ctx, id, events, run.results, null));
    const story = policyStory(events, id);
    const [policy, animal, holder, plans, invoices, claims] = await Promise.all([
      got(read.policy(api, id)),
      story.animalId ? got(read.animal(api, story.animalId)) : null,
      story.policyholder ? got(read.party(api, story.policyholder)) : null,
      got(read.premiumPlans(api, id)),
      got(read.invoicesOfPolicy(api, id)),
      got(read.claimsOf(api, id)),
    ]);
    return c.html(policyPage(ctx, id, events, run.results, { policy, animal, holder, plans, invoices, claims }));
  });

  app.get('/claims/:id', async (c) => {
    const id = c.req.param('id');
    const { run, events } = await received();
    const api = d.readApi;
    if (!api) return c.html(claimPage(ctx, id, events, run.results, null));
    const [claim, payouts] = await Promise.all([got(read.claim(api, id)), got(read.payoutsOfClaim(api, id))]);
    const summaries = claim.ok ? await got(read.claimsOf(api, claim.value.policyId)) : null;
    const summary = summaries?.ok ? (summaries.value.find((x) => x.id === id) ?? null) : null;
    return c.html(claimPage(ctx, id, events, run.results, { claim, summary, payouts }));
  });

  app.get('/parties/:id', async (c) => {
    const id = c.req.param('id');
    const { run, events } = await received();
    const api = d.readApi;
    const { sent } = await received();
    const bankOf = (owner: string) => (d.bank ? { account: bankAccounts(events, sent, d.bank.startBalance).find((a) => a.owner === owner), startBalance: d.bank.startBalance } : undefined);
    if (!api) return c.html(partyPage(ctx, id, events, run.results, null, bankOf(id)));
    const animalIds = [...new Set(policiesOfParty(events, id).map((p) => policyStory(events, p).animalId).filter((a): a is string => !!a))];
    const [party, accounts, found] = await Promise.all([got(read.party(api, id)), got(read.accountsOf(api, id)), Promise.all(animalIds.map((a) => got(read.animal(api, a))))]);
    const animals = new Map(found.flatMap((g) => (g.ok ? [[g.value.id, g.value] as const] : [])));
    const invoices = accounts.ok
      ? await got(Promise.all(accounts.value.map((a) => read.invoicesOfAccount(api, a.id))).then((x) => x.flat()))
      : ({ ok: false, status: accounts.status, message: accounts.message } as const);
    return c.html(partyPage(ctx, id, events, run.results, { party, animals, accounts, invoices }, bankOf(id)));
  });

  // The fake bank: invoices to pay, the accounts, and the customers' actions.
  async function showBank(error?: string, ran?: { job: string; status: string; summary: string }) {
    const { events, sent } = await received();
    const [invoices, auto] = await Promise.all([d.readApi ? got(read.openInvoices(d.readApi)) : null, d.store.setting<AutoMode>(AUTO_SETTING)]);
    return bankPage(ctx, invoices, bankAccounts(events, sent, d.bank?.startBalance ?? 0), sent, { error, ran, auto: auto ?? { enabled: false, skipPercent: 0 }, jobs: !!d.bank?.operations });
  }

  /** A customer's action on an invoice: the payments are stored, sent, and Petvold's answer kept. */
  async function pay(kind: BankKind, i: Invoice) {
    const now = d.now();
    const payments = makePayments(kind, { id: i.id, partyId: i.partyId, market: i.market, currency: i.currency, open: i.open, reference: i.reference.value }, now, bankDay(now));
    await d.store.addBankPayments(payments);
    const answer = await send(d.bank!.api, payments, now);
    await d.store.setBankAnswer(payments[0]!.notificationId, answer);
    changed();
  }

  /** Automatic mode: pays the invoices due today that the bank has not paid; how many it paid. */
  async function autoPay(): Promise<number> {
    const auto = await d.store.setting<AutoMode>(AUTO_SETTING);
    if (!auto?.enabled || !d.readApi || !d.bank) return 0;
    const invoices = await got(read.openInvoices(d.readApi));
    if (!invoices.ok) return 0;
    const due = dueToPay(invoices.value, await d.store.bankPayments(), bankDay(d.now()), auto.skipPercent);
    for (const i of due) await pay('pay', i);
    return due.length;
  }

  // One sending at a time, so an offer is never sent twice.
  let sending: Promise<number> = Promise.resolve(0);
  /** The mailbox: sends the offers whose notices have their PDF; how many it handled. */
  function sendMail(): Promise<number> {
    sending = sending.catch(() => 0).then(async () => {
      const api = d.documentsApi;
      if (!api) return 0;
      const mailbox = (await d.store.setting<Mail[]>(MAILBOX_SETTING)) ?? [];
      const handled: Mail[] = [];
      for (const w of waitingOffers(await d.store.all(), mailbox)) {
        const m = await got(sendOffer(api, w.noticeId, d.now()));
        if (!m.ok) console.error(`The mailbox could not send ${w.noticeId}: ${m.message}`);
        else if (m.value) handled.push(m.value);
      }
      if (handled.length) {
        await d.store.setSetting(MAILBOX_SETTING, addMails(mailbox, handled), d.now().toISOString());
        changed();
      }
      return handled.length;
    });
    return sending;
  }

  async function showMail(error?: string) {
    const mails = (await d.store.setting<Mail[]>(MAILBOX_SETTING)) ?? [];
    return mailPage(ctx, { mails, waiting: waitingOffers(await d.store.all(), mails).length, api: !!d.documentsApi, error });
  }

  app.get('/mail', async (c) => c.html(await showMail()));

  app.post('/mail/send', async (c) => {
    if (!d.documentsApi) return c.html(await showMail(T.mailNoApi), 409);
    await sendMail();
    return c.redirect(`${base}mail`, 303);
  });

  app.get('/bank', async (c) => {
    const ran = c.req.query('ran');
    return c.html(await showBank(undefined, ran ? { job: ran, status: c.req.query('status') ?? '', summary: c.req.query('summary') ?? '' } : undefined));
  });

  app.post('/bank/pay', async (c) => {
    const form = await c.req.parseBody();
    const kind = String(form.kind ?? '') as BankKind;
    const invoiceId = String(form.invoiceId ?? '');
    if (!BANK_KINDS.includes(kind) || !/^inv_[A-Za-z0-9]+$/.test(invoiceId)) return c.html(await showBank(T.payFailed('kind or invoice')), 400);
    if (!d.readApi || !d.bank) return c.html(await showBank(T.bankNoApi), 409);
    const inv = await got(read.invoice(d.readApi, invoiceId));
    if (!inv.ok) return c.html(await showBank(T.payFailed(inv.message)), 502);
    if (inv.value.open <= 0) return c.html(await showBank(T.nothingOpen), 409);
    await pay(kind, inv.value);
    return c.redirect(`${base}bank`, 303);
  });

  // Starts one of Petvold's runs in a market, so the demo need not wait for the night.
  app.post('/bank/jobs', async (c) => {
    const form = await c.req.parseBody();
    const job = String(form.job ?? '') as BankJob;
    const market = String(form.market ?? 'SE').toUpperCase();
    if (!BANK_JOBS.includes(job) || !/^[A-Z]{2}$/.test(market)) return c.html(await showBank(T.payFailed('job or market')), 400);
    if (!d.bank?.operations) return c.html(await showBank(T.bankNoApi), 409);
    const run = await got(call<{ status: string; result?: Record<string, unknown> }>(d.bank.operations, 'POST', `/v1/jobs/${job}/runs`, { market }, true));
    const summary = run.ok ? Object.entries(run.value.result ?? {}).filter(([, v]) => typeof v === 'number').map(([k, v]) => `${k} ${v}`).join(', ') : run.message;
    const q = new URLSearchParams({ ran: job, status: run.ok ? run.value.status : 'failed', summary });
    return c.redirect(`${base}bank?${q}`, 303);
  });

  app.post('/bank/auto', async (c) => {
    const form = await c.req.parseBody();
    const skip = Math.round(Number(form.skipPercent ?? 0));
    const auto: AutoMode = { enabled: form.enabled === 'on' || form.enabled === 'true', skipPercent: Number.isFinite(skip) ? Math.min(100, Math.max(0, skip)) : 0 };
    await d.store.setSetting(AUTO_SETTING, auto, d.now().toISOString());
    return c.redirect(`${base}bank`, 303);
  });

  app.get('/events', async (c) => {
    const f = filtersOf((k) => c.req.query(k));
    const [counts, items] = await Promise.all([d.store.counts(), d.store.events(f.store, PAGE, f.offset)]);
    return c.html(eventsPage(ctx, d.status(), counts, f.ui, items, f.offset, PAGE, drop));
  });

  app.get('/live/events', async (c) => {
    const f = filtersOf((k) => c.req.query(k));
    const [counts, items] = await Promise.all([d.store.counts(), d.store.events(f.store, PAGE, f.offset)]);
    return c.html(live(ctx, d.status(), counts, f.ui, items, f.offset, PAGE, drop));
  });

  app.get('/events/:id', async (c) => {
    const found = await d.store.event(c.req.param('id'));
    return c.html(eventPage(ctx, found), found ? 200 : 404);
  });

  app.get('/rejected', async (c) => {
    const [items, seen] = await Promise.all([d.store.rejected(200), d.store.setting<number>(SEEN)]);
    return c.html(rejectedPage(ctx, items, seen ?? 0));
  });

  // Acknowledge every rejected call so far: H1 no longer counts them, the list keeps them.
  app.post('/rejected/acknowledge', async (c) => {
    const [newest] = await d.store.rejected(1);
    if (newest) await d.store.setSetting(SEEN, newest.id, d.now().toISOString());
    changed();
    return c.redirect(`${base}rejected`, 303);
  });

  // Server-sent events: 'changed' when something was received, so an open page reloads its list.
  app.get('/stream', (c) =>
    streamSSE(c, async (stream) => {
      let wake: (() => void) | null = null;
      let pending = false;
      const listener = () => {
        pending = true;
        wake?.();
      };
      listeners.add(listener);
      stream.onAbort(() => {
        listeners.delete(listener);
        wake?.();
      });
      while (!stream.aborted) {
        if (pending) {
          pending = false;
          await stream.writeSSE({ event: 'changed', data: '' });
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 25_000);
        });
        wake = null;
        // A comment keeps proxies from closing a quiet connection.
        if (!pending && !stream.aborted) await stream.write(': ping\n\n');
      }
    }),
  );

  return Object.assign(app, { autoPay, sendMail });
}
