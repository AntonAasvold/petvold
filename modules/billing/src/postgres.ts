/**
 * BillingStore against the schema `billing` (migration 0050). Connect with the
 * service role `billing_service`: it may only insert and read, so accounts and
 * plans never change.
 */
import type pg from 'pg';
import { InvoiceConflictError, MatchConflictError, type Recovery, type AccountLedger, type Allocation, type BillingEvent, type CreditApplication, type CreditProposal, type DunningStep, type Refund, type BillingStore, type CreditNote, type Invoice, type InvoiceFilter, type PayerAccount, type PaymentMatch, type PaymentMethodChange, type PaymentReceipt, type PayoutOffset, type ReceiptReversal, type PlanRecord } from './index.ts';

const UNIQUE_VIOLATION = '23505';

const iso = (t: unknown) => (t instanceof Date ? t.toISOString() : new Date(String(t)).toISOString());

const ACCOUNT = 'account_id, party_id, market, currency, payment_method, created_at';
const PLAN = `plan_id, account_id, policy_id, term_no, market, product_version, source_event_id, source_event_type, source_occurred_at, input, plan, invoice_lead_days, replaces_plan_id, adjustment, created_at`;

const CREDIT = `c.credit_note_id, c.credit_note_no, c.kind, c.reason, c.invoice_id, c.account_id, c.party_id, c.market, c.currency, c.issue_date::text as issue_date, c.total,
  c.source_event_id, c.source_event_type, c.created_at,
  (select json_agg(json_build_object('planId', l.plan_id, 'policyId', l.policy_id, 'seq', l.seq, 'amount', l.amount) order by l.line_no)
   from billing.credit_note_line l where l.credit_note_id = c.credit_note_id) as lines`;

function creditNote(r: Record<string, any>): CreditNote {
  return {
    id: r.credit_note_id,
    number: r.credit_note_no,
    kind: r.kind,
    ...(r.reason ? { reason: r.reason } : {}),
    invoiceId: r.invoice_id,
    accountId: r.account_id,
    partyId: r.party_id,
    market: r.market,
    currency: r.currency,
    issueDate: String(r.issue_date),
    lines: (r.lines ?? []).map((l: Record<string, any>) => ({ ...l, amount: Number(l.amount) })),
    total: Number(r.total),
    source: { eventId: r.source_event_id, eventType: r.source_event_type },
    createdAt: iso(r.created_at),
  };
}
type Queryable = Pick<pg.Pool, 'query'> | Pick<pg.PoolClient, 'query'>;

const APPLICATION = `application_id, account_id, invoice_id, amount, at, by_whom`;

function application(r: Record<string, any>): CreditApplication {
  return { id: r.application_id, accountId: r.account_id, invoiceId: r.invoice_id, amount: Number(r.amount), at: iso(r.at), by: r.by_whom };
}

function allocation(r: Record<string, any>): Allocation {
  return { paymentId: r.payment_id ?? r.paymentId, invoiceId: r.invoice_id ?? r.invoiceId, accountId: r.account_id ?? r.accountId, amount: Number(r.amount) };
}

const date = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d));

const INVOICE = `i.invoice_id, i.invoice_no, i.account_id, i.party_id, i.market, i.currency, i.issue_date::text as issue_date, i.due_date::text as due_date,
  i.reference_type, i.reference, i.total, i.created_by, i.created_at, i.payment_method, i.imported_from,
  (select json_agg(json_build_object('planId', l.plan_id, 'policyId', l.policy_id, 'termNo', l.term_no, 'seq', l.seq, 'periodStart', l.period_start,
     'periodEnd', l.period_end, 'premium', l.premium, 'tax', l.tax, 'fee', l.fee, 'amount', l.amount) order by l.line_no)
   from billing.invoice_line l where l.invoice_id = i.invoice_id) as lines`;

function invoice(r: Record<string, any>): Invoice {
  return {
    id: r.invoice_id,
    number: r.invoice_no,
    accountId: r.account_id,
    partyId: r.party_id,
    market: r.market,
    currency: r.currency,
    issueDate: date(r.issue_date),
    dueDate: date(r.due_date),
    reference: { type: r.reference_type, value: r.reference },
    lines: (r.lines ?? []).map((l: Record<string, any>) => ({ ...l, premium: Number(l.premium), tax: Number(l.tax), fee: Number(l.fee), amount: Number(l.amount) })),
    total: Number(r.total),
    ...(r.payment_method === 'autogiro' ? { paymentMethod: 'autogiro' as const } : {}),
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    ...(r.imported_from ? { imported: { source: r.imported_from } } : {}),
  };
}

function account(r: Record<string, unknown>): PayerAccount {
  return {
    id: String(r.account_id),
    partyId: String(r.party_id),
    market: String(r.market),
    currency: String(r.currency),
    paymentMethod: r.payment_method as PayerAccount['paymentMethod'],
    createdAt: iso(r.created_at),
  };
}

function plan(r: Record<string, unknown>): PlanRecord {
  return {
    id: String(r.plan_id),
    accountId: String(r.account_id),
    policyId: String(r.policy_id),
    termNo: Number(r.term_no),
    market: String(r.market),
    productVersion: String(r.product_version),
    source: { eventId: String(r.source_event_id), eventType: String(r.source_event_type), occurredAt: iso(r.source_occurred_at) },
    input: r.input as PlanRecord['input'],
    plan: r.plan as PlanRecord['plan'],
    ...(r.invoice_lead_days === null || r.invoice_lead_days === undefined ? {} : { invoiceLeadDays: Number(r.invoice_lead_days) }),
    ...(r.replaces_plan_id ? { replaces: String(r.replaces_plan_id) } : {}),
    ...(r.adjustment ? { adjustment: r.adjustment as PlanRecord['adjustment'] } : {}),
    createdAt: iso(r.created_at),
  };
}

const planArgs = (p: PlanRecord, accountId: string) => [
  p.id,
  accountId,
  p.policyId,
  p.termNo,
  p.market,
  p.productVersion,
  p.source.eventId,
  p.source.eventType,
  p.source.occurredAt,
  JSON.stringify(p.input),
  JSON.stringify(p.plan),
  p.invoiceLeadDays ?? null,
  p.replaces ?? null,
  p.adjustment ? JSON.stringify(p.adjustment) : null,
  p.createdAt,
];

export class PostgresBillingStore implements BillingStore {
  constructor(private readonly pool: pg.Pool) {}

  async importAccount(a: PayerAccount, plans: PlanRecord[], invoices: Invoice[]): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      await db.query(`insert into billing.payer_account (${ACCOUNT}) values ($1, $2, $3, $4, $5, $6)`, [a.id, a.partyId, a.market, a.currency, a.paymentMethod, a.createdAt]);
      for (const p of plans) await db.query(`insert into billing.premium_plan (${PLAN}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`, planArgs(p, a.id));
      for (const inv of invoices) {
        await db.query(
          `insert into billing.invoice (invoice_id, invoice_no, account_id, party_id, market, currency, issue_date, due_date, reference_type, reference, total, created_by, created_at, payment_method, imported_from)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'invoice', $14)`,
          [inv.id, inv.number, inv.accountId, inv.partyId, inv.market, inv.currency, inv.issueDate, inv.dueDate, inv.reference.type, inv.reference.value, inv.total, inv.createdBy, inv.createdAt, inv.imported!.source],
        );
      }
      await db.query('commit');
    } catch (e) {
      await db.query('rollback');
      if ((e as { code?: string }).code === UNIQUE_VIOLATION) throw new InvoiceConflictError(`The payer, a plan or an invoice is there already (${(e as { constraint?: string }).constraint})`);
      throw e;
    } finally {
      db.release();
    }
  }

  async addPlan(a: PayerAccount, p: PlanRecord): Promise<boolean> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      // An issue or a renewal gives one plan: a repeated event gives nothing, whatever account it would find.
      if ((await db.query(`select 1 from billing.premium_plan where source_event_id = $1`, [p.source.eventId])).rowCount) {
        await db.query('rollback');
        return false;
      }
      await db.query(
        `insert into billing.payer_account (${ACCOUNT}) values ($1, $2, $3, $4, $5, $6)
         on conflict (party_id, market, currency) do nothing`,
        [a.id, a.partyId, a.market, a.currency, a.paymentMethod, a.createdAt],
      );
      const acc = await db.query(`select account_id from billing.payer_account where party_id = $1 and market = $2 and currency = $3`, [a.partyId, a.market, a.currency]);
      const r = await db.query(
        `insert into billing.premium_plan (${PLAN}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         on conflict do nothing`,
        planArgs(p, acc.rows[0].account_id),
      );
      // A repeated event: nothing is stored, not even a new account.
      await db.query(r.rowCount === 1 ? 'commit' : 'rollback');
      return r.rowCount === 1;
    } catch (e) {
      await db.query('rollback');
      throw e;
    } finally {
      db.release();
    }
  }

  async changePaymentMethod(c: PaymentMethodChange): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      await db.query(
        `insert into billing.payment_method_change (account_id, seq, payment_method, reason, changed_by, changed_at) values ($1, $2, $3, $4, $5, $6)`,
        [c.accountId, c.seq, c.paymentMethod, c.reason, c.changedBy, c.changedAt],
      );
      await db.query(`update billing.payer_account set payment_method = $2 where account_id = $1`, [c.accountId, c.paymentMethod]);
      await db.query('commit');
    } catch (e) {
      await db.query('rollback');
      if ((e as { code?: string }).code === '23505') throw new InvoiceConflictError(`Change ${c.seq} of ${c.accountId} is taken`);
      throw e;
    } finally {
      db.release();
    }
  }

  async paymentMethodChanges(accountId: string): Promise<PaymentMethodChange[]> {
    const { rows } = await this.pool.query(
      `select account_id, seq, payment_method, reason, changed_by, changed_at from billing.payment_method_change where account_id = $1 order by seq`,
      [accountId],
    );
    return rows.map((r) => ({ accountId: r.account_id, seq: r.seq, paymentMethod: r.payment_method, reason: r.reason, changedBy: r.changed_by, changedAt: iso(r.changed_at) }));
  }

  async account(id: string) {
    const r = await this.pool.query(`select ${ACCOUNT} from billing.payer_account where account_id = $1`, [id]);
    return r.rows[0] ? account(r.rows[0]) : null;
  }

  async accountFor(partyId: string, market: string, currency: string) {
    const r = await this.pool.query(`select ${ACCOUNT} from billing.payer_account where party_id = $1 and market = $2 and currency = $3`, [partyId, market, currency]);
    return r.rows[0] ? account(r.rows[0]) : null;
  }

  async accounts(filter: { partyId?: string; market?: string }) {
    const r = await this.pool.query(
      `select ${ACCOUNT} from billing.payer_account
       where ($1::text is null or party_id = $1) and ($2::text is null or market = $2)
       order by created_at, account_id collate "C"`,
      [filter.partyId ?? null, filter.market ?? null],
    );
    return r.rows.map(account);
  }

  async plans(filter: { policyId?: string; accountId?: string; market?: string }) {
    const r = await this.pool.query(
      `select ${PLAN} from billing.premium_plan
       where ($1::text is null or policy_id = $1) and ($2::text is null or account_id = $2) and ($3::text is null or market = $3)
       order by created_at, plan_id collate "C"`,
      [filter.policyId ?? null, filter.accountId ?? null, filter.market ?? null],
    );
    return r.rows.map(plan);
  }

  async addAdjustment(
    input: { market: string; year: number; accounts: PayerAccount[]; plans: PlanRecord[]; credits: Omit<CreditNote, 'number'>[] },
    numbered: (credit: Omit<CreditNote, 'number'>, no: number) => CreditNote,
    events: (credits: CreditNote[]) => BillingEvent[],
  ): Promise<boolean> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const eventId = input.plans[0]?.source.eventId ?? input.credits[0]?.source.eventId;
      const done = await db.query(
        `select 1 from billing.premium_plan where source_event_id = $1 and adjustment is not null union all select 1 from billing.credit_note where source_event_id = $1`,
        [eventId],
      );
      if (done.rowCount) {
        await db.query('rollback');
        return false;
      }
      const accountIds = new Map<string, string>();
      for (const a of input.accounts) {
        await db.query(`insert into billing.payer_account (${ACCOUNT}) values ($1, $2, $3, $4, $5, $6) on conflict (party_id, market, currency) do nothing`, [
          a.id,
          a.partyId,
          a.market,
          a.currency,
          a.paymentMethod,
          a.createdAt,
        ]);
        const r = await db.query(`select account_id from billing.payer_account where party_id = $1 and market = $2 and currency = $3`, [a.partyId, a.market, a.currency]);
        accountIds.set(a.id, r.rows[0].account_id);
      }
      for (const p of input.plans) {
        await db.query(`insert into billing.premium_plan (${PLAN}) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`, planArgs(p, accountIds.get(p.accountId) ?? p.accountId));
      }
      const made: CreditNote[] = [];
      for (const c of input.credits) {
        await db.query(`insert into billing.invoice_number_series (market, year, last_no) values ($1, $2, 0) on conflict do nothing`, [input.market, input.year]);
        const r = await db.query(`update billing.invoice_number_series set last_no = last_no + 1 where market = $1 and year = $2 returning last_no`, [input.market, input.year]);
        const note = numbered(c, Number(r.rows[0].last_no));
        await db.query(
          `insert into billing.credit_note (credit_note_id, credit_note_no, invoice_id, account_id, party_id, market, currency, issue_date, total, source_event_id, source_event_type, created_at, kind, reason)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [note.id, note.number, note.invoiceId, note.accountId, note.partyId, note.market, note.currency, note.issueDate, note.total, note.source.eventId, note.source.eventType, note.createdAt, note.kind, note.reason ?? null],
        );
        for (const [n, l] of note.lines.entries()) {
          await db.query(`insert into billing.credit_note_line (credit_note_id, line_no, plan_id, policy_id, seq, amount) values ($1, $2, $3, $4, $5, $6)`, [note.id, n + 1, l.planId, l.policyId, l.seq, l.amount]);
        }
        made.push(note);
      }
      for (const e of events(made)) {
        await db.query(`insert into billing.outbox (event_id, type, invoice_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6)`, [e.id, e.type, e.invoiceId, e.market, e.occurredAt, JSON.stringify(e.data)]);
      }
      await db.query('commit');
      return true;
    } catch (e) {
      await db.query('rollback');
      if ((e as { code?: string }).code === UNIQUE_VIOLATION && (e as { constraint?: string }).constraint === 'premium_plan_replaces') throw new InvoiceConflictError('A plan is already replaced');
      throw e;
    } finally {
      db.release();
    }
  }

  async creditNotes(filter: { invoiceId?: string; accountId?: string; policyId?: string }) {
    const r = await this.pool.query(
      `select ${CREDIT} from billing.credit_note c
       where ($1::text is null or c.invoice_id = $1) and ($2::text is null or c.account_id = $2)
         and ($3::text is null or exists (select 1 from billing.credit_note_line l where l.credit_note_id = c.credit_note_id and l.policy_id = $3))
       order by c.created_at, c.credit_note_no collate "C"`,
      [filter.invoiceId ?? null, filter.accountId ?? null, filter.policyId ?? null],
    );
    return r.rows.map(creditNote);
  }

  async creditNote(id: string) {
    const r = await this.pool.query(`select ${CREDIT} from billing.credit_note c where c.credit_note_id = $1`, [id]);
    return r.rows[0] ? creditNote(r.rows[0]) : null;
  }

  async invoicedSeqs(planIds: string[]) {
    const out = new Map<string, Set<number>>();
    if (planIds.length === 0) return out;
    const r = await this.pool.query(`select plan_id, seq from billing.invoice_line where plan_id = any($1)`, [planIds]);
    for (const x of r.rows) out.set(x.plan_id, (out.get(x.plan_id) ?? new Set()).add(Number(x.seq)));
    return out;
  }

  async addInvoice(market: string, year: number, numbered: (no: number) => Invoice, events: (i: Invoice) => BillingEvent[]) {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      // The row lock serializes runs in the same market and year, so the series has no gaps or repeats.
      await db.query(`insert into billing.invoice_number_series (market, year, last_no) values ($1, $2, 0) on conflict do nothing`, [market, year]);
      const r = await db.query(`update billing.invoice_number_series set last_no = last_no + 1 where market = $1 and year = $2 returning last_no`, [market, year]);
      const inv = numbered(Number(r.rows[0].last_no));
      await db.query(
        `insert into billing.invoice (invoice_id, invoice_no, account_id, party_id, market, currency, issue_date, due_date, reference_type, reference, total, created_by, created_at, payment_method)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [inv.id, inv.number, inv.accountId, inv.partyId, inv.market, inv.currency, inv.issueDate, inv.dueDate, inv.reference.type, inv.reference.value, inv.total, inv.createdBy, inv.createdAt, inv.paymentMethod ?? 'invoice'],
      );
      for (const [n, l] of inv.lines.entries()) {
        await db.query(
          `insert into billing.invoice_line (invoice_id, line_no, plan_id, policy_id, term_no, seq, period_start, period_end, premium, tax, fee, amount)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [inv.id, n + 1, l.planId, l.policyId, l.termNo, l.seq, l.periodStart, l.periodEnd, l.premium, l.tax, l.fee, l.amount],
        );
      }
      for (const e of events(inv)) {
        await db.query(`insert into billing.outbox (event_id, type, invoice_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6)`, [
          e.id,
          e.type,
          e.invoiceId,
          e.market,
          e.occurredAt,
          JSON.stringify(e.data),
        ]);
      }
      await db.query('commit');
      return inv;
    } catch (e) {
      await db.query('rollback');
      if ((e as { code?: string }).code === UNIQUE_VIOLATION && (e as { constraint?: string }).constraint === 'invoice_line_plan_id_seq_key') {
        throw new InvoiceConflictError('An installment on the invoice is already invoiced');
      }
      throw e;
    } finally {
      db.release();
    }
  }

  async invoice(id: string) {
    const r = await this.pool.query(`select ${INVOICE} from billing.invoice i where i.invoice_id = $1`, [id]);
    return r.rows[0] ? invoice(r.rows[0]) : null;
  }

  async invoices(filter: InvoiceFilter) {
    const r = await this.pool.query(
      `select ${INVOICE} from billing.invoice i
       where ($1::text is null or i.account_id = $1) and ($2::text is null or i.market = $2)
         and ($3::text is null or exists (select 1 from billing.invoice_line l where l.invoice_id = i.invoice_id and l.policy_id = $3))
       order by i.created_at, i.invoice_no collate "C"`,
      [filter.accountId ?? null, filter.market ?? null, filter.policyId ?? null],
    );
    return r.rows.map(invoice);
  }

  async invoiceByReference(market: string, reference: string) {
    const r = await this.pool.query(`select ${INVOICE} from billing.invoice i where i.market = $1 and i.reference = $2`, [market, reference]);
    return r.rows[0] ? invoice(r.rows[0]) : null;
  }

  /** The account's ledger, read with the given connection: inside a transaction, after the account's lock. */
  private async ledgerWith(db: Queryable, accountId: string): Promise<AccountLedger> {
    const [inv, cred, alloc, rec, apps, refunded, offset, rev, pof] = await Promise.all([
      db.query(`select ${INVOICE} from billing.invoice i where i.account_id = $1 order by i.created_at, i.invoice_no collate "C"`, [accountId]),
      db.query(`select ${CREDIT} from billing.credit_note c where c.account_id = $1 order by c.created_at, c.credit_note_no collate "C"`, [accountId]),
      db.query(`select payment_id, invoice_id, account_id, amount from billing.allocation where account_id = $1 order by payment_id collate "C", invoice_id collate "C"`, [accountId]),
      db.query(`select coalesce(sum(r.amount), 0) as received from billing.payment_receipt r join billing.payment_match m using (payment_id) where m.account_id = $1`, [accountId]),
      db.query(`select ${APPLICATION} from billing.credit_application where account_id = $1 order by at, application_id collate "C"`, [accountId]),
      db.query(`select coalesce(sum(amount), 0) as refunded from billing.refund where account_id = $1`, [accountId]),
      db.query(`select coalesce(sum(r.amount), 0) as offset from billing.recovery r join billing.recovery_decision d using (recovery_id) where r.account_id = $1 and d.outcome = 'offset'`, [accountId]),
      db.query(`select payment_id, amount, allocations from billing.payment_reversal where account_id = $1 order by at, payment_id collate "C"`, [accountId]),
      db.query(`select offset_id, amount, invoices from billing.payout_offset where account_id = $1 order by at, offset_id collate "C"`, [accountId]),
    ]);
    // An offset against a payout is money for the account, like a payment: what it paid of each invoice is an allocation.
    const offsets = pof.rows.map((r) => ({ id: String(r.offset_id), amount: Number(r.amount), invoices: r.invoices as { invoiceId: string; amount: number }[] }));
    // A reversal takes back what the payment paid: negative allocations beside the ones that never change.
    const reversed = rev.rows.map((r) => ({ paymentId: String(r.payment_id), amount: Number(r.amount), allocations: r.allocations as { invoiceId: string; amount: number }[] }));
    return {
      invoices: inv.rows.map(invoice),
      creditNotes: cred.rows.map(creditNote),
      allocations: [
        ...alloc.rows.map(allocation),
        ...reversed.flatMap((r) => r.allocations.map((a) => ({ paymentId: r.paymentId, invoiceId: a.invoiceId, accountId, amount: -a.amount }))),
        ...offsets.flatMap((o) => o.invoices.map((a) => ({ paymentId: o.id, invoiceId: a.invoiceId, accountId, amount: a.amount }))),
      ],
      received: Number(rec.rows[0].received) - reversed.reduce((s, r) => s + r.amount, 0) + offsets.reduce((s, o) => s + o.amount, 0),
      creditApplications: apps.rows.map(application),
      refunded: Number(refunded.rows[0].refunded),
      offset: Number(offset.rows[0].offset),
    };
  }

  async addReversal(r: ReceiptReversal, events: BillingEvent[]): Promise<boolean> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const { rowCount } = await db.query(
        `insert into billing.payment_reversal (payment_id, account_id, amount, reason, reversed_on, allocations, at, source_event_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (payment_id) do nothing`,
        [r.paymentId, r.accountId ?? null, r.amount, r.reason, r.reversedOn, JSON.stringify(r.allocations), r.at, r.sourceEventId],
      );
      if (!rowCount) {
        await db.query('rollback');
        return false;
      }
      for (const e of events) {
        await db.query(`insert into billing.outbox (event_id, type, payment_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6)`, [e.id, e.type, e.paymentId, e.market, e.occurredAt, JSON.stringify(e.data)]);
      }
      await db.query('commit');
      return true;
    } catch (err) {
      await db.query('rollback');
      throw err;
    } finally {
      db.release();
    }
  }

  async reversal(paymentId: string): Promise<ReceiptReversal | null> {
    const { rows } = await this.pool.query(
      `select payment_id, account_id, amount, reason, reversed_on::text as reversed_on, allocations, at, source_event_id from billing.payment_reversal where payment_id = $1`,
      [paymentId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      paymentId: r.payment_id,
      ...(r.account_id ? { accountId: r.account_id } : {}),
      amount: Number(r.amount),
      reason: r.reason,
      reversedOn: r.reversed_on,
      allocations: r.allocations,
      at: iso(r.at),
      sourceEventId: r.source_event_id,
    };
  }

  async ledger(accountId: string) {
    return this.ledgerWith(this.pool, accountId);
  }

  async addRecovery(r: Recovery, events: BillingEvent[]): Promise<boolean> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const { rowCount } = await db.query(
        `insert into billing.recovery (recovery_id, claim_id, decision_id, policy_id, party_id, account_id, market, currency, amount, source_event_id, proposed_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) on conflict (source_event_id) do nothing`,
        [r.id, r.claimId, r.decisionId, r.policyId, r.partyId, r.accountId ?? null, r.market, r.currency, r.amount, r.sourceEventId, r.proposedAt],
      );
      if (!rowCount) {
        await db.query('rollback');
        return false;
      }
      for (const e of events) await this.recoveryOutbox(db, e);
      await db.query('commit');
      return true;
    } catch (err) {
      await db.query('rollback');
      throw err;
    } finally {
      db.release();
    }
  }

  async decideRecovery(id: string, d: NonNullable<Recovery['decision']>, events: BillingEvent[], guard?: { accountId: string; check(ledger: AccountLedger): void }): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      if (guard) {
        // The same lock as payments and credit on the account: credit is never used twice.
        await db.query(`select pg_advisory_xact_lock(hashtext('billing.account:' || $1))`, [guard.accountId]);
        guard.check(await this.ledgerWith(db, guard.accountId));
      }
      await db.query(`insert into billing.recovery_decision (recovery_id, outcome, decided_by, decided_at, note) values ($1, $2, $3, $4, $5)`, [id, d.outcome, d.decidedBy, d.decidedAt, d.note ?? null]);
      for (const e of events) await this.recoveryOutbox(db, e);
      await db.query('commit');
    } catch (err) {
      await db.query('rollback');
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) throw new InvoiceConflictError(`Recovery ${id} is decided already`);
      throw err;
    } finally {
      db.release();
    }
  }

  async addPayoutOffset(orderId: string, accountId: string, plan: (ledger: AccountLedger) => { offset: PayoutOffset; events: BillingEvent[] } | null): Promise<PayoutOffset | null> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      // The same lock as payments: an open amount is never paid twice.
      await db.query(`select pg_advisory_xact_lock(hashtext('billing.account:' || $1))`, [accountId]);
      const made = await this.offsetRows(db, `order_id = $1`, [orderId]);
      if (made[0]) {
        await db.query('rollback');
        return made[0];
      }
      const done = plan(await this.ledgerWith(db, accountId));
      if (!done) {
        await db.query('rollback');
        return null;
      }
      const o = done.offset;
      await db.query(
        `insert into billing.payout_offset (offset_id, order_id, claim_id, decision_id, policy_id, party_id, account_id, market, currency, payout_amount, amount, invoices, on_date, at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [o.id, o.orderId, o.claimId, o.decisionId, o.policyId, o.partyId, o.accountId, o.market, o.currency, o.payoutAmount, o.amount, JSON.stringify(o.invoices), o.onDate, o.at],
      );
      for (const e of done.events) {
        await db.query(`insert into billing.outbox (event_id, type, invoice_id, offset_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6, $7)`, [
          e.id,
          e.type,
          e.invoiceId ?? null,
          e.offsetId ?? null,
          e.market,
          e.occurredAt,
          JSON.stringify(e.data),
        ]);
      }
      await db.query('commit');
      return o;
    } catch (err) {
      await db.query('rollback');
      throw err;
    } finally {
      db.release();
    }
  }

  async payoutOffset(orderId: string): Promise<PayoutOffset | null> {
    return (await this.offsetRows(this.pool, `order_id = $1`, [orderId]))[0] ?? null;
  }

  async payoutOffsets(filter: { claimId?: string; accountId?: string; market?: string }): Promise<PayoutOffset[]> {
    const where: string[] = [];
    const args: unknown[] = [];
    if (filter.claimId) where.push(`claim_id = $${args.push(filter.claimId)}`);
    if (filter.accountId) where.push(`account_id = $${args.push(filter.accountId)}`);
    if (filter.market) where.push(`market = $${args.push(filter.market)}`);
    return this.offsetRows(this.pool, where.length ? where.join(' and ') : 'true', args);
  }

  private async offsetRows(db: Queryable, where: string, args: unknown[]): Promise<PayoutOffset[]> {
    const { rows } = await db.query(
      `select offset_id, order_id, claim_id, decision_id, policy_id, party_id, account_id, market, currency, payout_amount, amount, invoices, to_char(on_date, 'YYYY-MM-DD') as on_date, at
       from billing.payout_offset where ${where} order by at, offset_id collate "C"`,
      args,
    );
    return rows.map((r) => ({
      id: r.offset_id,
      orderId: r.order_id,
      claimId: r.claim_id,
      decisionId: r.decision_id,
      policyId: r.policy_id,
      partyId: r.party_id,
      accountId: r.account_id,
      market: r.market,
      currency: r.currency,
      payoutAmount: Number(r.payout_amount),
      amount: Number(r.amount),
      invoices: r.invoices,
      onDate: r.on_date,
      at: iso(r.at),
    }));
  }

  private async recoveryOutbox(db: Queryable, e: BillingEvent): Promise<void> {
    await db.query(`insert into billing.outbox (event_id, type, recovery_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6)`, [e.id, e.type, e.recoveryId, e.market, e.occurredAt, JSON.stringify(e.data)]);
  }

  async recovery(id: string): Promise<Recovery | null> {
    return (await this.recoveryRows(`r.recovery_id = $1`, [id]))[0] ?? null;
  }

  async recoveries(f: { status?: Recovery['status']; market?: string; claimId?: string; accountId?: string }): Promise<Recovery[]> {
    const outcome = f.status === undefined ? undefined : f.status === 'proposed' ? null : ({ recovered: 'recover', offset: 'offset', 'written-off': 'write-off' } as const)[f.status];
    return this.recoveryRows(
      `($1::text is null or r.market = $1) and ($2::text is null or r.claim_id = $2) and ($3::text is null or r.account_id = $3)
       and ($4::boolean is false or ($5::text is null and d.outcome is null) or d.outcome = $5)`,
      [f.market ?? null, f.claimId ?? null, f.accountId ?? null, f.status !== undefined, outcome ?? null],
    );
  }

  private async recoveryRows(where: string, params: unknown[]): Promise<Recovery[]> {
    const { rows } = await this.pool.query(
      `select r.recovery_id, r.claim_id, r.decision_id, r.policy_id, r.party_id, r.account_id, r.market, r.currency, r.amount, r.source_event_id, r.proposed_at,
              d.outcome, d.decided_by, d.decided_at, d.note
       from billing.recovery r left join billing.recovery_decision d using (recovery_id)
       where ${where} order by r.proposed_at, r.recovery_id collate "C"`,
      params,
    );
    const status = { recover: 'recovered', offset: 'offset', 'write-off': 'written-off' } as const;
    return rows.map((x) => ({
      id: x.recovery_id,
      claimId: x.claim_id,
      decisionId: x.decision_id,
      policyId: x.policy_id,
      partyId: x.party_id,
      ...(x.account_id ? { accountId: x.account_id } : {}),
      market: x.market,
      currency: x.currency,
      amount: Number(x.amount),
      sourceEventId: x.source_event_id,
      proposedAt: iso(x.proposed_at),
      status: x.outcome ? status[x.outcome as keyof typeof status] : 'proposed',
      ...(x.outcome ? { decision: { outcome: x.outcome, decidedBy: x.decided_by, decidedAt: iso(x.decided_at), ...(x.note ? { note: x.note } : {}) } } : {}),
    }));
  }

  async addReceipt(receipt: PaymentReceipt, settle: null | { match: PaymentMatch; plan: (ledger: AccountLedger) => { allocations: Allocation[]; events: BillingEvent[] } }) {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const ins = await db.query(
        `insert into billing.payment_receipt (payment_id, market, currency, amount, reference, booked_on, received_at, source_event_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict do nothing`,
        [receipt.paymentId, receipt.market, receipt.currency, receipt.amount, receipt.reference, receipt.bookedOn, receipt.receivedAt, receipt.sourceEventId],
      );
      if (ins.rowCount === 0) {
        await db.query('rollback');
        return false;
      }
      if (settle) await this.settleWith(db, settle.match, settle.plan);
      await db.query('commit');
      return true;
    } catch (e) {
      await db.query('rollback');
      throw e;
    } finally {
      db.release();
    }
  }

  async addMatch(match: PaymentMatch, plan: (ledger: AccountLedger) => { allocations: Allocation[]; events: BillingEvent[] }) {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      await this.settleWith(db, match, plan);
      await db.query('commit');
    } catch (e) {
      await db.query('rollback');
      if ((e as { code?: string }).code === UNIQUE_VIOLATION && (e as { constraint?: string }).constraint === 'payment_match_pkey') {
        throw new MatchConflictError(`Payment ${match.paymentId} is matched already`);
      }
      throw e;
    } finally {
      db.release();
    }
  }

  /** Locks the account against other payments, stores the match, and the allocations and events the plan gives. */
  private async settleWith(db: Queryable, match: PaymentMatch, plan: (ledger: AccountLedger) => { allocations: Allocation[]; events: BillingEvent[] }) {
    // A lock per account for this transaction: two payments never allocate the same open amount.
    await db.query(`select pg_advisory_xact_lock(hashtext('billing.account:' || $1))`, [match.accountId]);
    await db.query(
      `insert into billing.payment_match (payment_id, account_id, invoice_id, how, matched_by, matched_at, note) values ($1, $2, $3, $4, $5, $6, $7)`,
      [match.paymentId, match.accountId, match.invoiceId ?? null, match.how, match.matchedBy, match.matchedAt, match.note ?? null],
    );
    const done = plan(await this.ledgerWith(db, match.accountId));
    for (const a of done.allocations) {
      await db.query(`insert into billing.allocation (payment_id, invoice_id, account_id, amount) values ($1, $2, $3, $4)`, [a.paymentId, a.invoiceId, a.accountId, a.amount]);
    }
    for (const e of done.events) {
      await db.query(`insert into billing.outbox (event_id, type, invoice_id, payment_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6, $7)`, [
        e.id,
        e.type,
        e.invoiceId ?? null,
        e.paymentId ?? null,
        e.market,
        e.occurredAt,
        JSON.stringify(e.data),
      ]);
    }
  }

  async receipt(paymentId: string) {
    return (await this.receiptRows(`r.payment_id = $1`, [paymentId]))[0] ?? null;
  }

  async receipts(filter: { accountId?: string; market?: string; unmatched?: boolean }) {
    return this.receiptRows(
      `($1::text is null or m.account_id = $1) and ($2::text is null or r.market = $2)
       and ($3::boolean is null or ($3 and m.payment_id is null) or (not $3 and m.payment_id is not null))`,
      [filter.accountId ?? null, filter.market ?? null, filter.unmatched ?? null],
    );
  }

  private async receiptRows(where: string, params: unknown[]) {
    const r = await this.pool.query(
      `select r.payment_id, r.market, r.currency, r.amount, r.reference, r.booked_on::text as booked_on, r.received_at, r.source_event_id,
              m.account_id, m.invoice_id, m.how, m.matched_by, m.matched_at, m.note,
              (select json_agg(json_build_object('paymentId', a.payment_id, 'invoiceId', a.invoice_id, 'accountId', a.account_id, 'amount', a.amount) order by a.invoice_id collate "C")
               from billing.allocation a where a.payment_id = r.payment_id) as allocations
       from billing.payment_receipt r left join billing.payment_match m using (payment_id)
       where ${where}
       order by r.received_at, r.payment_id collate "C"`,
      params,
    );
    return r.rows.map((x) => ({
      receipt: {
        paymentId: x.payment_id,
        market: x.market,
        currency: x.currency,
        amount: Number(x.amount),
        reference: x.reference ?? null,
        bookedOn: String(x.booked_on),
        receivedAt: iso(x.received_at),
        sourceEventId: x.source_event_id,
      } satisfies PaymentReceipt,
      match: x.account_id
        ? ({
            paymentId: x.payment_id,
            accountId: x.account_id,
            ...(x.invoice_id ? { invoiceId: x.invoice_id } : {}),
            how: x.how,
            matchedBy: x.matched_by,
            matchedAt: iso(x.matched_at),
            ...(x.note ? { note: x.note } : {}),
          } satisfies PaymentMatch)
        : null,
      allocations: (x.allocations ?? []).map(allocation),
    }));
  }

  async allocations(filter: { accountId?: string }) {
    const r = await this.pool.query(
      `select payment_id, invoice_id, account_id, amount from billing.allocation where ($1::text is null or account_id = $1) order by payment_id collate "C", invoice_id collate "C"`,
      [filter.accountId ?? null],
    );
    return r.rows.map(allocation);
  }

  async settleCredit(accountId: string, plan: (ledger: AccountLedger) => { applications: CreditApplication[]; refunds: Refund[]; events: BillingEvent[] }): Promise<void> {
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      // The same lock as payments on the account: credit is never used twice.
      await db.query(`select pg_advisory_xact_lock(hashtext('billing.account:' || $1))`, [accountId]);
      const done = plan(await this.ledgerWith(db, accountId));
      for (const a of done.applications) {
        await db.query(`insert into billing.credit_application (application_id, account_id, invoice_id, amount, at, by_whom) values ($1, $2, $3, $4, $5, $6)`, [a.id, a.accountId, a.invoiceId, a.amount, a.at, a.by]);
      }
      for (const r of done.refunds) {
        await db.query(
          `insert into billing.refund (refund_id, account_id, party_id, market, currency, amount, reason, note, at, by_whom) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [r.id, r.accountId, r.partyId, r.market, r.currency, r.amount, r.reason, r.note ?? null, r.at, r.by],
        );
      }
      for (const e of done.events) {
        await db.query(`insert into billing.outbox (event_id, type, invoice_id, refund_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6, $7)`, [
          e.id,
          e.type,
          e.invoiceId ?? null,
          e.refundId ?? null,
          e.market,
          e.occurredAt,
          JSON.stringify(e.data),
        ]);
      }
      await db.query('commit');
    } catch (err) {
      await db.query('rollback');
      throw err;
    } finally {
      db.release();
    }
  }

  async creditApplications(filter: { accountId?: string }): Promise<CreditApplication[]> {
    const r = await this.pool.query(`select ${APPLICATION} from billing.credit_application where ($1::text is null or account_id = $1) order by at, application_id collate "C"`, [filter.accountId ?? null]);
    return r.rows.map(application);
  }

  async refunds(filter: { accountId?: string; market?: string }): Promise<Refund[]> {
    const r = await this.pool.query(
      `select refund_id, account_id, party_id, market, currency, amount, reason, note, at, by_whom from billing.refund
       where ($1::text is null or account_id = $1) and ($2::text is null or market = $2) order by at, refund_id collate "C"`,
      [filter.accountId ?? null, filter.market ?? null],
    );
    return r.rows.map((x) => ({
      id: x.refund_id,
      accountId: x.account_id,
      partyId: x.party_id,
      market: x.market,
      currency: x.currency,
      amount: Number(x.amount),
      reason: x.reason,
      ...(x.note ? { note: x.note } : {}),
      at: iso(x.at),
      by: x.by_whom,
    }));
  }

  async addCreditProposal(p: CreditProposal): Promise<void> {
    await this.pool.query(
      `insert into billing.credit_proposal (proposal_id, invoice_id, account_id, market, currency, kind, amount, reason, proposed_by, proposed_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [p.id, p.invoiceId, p.accountId, p.market, p.currency, p.kind, p.amount, p.reason, p.proposedBy, p.proposedAt],
    );
  }

  async decideCreditProposal(id: string, d: Pick<CreditProposal, 'status' | 'decidedBy' | 'decidedAt' | 'creditNoteId' | 'returnReason'>): Promise<void> {
    try {
      await this.pool.query(
        `insert into billing.credit_proposal_decision (proposal_id, outcome, decided_by, decided_at, credit_note_id, return_reason) values ($1, $2, $3, $4, $5, $6)`,
        [id, d.status, d.decidedBy, d.decidedAt, d.creditNoteId ?? null, d.returnReason ?? null],
      );
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) throw new InvoiceConflictError(`Proposal ${id} is decided already`);
      throw err;
    }
  }

  async creditProposal(id: string): Promise<CreditProposal | null> {
    return (await this.proposalRows(`p.proposal_id = $1`, [id]))[0] ?? null;
  }

  async creditProposals(filter: { status?: CreditProposal['status']; invoiceId?: string; market?: string }): Promise<CreditProposal[]> {
    const rows = await this.proposalRows(`($1::text is null or p.invoice_id = $1) and ($2::text is null or p.market = $2)`, [filter.invoiceId ?? null, filter.market ?? null]);
    return filter.status ? rows.filter((p) => p.status === filter.status) : rows;
  }

  private async proposalRows(where: string, params: unknown[]): Promise<CreditProposal[]> {
    const r = await this.pool.query(
      `select p.proposal_id, p.invoice_id, p.account_id, p.market, p.currency, p.kind, p.amount, p.reason, p.proposed_by, p.proposed_at,
              d.outcome, d.decided_by, d.decided_at, d.credit_note_id, d.return_reason
       from billing.credit_proposal p left join billing.credit_proposal_decision d using (proposal_id)
       where ${where} order by p.proposed_at, p.proposal_id collate "C"`,
      params,
    );
    return r.rows.map((x) => ({
      id: x.proposal_id,
      invoiceId: x.invoice_id,
      accountId: x.account_id,
      market: x.market,
      currency: x.currency,
      kind: x.kind,
      amount: Number(x.amount),
      reason: x.reason,
      proposedBy: x.proposed_by,
      proposedAt: iso(x.proposed_at),
      status: x.outcome ?? 'proposed',
      ...(x.decided_by ? { decidedBy: x.decided_by, decidedAt: iso(x.decided_at) } : {}),
      ...(x.credit_note_id ? { creditNoteId: x.credit_note_id } : {}),
      ...(x.return_reason ? { returnReason: x.return_reason } : {}),
    }));
  }

  async dunning(invoiceIds: string[]): Promise<Map<string, DunningStep[]>> {
    const out = new Map<string, DunningStep[]>(invoiceIds.map((id) => [id, []]));
    if (!invoiceIds.length) return out;
    const r = await this.pool.query(
      `select invoice_id, step, on_date::text as on_date, at, by_whom, details from billing.invoice_dunning where invoice_id = any($1) order by invoice_id, seq`,
      [invoiceIds],
    );
    for (const x of r.rows) out.get(x.invoice_id)!.push({ step: x.step, on: x.on_date, at: iso(x.at), by: x.by_whom, ...x.details } as DunningStep);
    return out;
  }

  async addDunningStep(invoiceId: string, seq: number, step: DunningStep, events: BillingEvent[]): Promise<void> {
    const { step: kind, on, at, by, ...details } = step;
    const db = await this.pool.connect();
    try {
      await db.query('begin');
      const prev = await db.query(`select count(*)::int as n from billing.invoice_dunning where invoice_id = $1`, [invoiceId]);
      if (prev.rows[0].n !== seq - 1) throw new InvoiceConflictError(`Dunning step ${seq} of invoice ${invoiceId} is taken`);
      await db.query(`insert into billing.invoice_dunning (invoice_id, seq, step, on_date, at, by_whom, details) values ($1, $2, $3, $4, $5, $6, $7)`, [
        invoiceId,
        seq,
        kind,
        on,
        at,
        by,
        JSON.stringify(details),
      ]);
      for (const e of events) {
        await db.query(`insert into billing.outbox (event_id, type, invoice_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6)`, [
          e.id,
          e.type,
          e.invoiceId,
          e.market,
          e.occurredAt,
          JSON.stringify(e.data),
        ]);
      }
      await db.query('commit');
    } catch (err) {
      await db.query('rollback');
      if ((err as { code?: string }).code === UNIQUE_VIOLATION && (err as { constraint?: string }).constraint === 'invoice_dunning_pkey') {
        throw new InvoiceConflictError(`Dunning step ${seq} of invoice ${invoiceId} is taken`);
      }
      throw err;
    } finally {
      db.release();
    }
  }

  async pendingEvents(limit: number): Promise<BillingEvent[]> {
    const { rows } = await this.pool.query(
      `select seq, event_id, type, invoice_id, refund_id, payment_id, recovery_id, offset_id, market, occurred_at, data from billing.outbox where published_at is null order by seq limit $1`,
      [limit],
    );
    return rows.map((r) => ({
      id: r.event_id,
      type: r.type,
      ...(r.invoice_id ? { invoiceId: r.invoice_id } : {}),
      ...(r.refund_id ? { refundId: r.refund_id } : {}),
      ...(r.payment_id ? { paymentId: r.payment_id } : {}),
      ...(r.recovery_id ? { recoveryId: r.recovery_id } : {}),
      ...(r.offset_id ? { offsetId: r.offset_id } : {}),
      market: r.market,
      occurredAt: iso(r.occurred_at),
      data: r.data,
      sequence: Number(r.seq),
    }));
  }

  async markPublished(ids: string[], at: string): Promise<void> {
    await this.pool.query(`update billing.outbox set published_at = $2 where event_id = any($1) and published_at is null`, [ids, at]);
  }
}
