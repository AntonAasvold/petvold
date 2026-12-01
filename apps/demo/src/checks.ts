/**
 * The checks (docs/teknik/demotjanst.md, Kontrollerna): rules over the events
 * received, each pointing out the objects that do not hold. Pure: the same
 * events, rejected calls and time give the same result, so each check is
 * tested with events written by hand.
 *
 * An object that waits for an event which has not come yet is 'waiting' until
 * the wait has passed since the demo received the event before it, then
 * 'fail'. Petvold promises no order (ADR 0033), so events are put in the order
 * Petvold made them: by time, by sequence within a source, then by receipt.
 */
import { shortType } from './cloud-event.ts';
import type { Rejected, StoredEvent } from './store.ts';

export const CHECK_IDS = ['H1', 'H2', 'H3', 'P1', 'P2', 'P3', 'P4', 'P5', 'S1', 'S2', 'S3', 'S4', 'A1', 'M1'] as const;
/** The bank's checks (bank-checks.ts) need what the bank sent and Petvold's money as well as the events. */
export const BANK_CHECK_IDS = ['B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'B7', 'B8'] as const;
export type CheckId = (typeof CHECK_IDS)[number] | (typeof BANK_CHECK_IDS)[number];

/** Why an object does not hold, as a code with its values; the page words it. */
export type Reason = { code: string } & Record<string, string | number>;

export interface Finding {
  /** The object: a policy, claim, notice or application id, or the call. */
  object: string;
  status: 'waiting' | 'fail';
  reason: Reason;
  /** The event that shows it, when there is one. */
  eventId?: string;
  at: string;
}

export interface CheckResult {
  id: CheckId;
  /** How many objects the check looked at. */
  checked: number;
  findings: Finding[];
  /** Worth seeing although nothing is wrong, e.g. how many duplicates came. */
  info?: Reason;
}

export interface CheckInput {
  events: StoredEvent[];
  /** Rejected calls not yet acknowledged. */
  rejected: Rejected[];
  now: Date;
  waitMs: number;
}

type Data = Record<string, unknown>;

interface Ev {
  s: StoredEvent;
  type: string;
  data: Data;
}

const str = (d: Data, k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
const int = (d: Data, k: string) => (Number.isInteger(d[k]) ? (d[k] as number) : undefined);
const money = (d: Data, k: string): { amount: number; currency: string } | undefined => {
  const m = d[k];
  if (!m || typeof m !== 'object') return undefined;
  const o = m as Data;
  return Number.isInteger(o.amount) && typeof o.currency === 'string' ? { amount: o.amount as number, currency: o.currency } : undefined;
};

/** The order Petvold made two events in. */
export function compareEvents(a: StoredEvent, b: StoredEvent): number {
  const t = Date.parse(a.event.time) - Date.parse(b.event.time);
  if (t) return t;
  const sa = a.event.sequence;
  const sb = b.event.sequence;
  if (a.event.source === b.event.source && sa && sb && sa !== sb) return sa < sb ? -1 : 1;
  return a.seq - b.seq;
}

class Events {
  readonly all: Ev[];
  private byType = new Map<string, Ev[]>();

  constructor(
    events: StoredEvent[],
    private readonly now: number,
    private readonly waitMs: number,
  ) {
    this.all = [...events].sort(compareEvents).map((s) => ({ s, type: shortType(s.event.type), data: (s.event.data ?? {}) as Data }));
    for (const e of this.all) {
      const list = this.byType.get(e.type) ?? [];
      list.push(e);
      this.byType.set(e.type, list);
    }
  }

  of(type: string): Ev[] {
    return this.byType.get(type) ?? [];
  }

  /** Grouped by a key, each group in order; events without the key are left out. */
  groupBy(filter: (e: Ev) => boolean, key: (e: Ev) => string | undefined): Map<string, Ev[]> {
    const m = new Map<string, Ev[]>();
    for (const e of this.all) {
      if (!filter(e)) continue;
      const k = key(e);
      if (!k) continue;
      const list = m.get(k) ?? [];
      list.push(e);
      m.set(k, list);
    }
    return m;
  }

  /** Waiting while the event that should have been followed is newer than the wait, then a failure. */
  pending(after: Ev): 'waiting' | 'fail' {
    return this.now - Date.parse(after.s.receivedAt) < this.waitMs ? 'waiting' : 'fail';
  }
}

const finding = (object: string, status: Finding['status'], e: Ev, reason: Reason): Finding => ({ object, status, reason, eventId: e.s.id, at: e.s.event.time });

/** H1: every call is signed and on time. A rejected call fails until it is acknowledged. */
function h1(x: Events, rejected: Rejected[]): CheckResult {
  return {
    id: 'H1',
    checked: x.all.length + rejected.length,
    findings: rejected.map((r) => ({ object: r.webhookId ?? `#${r.id}`, status: 'fail', reason: { code: 'rejected', reason: r.reason }, at: r.receivedAt })),
  };
}

/** H2: a repeat counts once. It is no fault, but the same id with another event is. */
function h2(x: Events): CheckResult {
  let duplicates = 0;
  const findings: Finding[] = [];
  for (const e of x.all) {
    duplicates += e.s.deliveries - 1;
    if (e.s.variants > 1) findings.push(finding(e.s.event.subject, 'fail', e, { code: 'same-id-other-content', id: e.s.id, variants: e.s.variants }));
  }
  return { id: 'H2', checked: x.all.length, findings, info: { code: 'duplicates', n: duplicates } };
}

const MONEY_KEYS = /^(amount|payout|refund|premium|premiumAdjustment|total|credited|paid|open|balance)$/;
const CURRENCY = /^[A-Z]{3}$/;

/** H3: amounts are integers with a currency of three letters, one currency per policy and per claim. */
function h3(x: Events): CheckResult {
  const findings: Finding[] = [];
  const currencies = new Map<string, { set: Set<string>; last: Ev }>();
  let checked = 0;
  for (const e of x.all) {
    const found: string[] = [];
    let bad: Reason | null = null;
    for (const [k, v] of Object.entries(e.data)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && ('amount' in v || 'currency' in v)) {
        const m = v as Data;
        if (!Number.isInteger(m.amount)) bad ??= { code: 'amount-not-integer', field: k, value: String(m.amount) };
        else if (typeof m.currency !== 'string' || !CURRENCY.test(m.currency)) bad ??= { code: 'bad-currency', field: k, value: String(m.currency) };
        else found.push(m.currency);
      } else if (typeof v === 'number' && MONEY_KEYS.test(k)) {
        if (!Number.isInteger(v)) bad ??= { code: 'amount-not-integer', field: k, value: String(v) };
        const c = e.data.currency;
        if (typeof c !== 'string' || !CURRENCY.test(c)) bad ??= { code: 'bad-currency', field: 'currency', value: String(c) };
      } else if (k === 'currency') {
        if (typeof v !== 'string' || !CURRENCY.test(v)) bad ??= { code: 'bad-currency', field: k, value: String(v) };
        else found.push(v);
      }
    }
    if (!found.length && !bad) continue;
    checked++;
    if (bad) findings.push(finding(e.s.event.subject, 'fail', e, bad));
    const subject = e.s.event.subject;
    const owners = new Set([str(e.data, 'policyId'), str(e.data, 'claimId'), subject.startsWith('pol_') || subject.startsWith('clm_') ? subject : undefined]);
    for (const o of owners) {
      if (!o) continue;
      const c = currencies.get(o) ?? { set: new Set<string>(), last: e };
      for (const f of found) c.set.add(f);
      c.last = e;
      currencies.set(o, c);
    }
  }
  for (const [object, c] of currencies) {
    if (c.set.size > 1) findings.push(finding(object, 'fail', c.last, { code: 'several-currencies', currencies: [...c.set].sort().join(', ') }));
  }
  return { id: 'H3', checked, findings };
}

/** P1: an accepted application gives a policy with the application's id. */
function p1(x: Events): CheckResult {
  const issued = new Set(x.of('policy.issued').map((e) => str(e.data, 'applicationId')));
  const findings: Finding[] = [];
  const accepted = x.of('application.accepted');
  for (const e of accepted) {
    const app = str(e.data, 'applicationId') ?? e.s.event.subject;
    if (!issued.has(app)) findings.push(finding(app, x.pending(e), e, { code: 'no-policy-for-application', policyId: str(e.data, 'policyId') ?? '' }));
  }
  return { id: 'P1', checked: accepted.length, findings };
}

interface Term {
  start: string;
  end: string;
  premium: number;
  currency: string;
  /** Raises in the term's premium from changes. */
  raised: number;
}

/** P2–P5, over each policy's events in order. */
function policies(x: Events): CheckResult[] {
  const out: Record<'P2' | 'P3' | 'P4' | 'P5', CheckResult> = {
    P2: { id: 'P2', checked: 0, findings: [] },
    P3: { id: 'P3', checked: 0, findings: [] },
    P4: { id: 'P4', checked: 0, findings: [] },
    P5: { id: 'P5', checked: 0, findings: [] },
  };
  const groups = x.groupBy(
    (e) => e.type.startsWith('policy.'),
    (e) => e.s.event.subject,
  );
  for (const [policyId, evs] of groups) {
    const terms = new Map<number, Term>();
    const cancels = new Set<string>();
    const reversed = new Set<string>();
    let holder: string | undefined;
    const add = (check: keyof typeof out, status: Finding['status'], e: Ev, reason: Reason) => out[check].findings.push(finding(policyId, status, e, reason));
    for (const e of evs) {
      const d = e.data;
      switch (e.type) {
        case 'policy.issued': {
          const premium = money(d, 'premium');
          terms.set(1, { start: str(d, 'startDate') ?? '', end: str(d, 'endDate') ?? '', premium: premium?.amount ?? 0, currency: premium?.currency ?? '', raised: 0 });
          holder = str(d, 'policyholderPartyId');
          break;
        }
        case 'policy.renewed': {
          out.P2.checked++;
          const n = int(d, 'termNo') ?? 0;
          const start = str(d, 'startDate') ?? '';
          const prev = terms.get(n - 1);
          if (!prev) add('P2', x.pending(e), e, { code: 'previous-term-missing', termNo: n });
          else if (prev.end !== start) add('P2', 'fail', e, { code: 'term-gap', termNo: n, start, expected: prev.end });
          const premium = money(d, 'premium');
          terms.set(n, { start, end: str(d, 'endDate') ?? '', premium: premium?.amount ?? 0, currency: premium?.currency ?? '', raised: 0 });
          break;
        }
        case 'policy.changed': {
          const term = terms.get(int(d, 'termNo') ?? 0);
          const adj = int(d, 'premiumAdjustment') ?? 0;
          if (term && adj > 0) term.raised += adj;
          break;
        }
        case 'policy.transferred': {
          out.P5.checked++;
          const from = str(d, 'fromPartyId');
          if (holder === undefined) add('P5', x.pending(e), e, { code: 'issued-missing' });
          else if (from !== holder) add('P5', 'fail', e, { code: 'not-the-policyholder', from: from ?? '', holder });
          holder = str(d, 'toPartyId');
          break;
        }
        case 'policy.cancelled': {
          out.P3.checked++;
          const tx = str(d, 'transactionId');
          if (tx) cancels.add(tx);
          const eff = str(d, 'effectiveDate') ?? '';
          const refund = money(d, 'refund');
          if (!terms.size) {
            add('P3', x.pending(e), e, { code: 'issued-missing' });
            break;
          }
          const known = [...terms.values()];
          if (!known.some((t) => t.start <= eff && eff <= t.end)) {
            add('P3', 'fail', e, { code: 'outside-terms', date: eff });
            break;
          }
          // The terms the cancellation takes away from: those that end after it.
          const affected = known.filter((t) => t.end > eff);
          const max = affected.reduce((s, t) => s + t.premium + t.raised, 0);
          if (refund && refund.amount > max) add('P3', 'fail', e, { code: 'refund-too-large', refund: refund.amount, max, currency: refund.currency });
          break;
        }
        case 'policy.reinstated': {
          out.P4.checked++;
          const reverses = str(d, 'reverses') ?? '';
          if (!cancels.has(reverses)) add('P4', x.pending(e), e, { code: 'reverses-unknown', transactionId: reverses });
          else if (reversed.has(reverses)) add('P4', 'fail', e, { code: 'reversed-twice', transactionId: reverses });
          reversed.add(reverses);
          break;
        }
      }
    }
  }
  return [out.P2, out.P3, out.P4, out.P5];
}

const claimOf = (e: Ev) => str(e.data, 'claimId') ?? (e.s.event.subject.startsWith('clm_') ? e.s.event.subject : undefined);

/** S1–S3, over each claim's events in order. */
function claims(x: Events): CheckResult[] {
  const s1: CheckResult = { id: 'S1', checked: 0, findings: [] };
  const s2: CheckResult = { id: 'S2', checked: 0, findings: [] };
  const s3: CheckResult = { id: 'S3', checked: 0, findings: [] };
  const groups = x.groupBy((e) => e.type.startsWith('claim.'), claimOf);
  for (const [claimId, evs] of groups) {
    s1.checked++;
    // S1: everything after the registration. One finding per claim is enough.
    const registered = evs.find((e) => e.type === 'claim.registered');
    const early = evs.find((e) => e.type !== 'claim.registered' && (!registered || compareEvents(e.s, registered.s) < 0));
    if (early) s1.findings.push(finding(claimId, registered ? 'fail' : x.pending(early), early, { code: registered ? 'before-registered' : 'registered-missing', type: early.type }));

    // S2: a proposal is answered by a decision or returned. An open one waits for an approver, with no limit.
    const open = new Map<string, Ev>();
    const answered = new Set<string>();
    for (const e of evs) {
      const id = str(e.data, 'proposalId') ?? '';
      if (e.type === 'claim.decision_proposed') {
        s2.checked++;
        open.set(id, e);
      } else if (e.type === 'claim.proposal_returned') {
        if (answered.has(id)) s2.findings.push(finding(claimId, 'fail', e, { code: 'proposal-answered-twice', proposalId: id }));
        else if (!open.has(id)) s2.findings.push(finding(claimId, x.pending(e), e, { code: 'proposal-unknown', proposalId: id }));
        open.delete(id);
        answered.add(id);
      } else if (e.type === 'claim.decided') {
        for (const k of open.keys()) answered.add(k);
        open.clear();
      }
    }
    for (const [id, e] of open) s2.findings.push(finding(claimId, 'waiting', e, { code: 'proposal-open', proposalId: id }));

    // S3: each decision that raises the payout has one order with the rise, and each that lowers it one reduction.
    const decided = evs.filter((e) => e.type === 'claim.decided').sort((a, b) => (int(a.data, 'seq') ?? 0) - (int(b.data, 'seq') ?? 0));
    const orders = evs.filter((e) => e.type === 'claim.payout_ordered');
    const reductions = evs.filter((e) => e.type === 'claim.payout_reduced');
    if (!decided.length && !orders.length && !reductions.length) continue;
    s3.checked++;
    const known = new Set(decided.map((e) => str(e.data, 'decisionId')));
    let prev = 0;
    for (const [i, e] of decided.entries()) {
      const seq = int(e.data, 'seq') ?? 0;
      if (seq !== i + 1) {
        s3.findings.push(finding(claimId, x.pending(e), e, { code: 'decision-missing', seq: i + 1 }));
        break;
      }
      const decisionId = str(e.data, 'decisionId') ?? '';
      const payout = int(e.data, 'payout') ?? 0;
      const diff = payout - prev;
      prev = payout;
      const pairs: [string, Ev[], number][] = [
        ['claim.payout_ordered', orders.filter((o) => str(o.data, 'decisionId') === decisionId), Math.max(diff, 0)],
        ['claim.payout_reduced', reductions.filter((o) => str(o.data, 'decisionId') === decisionId), Math.max(-diff, 0)],
      ];
      for (const [type, found, expected] of pairs) {
        if (expected === 0 && found.length) s3.findings.push(finding(claimId, 'fail', found[0]!, { code: 'unexpected', type, decisionId }));
        else if (expected > 0 && !found.length) s3.findings.push(finding(claimId, x.pending(e), e, { code: 'missing', type, decisionId, amount: expected, currency: str(e.data, 'currency') ?? '' }));
        else if (expected > 0 && found.length > 1) s3.findings.push(finding(claimId, 'fail', found[1]!, { code: 'several', type, decisionId, n: found.length }));
        else if (expected > 0 && int(found[0]!.data, 'amount') !== expected) {
          s3.findings.push(finding(claimId, 'fail', found[0]!, { code: 'wrong-amount', type, decisionId, amount: int(found[0]!.data, 'amount') ?? 0, expected, currency: str(e.data, 'currency') ?? '' }));
        }
      }
    }
    for (const o of [...orders, ...reductions]) {
      if (!known.has(str(o.data, 'decisionId'))) s3.findings.push(finding(claimId, x.pending(o), o, { code: 'decision-unknown', type: o.type, decisionId: str(o.data, 'decisionId') ?? '' }));
    }
  }
  return [s1, s2, s3];
}

/** Half up, once: as Petvold rounds a share of an amount. */
const shareOf = (amount: number, bp: number) => Math.floor((amount * bp + 5_000) / 10_000);

/**
 * S4: a life claim's payout (ADR 0043). The decision says the sum and the
 * share for the age; the payout is the sum times the share. The sum is the
 * policy's life sum on the day the animal died, from policy.issued,
 * policy.renewed and policy.changed, or less within the waiting period of a raise.
 */
function s4(x: Events): CheckResult {
  const out: CheckResult = { id: 'S4', checked: 0, findings: [] };
  // The policy's life sum from each day on, in the order the events came; 0: none.
  const lifeFrom = new Map<string, { from: string; sum: number }[]>();
  for (const e of x.all) {
    const day = e.type === 'policy.changed' ? str(e.data, 'from') : e.type === 'policy.issued' || e.type === 'policy.renewed' ? str(e.data, 'startDate') : undefined;
    if (!day) continue;
    const policyId = str(e.data, 'policyId') ?? e.s.event.subject;
    const life = e.data.life as Data | undefined;
    const list = (lifeFrom.get(policyId) ?? []).filter((l) => l.from < day);
    list.push({ from: day, sum: (life && money(life, 'sum')?.amount) ?? 0 });
    lifeFrom.set(policyId, list);
  }
  const registered = new Map(x.of('claim.registered').map((e) => [claimOf(e), e]));
  for (const e of x.of('claim.decided')) {
    const claimId = claimOf(e) ?? '';
    const reg = registered.get(claimId);
    const life = e.data.life as Data | undefined;
    if (!life && str(reg?.data ?? {}, 'kind') !== 'life') continue;
    out.checked++;
    if (!reg) {
      out.findings.push(finding(claimId, x.pending(e), e, { code: 'registered-missing', type: e.type }));
      continue;
    }
    if (!life) {
      out.findings.push(finding(claimId, 'fail', e, { code: 'life-basis-missing', decisionId: str(e.data, 'decisionId') ?? '' }));
      continue;
    }
    const payout = int(e.data, 'payout') ?? 0;
    const currency = str(e.data, 'currency') ?? '';
    if (str(e.data, 'outcome') === 'rejected') {
      if (payout !== 0) out.findings.push(finding(claimId, 'fail', e, { code: 'life-rejected-paid', amount: payout, currency }));
      continue;
    }
    const sum = money(life, 'sum')?.amount ?? 0;
    const valueBp = int(life, 'valueBp') ?? 0;
    const died = str(reg.data, 'treatmentFrom') ?? '';
    const policyId = str(reg.data, 'policyId') ?? '';
    const onPolicy = [...(lifeFrom.get(policyId) ?? [])].reverse().find((l) => l.from <= died);
    if (!onPolicy) out.findings.push(finding(claimId, x.pending(e), e, { code: 'life-policy-unknown', policyId }));
    else if (onPolicy.sum === 0) out.findings.push(finding(claimId, 'fail', e, { code: 'life-without-cover', policyId, date: died }));
    else if (sum > onPolicy.sum) out.findings.push(finding(claimId, 'fail', e, { code: 'life-sum-above-policy', amount: sum, expected: onPolicy.sum, currency }));
    if (payout !== shareOf(sum, valueBp)) {
      out.findings.push(finding(claimId, 'fail', e, { code: 'life-payout', amount: payout, expected: shareOf(sum, valueBp), percent: valueBp / 100, currency }));
    }
  }
  return out;
}

/** Days a draw may take after the due date: the next bank day over a long weekend, and Bankgirot's report. */
export const DRAW_DAYS = 5;

const plusDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * A1: every invoice drawn by Autogiro (invoice.issued with paymentMethod
 * autogiro, ADR 0042) is answered: paid by the draw (invoice.paid), failed
 * (collection.failed) or credited first. It waits until a few days after the
 * due date. A failed draw is of an invoice drawn by Autogiro.
 */
function a1(x: Events, today: string): CheckResult {
  const out: CheckResult = { id: 'A1', checked: 0, findings: [] };
  const issued = new Map(x.of('invoice.issued').map((e) => [e.s.event.subject, e]));
  const answered = new Set([...x.of('invoice.paid'), ...x.of('invoice.credited')].map((e) => e.s.event.subject));
  for (const e of x.of('collection.failed')) {
    const invoiceId = str(e.data, 'invoiceId') ?? '';
    answered.add(invoiceId);
    const inv = issued.get(invoiceId);
    if (!inv) out.findings.push(finding(invoiceId, x.pending(e), e, { code: 'draw-invoice-unknown', collectionId: e.s.event.subject }));
    else if (str(inv.data, 'paymentMethod') !== 'autogiro') out.findings.push(finding(invoiceId, 'fail', e, { code: 'draw-not-autogiro', collectionId: e.s.event.subject }));
  }
  for (const [invoiceId, e] of issued) {
    if (str(e.data, 'paymentMethod') !== 'autogiro') continue;
    out.checked++;
    if (answered.has(invoiceId)) continue;
    const dueDate = str(e.data, 'dueDate') ?? '';
    const last = plusDays(dueDate, DRAW_DAYS);
    out.findings.push(finding(invoiceId, today > last ? 'fail' : 'waiting', e, { code: today > last ? 'draw-unanswered' : 'draw-waiting', dueDate, last }));
  }
  return out;
}

/** M1: a notice is sent or fails; Petvold's own document comes before it is sent. */
function m1(x: Events, today: string): CheckResult {
  const findings: Finding[] = [];
  const groups = x.groupBy(
    (e) => e.type.startsWith('notice.'),
    (e) => e.s.event.subject,
  );
  let checked = 0;
  for (const [noticeId, evs] of groups) {
    const created = evs.find((e) => e.type === 'notice.created');
    if (!created) continue;
    checked++;
    const done = evs.find((e) => e.type === 'notice.delivered' || e.type === 'notice.failed');
    const dueBy = str(created.data, 'dueBy') ?? '';
    if (!done) {
      // The insurer sends it; until the last day that is no fault.
      findings.push(finding(noticeId, dueBy && today > dueBy ? 'fail' : 'waiting', created, { code: dueBy && today > dueBy ? 'notice-not-sent' : 'notice-open', dueBy }));
      continue;
    }
    if (done.type !== 'notice.delivered' || str(created.data, 'documentMaker') !== 'petvold') continue;
    const made = evs.find((e) => e.type === 'notice.document_made');
    if (!made) findings.push(finding(noticeId, 'fail', done, { code: 'document-missing' }));
    else if (compareEvents(made.s, done.s) > 0) findings.push(finding(noticeId, 'fail', made, { code: 'document-after-delivery' }));
  }
  return { id: 'M1', checked, findings };
}

export function runChecks(input: CheckInput): CheckResult[] {
  const x = new Events(input.events, input.now.getTime(), input.waitMs);
  const today = input.now.toISOString().slice(0, 10);
  const results = [h1(x, input.rejected), h2(x), h3(x), p1(x), ...policies(x), ...claims(x), s4(x), a1(x, today), m1(x, today)];
  return CHECK_IDS.map((id) => results.find((r) => r.id === id)!);
}

/** How a check stands: fails over waits over holds. */
export function statusOf(r: CheckResult): 'ok' | 'waiting' | 'fail' {
  if (r.findings.some((f) => f.status === 'fail')) return 'fail';
  return r.findings.length ? 'waiting' : 'ok';
}
