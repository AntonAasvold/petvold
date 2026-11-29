/**
 * A policy, a claim and a customer as the events tell them: which events
 * belong to each, and what they add up to. Pure, so the pages are the same
 * whether Petvold answers or not; what Petvold's API adds is shown beside.
 */
import { compareEvents, type Finding } from './checks.ts';
import { shortType } from './cloud-event.ts';
import type { CheckResult } from './checks.ts';
import type { StoredEvent } from './store.ts';

type Data = Record<string, unknown>;
const data = (e: StoredEvent) => (e.event.data ?? {}) as Data;
const str = (d: Data, k: string) => (typeof d[k] === 'string' ? (d[k] as string) : undefined);
const int = (d: Data, k: string) => (Number.isInteger(d[k]) ? (d[k] as number) : undefined);

const ordered = (events: StoredEvent[]) => [...events].sort(compareEvents);

/** The policy's own events, every event of its claims, and the invoices and notices that name it, in order. */
export function policyEvents(events: StoredEvent[], policyId: string): StoredEvent[] {
  const claims = new Set(events.filter((e) => shortType(e.event.type) === 'claim.registered' && data(e).policyId === policyId).map((e) => e.event.subject));
  return ordered(
    events.filter((e) => {
      const d = data(e);
      if (e.event.subject === policyId || d.policyId === policyId || (Array.isArray(d.policyIds) && d.policyIds.includes(policyId))) return true;
      const claimId = str(d, 'claimId') ?? e.event.subject;
      return claims.has(claimId);
    }),
  );
}

/** The claim's events, and the payouts for it, in order. */
export function claimEvents(events: StoredEvent[], claimId: string): StoredEvent[] {
  return ordered(events.filter((e) => e.event.subject === claimId || data(e).claimId === claimId));
}

const PARTY_KEYS = ['partyId', 'policyholderPartyId', 'recipientPartyId', 'fromPartyId', 'toPartyId'];

/** The policies a party has held, by the events: issued to it or transferred to it. */
export function policiesOfParty(events: StoredEvent[], partyId: string): string[] {
  const ids = new Set<string>();
  for (const e of ordered(events)) {
    const t = shortType(e.event.type);
    const d = data(e);
    if ((t === 'policy.issued' && d.policyholderPartyId === partyId) || (t === 'policy.transferred' && d.toPartyId === partyId)) ids.add(e.event.subject);
  }
  return [...ids];
}

/** The events that name the party, and every event of its policies. */
export function partyEvents(events: StoredEvent[], partyId: string): StoredEvent[] {
  const policies = new Set(policiesOfParty(events, partyId));
  return ordered(
    events.filter((e) => {
      const d = data(e);
      if (e.event.subject === partyId || PARTY_KEYS.some((k) => d[k] === partyId)) return true;
      const p = str(d, 'policyId') ?? (e.event.subject.startsWith('pol_') ? e.event.subject : undefined);
      return (p !== undefined && policies.has(p)) || (Array.isArray(d.policyIds) && d.policyIds.some((x) => policies.has(x as string)));
    }),
  );
}

export interface TermLine {
  termNo: number;
  start: string;
  end: string;
  premium?: { amount: number; currency: string };
  /** The sum of policy.changed's premiumAdjustment in the term. */
  adjusted: number;
  changes: number;
  productVersion?: string;
}

export interface PolicyStory {
  policyholder?: string;
  animalId?: string;
  productVersion?: string;
  terms: TermLine[];
  /** The cancellation in force, unless a reinstatement reversed it. */
  cancelled?: { effectiveDate: string; reason: string; refund?: { amount: number; currency: string } };
  claims: string[];
}

const moneyOf = (d: Data, k: string) => {
  const m = d[k] as Data | undefined;
  return m && Number.isInteger(m.amount) && typeof m.currency === 'string' ? { amount: m.amount as number, currency: m.currency } : undefined;
};

/** The policy as its events tell it: holder, terms with premium and changes, cancellation, claims. */
export function policyStory(events: StoredEvent[], policyId: string): PolicyStory {
  const story: PolicyStory = { terms: [], claims: [] };
  const cancels = new Map<string, NonNullable<PolicyStory['cancelled']>>();
  for (const e of policyEvents(events, policyId)) {
    const d = data(e);
    switch (shortType(e.event.type)) {
      case 'policy.issued':
        story.policyholder = str(d, 'policyholderPartyId');
        story.animalId = str(d, 'animalId');
        story.productVersion = str(d, 'productVersion');
        story.terms.push({ termNo: 1, start: str(d, 'startDate') ?? '', end: str(d, 'endDate') ?? '', premium: moneyOf(d, 'premium'), adjusted: 0, changes: 0, productVersion: str(d, 'productVersion') });
        break;
      case 'policy.renewed':
        story.terms.push({ termNo: int(d, 'termNo') ?? story.terms.length + 1, start: str(d, 'startDate') ?? '', end: str(d, 'endDate') ?? '', premium: moneyOf(d, 'premium'), adjusted: 0, changes: 0, productVersion: str(d, 'productVersion') });
        break;
      case 'policy.changed': {
        const term = story.terms.find((t) => t.termNo === int(d, 'termNo'));
        if (term) {
          term.changes++;
          term.adjusted += int(d, 'premiumAdjustment') ?? 0;
        }
        break;
      }
      case 'policy.transferred':
        story.policyholder = str(d, 'toPartyId');
        break;
      case 'policy.cancelled': {
        const c = { effectiveDate: str(d, 'effectiveDate') ?? '', reason: str(d, 'reason') ?? '', refund: moneyOf(d, 'refund') };
        cancels.set(str(d, 'transactionId') ?? e.id, c);
        story.cancelled = c;
        break;
      }
      case 'policy.reinstated':
        if (story.cancelled && cancels.get(str(d, 'reverses') ?? '') === story.cancelled) delete story.cancelled;
        break;
      case 'claim.registered':
        story.claims.push(e.event.subject);
        break;
    }
  }
  story.terms.sort((a, b) => a.termNo - b.termNo);
  return story;
}

/** What the checks found on any of the objects. */
export function findingsOn(results: CheckResult[], objects: string[]): { check: CheckResult['id']; f: Finding }[] {
  const set = new Set(objects);
  return results.flatMap((r) => r.findings.filter((f) => set.has(f.object)).map((f) => ({ check: r.id, f })));
}

/** The notices made for the party, with how each ended, by the events. */
export function noticesOfParty(events: StoredEvent[], partyId: string): { id: string; type: string; dueBy: string; createdAt: string; outcome: 'sent' | 'failed' | 'open'; late: boolean }[] {
  const out = new Map<string, { id: string; type: string; dueBy: string; createdAt: string; outcome: 'sent' | 'failed' | 'open'; late: boolean }>();
  for (const e of ordered(events)) {
    const t = shortType(e.event.type);
    const d = data(e);
    if (t === 'notice.created' && d.recipientPartyId === partyId) {
      out.set(e.event.subject, { id: e.event.subject, type: str(d, 'noticeType') ?? '', dueBy: str(d, 'dueBy') ?? '', createdAt: e.event.time, outcome: 'open', late: false });
    }
    const n = out.get(e.event.subject);
    if (!n) continue;
    if (t === 'notice.delivered') Object.assign(n, { outcome: 'sent', late: d.late === true });
    if (t === 'notice.failed' && n.outcome !== 'sent') n.outcome = 'failed';
  }
  return [...out.values()];
}

/** A step's amount: a payout, or an amount with its currency. */
export function stepAmount(e: StoredEvent): { amount: number; currency: string } | undefined {
  const d = data(e);
  const currency = str(d, 'currency');
  for (const k of ['payout', 'amount']) {
    const v = int(d, k);
    if (v !== undefined && currency) return { amount: v, currency };
  }
  return undefined;
}
