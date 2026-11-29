/**
 * Calls to Petvold's API, through the contract only (modules/api/openapi.yaml).
 * The subscription uses the integration's token; the pages read with a token
 * that may read policies, claims, parties and money (dev-all in the demo).
 * What the pages read is shown and never stored, so the demo keeps no
 * personal data (docs/teknik/demotjanst.md, step 3 of the flow).
 */
import { randomUUID } from 'node:crypto';
import type { components } from './api/schema.d.ts';

export interface PetvoldApi {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
}

export class PetvoldError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function call<T>(api: PetvoldApi, method: string, path: string, body?: unknown, idempotent = false): Promise<T> {
  const res = await (api.fetch ?? fetch)(`${api.baseUrl.replace(/\/$/, '')}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${api.token}`,
      accept: 'application/json',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(idempotent ? { 'idempotency-key': `demo-${randomUUID()}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  const data = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const p = data as { title?: string; detail?: string } | undefined;
    throw new PetvoldError(res.status, `${method} ${path}: ${res.status} ${p?.detail ?? p?.title ?? ''}`.trim());
  }
  return data as T;
}

/** Every page of a list, up to `max` items. */
export async function all<T>(api: PetvoldApi, path: string, max = 500): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | undefined;
  do {
    const sep = path.includes('?') ? '&' : '?';
    const page = await call<{ items: T[]; nextCursor?: string }>(api, 'GET', `${path}${sep}limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor && out.length < max);
  return out;
}

type S = components['schemas'];
export type Policy = S['PolicyRecord'];
export type Claim = S['Claim'];
export type ClaimSummary = S['ClaimSummary'];
export type Party = S['PartyRecord'];
export type Animal = S['Animal'];
export type PremiumPlan = S['PremiumPlanRecord'];
export type Invoice = S['Invoice'];
export type PayerAccount = S['PayerAccount'];
export type Payout = S['Payout'];
export type Payment = S['Payment'];
export type ReceivedPayment = S['ReceivedPayment'];

const q = (v: string) => encodeURIComponent(v);

/** The reads the pages make, each one call or one list. */
export const read = {
  policy: (api: PetvoldApi, id: string) => call<Policy>(api, 'GET', `/v1/policies/${q(id)}`),
  policiesOf: (api: PetvoldApi, partyId: string) => all<Policy>(api, `/v1/policies?policyholderPartyId=${q(partyId)}`),
  claim: (api: PetvoldApi, id: string) => call<Claim>(api, 'GET', `/v1/claims/${q(id)}`),
  claimsOf: (api: PetvoldApi, policyId: string) => all<ClaimSummary>(api, `/v1/claims?policyId=${q(policyId)}`),
  party: (api: PetvoldApi, id: string) => call<Party>(api, 'GET', `/v1/parties/${q(id)}`),
  animal: (api: PetvoldApi, id: string) => call<Animal>(api, 'GET', `/v1/animals/${q(id)}`),
  premiumPlans: (api: PetvoldApi, policyId: string) => all<PremiumPlan>(api, `/v1/premium-plans?policyId=${q(policyId)}`),
  invoicesOfPolicy: (api: PetvoldApi, policyId: string) => all<Invoice>(api, `/v1/invoices?policyId=${q(policyId)}`),
  invoicesOfAccount: (api: PetvoldApi, accountId: string) => all<Invoice>(api, `/v1/invoices?accountId=${q(accountId)}`),
  accountsOf: (api: PetvoldApi, partyId: string) => all<PayerAccount>(api, `/v1/payer-accounts?partyId=${q(partyId)}`),
  payoutsOfClaim: (api: PetvoldApi, claimId: string) => all<Payout>(api, `/v1/payouts?claimId=${q(claimId)}`),
  invoice: (api: PetvoldApi, id: string) => call<Invoice>(api, 'GET', `/v1/invoices/${q(id)}`),
  openInvoices: async (api: PetvoldApi) => [...(await all<Invoice>(api, '/v1/invoices?status=open', 5000)), ...(await all<Invoice>(api, '/v1/invoices?status=partly-paid', 5000))],
  payments: (api: PetvoldApi) => all<Payment>(api, '/v1/payments', 20_000),
  receivedPayments: (api: PetvoldApi) => all<ReceivedPayment>(api, '/v1/received-payments', 20_000),
  payouts: (api: PetvoldApi) => all<Payout>(api, '/v1/payouts', 20_000),
  invoices: (api: PetvoldApi) => all<Invoice>(api, '/v1/invoices', 20_000),
  /** The plans of many policies, a few calls at a time: the API reads plans per policy or account. */
  plansOf: async (api: PetvoldApi, policyIds: string[], parallel = 8) => {
    const out: PremiumPlan[] = [];
    for (let i = 0; i < policyIds.length; i += parallel) {
      const batch = await Promise.all(policyIds.slice(i, i + parallel).map((id) => all<PremiumPlan>(api, `/v1/premium-plans?policyId=${q(id)}`)));
      out.push(...batch.flat());
    }
    return out;
  },
};

/** A read that may fail: the value, or why not, so a page shows what it has. */
export type Got<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

export async function got<T>(p: Promise<T>): Promise<Got<T>> {
  try {
    return { ok: true, value: await p };
  } catch (err) {
    return { ok: false, status: err instanceof PetvoldError ? err.status : 0, message: err instanceof Error ? err.message : String(err) };
  }
}
