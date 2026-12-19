/**
 * PaymentsStore against the schema `payments` (migration 0054). Connect with
 * the service role `payments_service`: it may only insert and read, so a
 * payment never changes.
 */
import type pg from 'pg';
import type { Timestamp } from '@petvold/common';
import { PayoutConflictError, type AutogiroFile, type AutogiroReportRecord, type Collection, type PaymentReversal, type Mandate, type ClinicAgreement, type PaymentFile, type PayoutFile, type Payee, type PayeeAccount, type PayoutFilter, type Payment, type PaymentEvent, type PaymentFilter, type PaymentsStore, type Payout, type PayoutStatus, type PayoutStep, type PayoutView } from './index.ts';

const UNIQUE_VIOLATION = '23505';

const iso = (t: unknown) => (t instanceof Date ? t.toISOString() : new Date(String(t)).toISOString());

const PAYMENT = `payment_id, direction, status, provider, provider_ref, market, currency, amount, reference, booked_on::text as booked_on, received_at`;

function payment(r: Record<string, any>): Payment {
  return {
    id: r.payment_id,
    direction: r.direction,
    status: r.status,
    provider: r.provider,
    providerRef: r.provider_ref,
    market: r.market,
    currency: r.currency,
    amount: Number(r.amount),
    reference: r.reference ?? null,
    bookedOn: String(r.booked_on),
    receivedAt: iso(r.received_at),
  };
}

export class PostgresPaymentsStore implements PaymentsStore {
  constructor(private readonly pool: pg.Pool) {}

  async addPayment(p: Payment, e: PaymentEvent): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await client.query(
        `insert into payments.payment (payment_id, direction, status, provider, provider_ref, market, currency, amount, reference, booked_on, received_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [p.id, p.direction, p.status, p.provider, p.providerRef, p.market, p.currency, p.amount, p.reference, p.bookedOn, p.receivedAt],
      );
      await insertEvents(client, [e]);
      await client.query('commit');
      return true;
    } catch (err) {
      await client.query('rollback');
      if ((err as { code?: string }).code === UNIQUE_VIOLATION && (err as { constraint?: string }).constraint === 'payment_provider_provider_ref_key') return false;
      throw err;
    } finally {
      client.release();
    }
  }

  async payment(id: string): Promise<Payment | null> {
    const { rows } = await this.pool.query(`select ${PAYMENT} from payments.payment where payment_id = $1`, [id]);
    return rows[0] ? payment(rows[0]) : null;
  }

  async byProviderRef(provider: string, providerRef: string): Promise<Payment | null> {
    const { rows } = await this.pool.query(`select ${PAYMENT} from payments.payment where provider = $1 and provider_ref = $2`, [provider, providerRef]);
    return rows[0] ? payment(rows[0]) : null;
  }

  async payments(filter: PaymentFilter): Promise<Payment[]> {
    const { rows } = await this.pool.query(
      `select ${PAYMENT} from payments.payment
       where ($1::text is null or market = $1) and ($2::text is null or reference = $2)
       order by received_at, payment_id collate "C"`,
      [filter.market ?? null, filter.reference ?? null],
    );
    return rows.map(payment);
  }

  async addPaymentFile(f: PaymentFile): Promise<void> {
    await this.pool.query(
      `insert into payments.payment_file (payment_file_id, provider, sha256, size_bytes, imported_by, imported_at, received, duplicates, payment_ids) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [f.id, f.provider, f.sha256, f.size, f.importedBy, f.importedAt, f.received, f.duplicates, f.paymentIds],
    );
  }

  async paymentFiles(filter: { provider?: string }): Promise<PaymentFile[]> {
    const { rows } = await this.pool.query(
      `select payment_file_id, provider, sha256, size_bytes, imported_by, imported_at, received, duplicates, payment_ids from payments.payment_file
       where ($1::text is null or provider = $1) order by imported_at desc, payment_file_id desc`,
      [filter.provider ?? null],
    );
    return rows.map((r) => ({
      id: r.payment_file_id,
      provider: r.provider,
      sha256: r.sha256,
      size: Number(r.size_bytes),
      importedBy: r.imported_by,
      importedAt: iso(r.imported_at),
      received: r.received,
      duplicates: r.duplicates,
      paymentIds: r.payment_ids,
    }));
  }

  async addPayoutFile(f: PayoutFile): Promise<void> {
    await this.pool.query(
      `insert into payments.payout_file (payout_file_id, provider, market, currency, execution_date, payout_ids, total, sha256, created_by, created_at, content)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [f.id, f.provider, f.market, f.currency, f.executionDate, f.payoutIds, f.total, f.sha256, f.createdBy, f.createdAt, f.content],
    );
  }

  async payoutFiles(filter: { provider?: string; market?: string }): Promise<PayoutFile[]> {
    const { rows } = await this.pool.query(
      `select ${PAYOUT_FILE} from payments.payout_file where ($1::text is null or provider = $1) and ($2::text is null or market = $2) order by created_at desc, payout_file_id desc`,
      [filter.provider ?? null, filter.market ?? null],
    );
    return rows.map(payoutFile);
  }

  async payoutFile(id: string): Promise<PayoutFile | null> {
    const { rows } = await this.pool.query(`select ${PAYOUT_FILE} from payments.payout_file where payout_file_id = $1`, [id]);
    return rows[0] ? payoutFile(rows[0]) : null;
  }

  async erasePayoutFiles(partyId: string): Promise<number> {
    const { rowCount } = await this.pool.query(
      `update payments.payout_file f set content = null
       where f.content is not null and exists (select 1 from payments.payout p where p.party_id = $1 and p.payout_id = any (f.payout_ids))`,
      [partyId],
    );
    return rowCount ?? 0;
  }

  async pendingEvents(limit: number): Promise<PaymentEvent[]> {
    const { rows } = await this.pool.query(
      `select seq, event_id, type, payment_id, payout_id, mandate_id, collection_id, market, occurred_at, data from payments.outbox where published_at is null order by seq limit $1`,
      [limit],
    );
    return rows.map((r) => ({
      id: r.event_id,
      type: r.type,
      ...(r.payment_id ? { paymentId: r.payment_id } : {}),
      ...(r.payout_id ? { payoutId: r.payout_id } : {}),
      ...(r.mandate_id ? { mandateId: r.mandate_id } : {}),
      ...(r.collection_id ? { collectionId: r.collection_id } : {}),
      market: r.market,
      occurredAt: iso(r.occurred_at),
      data: r.data,
      sequence: Number(r.seq),
    }));
  }

  async markPublished(ids: string[], at: string): Promise<void> {
    await this.pool.query(`update payments.outbox set published_at = $2 where event_id = any($1) and published_at is null`, [ids, at]);
  }

  async addPayeeAccount(a: PayeeAccount): Promise<void> {
    await this.pool.query(
      `insert into payments.payee_account (payee_account_id, party_id, clinic_id, market, method, details, created_at, created_by) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [a.id, a.partyId ?? null, a.clinicId ?? null, a.market, a.method, a.details, a.createdAt, a.createdBy],
    );
  }

  async payeeAccounts(payee: Payee): Promise<PayeeAccount[]> {
    const { rows } = await this.pool.query(
      `select ${ACCOUNT} from payments.payee_account where ${payee.clinicId ? 'clinic_id' : 'party_id'} = $1 and erased_at is null order by created_at, payee_account_id collate "C"`,
      [payee.clinicId ?? payee.partyId],
    );
    return rows.map(account);
  }

  async addAgreement(a: ClinicAgreement): Promise<void> {
    await this.pool.query(
      `insert into payments.clinic_agreement (agreement_id, clinic_id, market, valid_from, valid_to, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7)`,
      [a.id, a.clinicId, a.market, a.validFrom, a.validTo ?? null, a.createdBy, a.createdAt],
    );
  }

  async endAgreement(id: string, e: NonNullable<ClinicAgreement['ended']>): Promise<void> {
    try {
      await this.pool.query(`insert into payments.clinic_agreement_ending (agreement_id, valid_to, ended_by, ended_at, reason) values ($1, $2, $3, $4, $5)`, [id, e.validTo, e.by, e.at, e.reason]);
    } catch (err) {
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) throw new PayoutConflictError(`Agreement ${id} is ended already`);
      throw err;
    }
  }

  async agreement(id: string): Promise<ClinicAgreement | null> {
    return (await this.agreementRows(`a.agreement_id = $1`, [id]))[0] ?? null;
  }

  async agreements(filter: { clinicId?: string; market?: string }): Promise<ClinicAgreement[]> {
    return this.agreementRows(`($1::text is null or a.clinic_id = $1) and ($2::text is null or a.market = $2)`, [filter.clinicId ?? null, filter.market ?? null]);
  }

  private async agreementRows(where: string, params: unknown[]): Promise<ClinicAgreement[]> {
    const { rows } = await this.pool.query(
      `select a.agreement_id, a.clinic_id, a.market, a.valid_from::text as valid_from, a.valid_to::text as valid_to, a.created_by, a.created_at,
              e.valid_to::text as ended_to, e.ended_by, e.ended_at, e.reason
       from payments.clinic_agreement a left join payments.clinic_agreement_ending e using (agreement_id)
       where ${where} order by a.created_at, a.agreement_id collate "C"`,
      params,
    );
    return rows.map((r) => ({
      id: r.agreement_id,
      clinicId: r.clinic_id,
      market: r.market,
      validFrom: r.valid_from,
      ...(r.valid_to ? { validTo: r.valid_to } : {}),
      createdBy: r.created_by,
      createdAt: iso(r.created_at),
      ...(r.ended_to ? { ended: { validTo: r.ended_to, by: r.ended_by, at: iso(r.ended_at), reason: r.reason } } : {}),
    }));
  }

  async payeeAccount(id: string): Promise<PayeeAccount | null> {
    const { rows } = await this.pool.query(`select ${ACCOUNT} from payments.payee_account where payee_account_id = $1 and erased_at is null`, [id]);
    return rows[0] ? account(rows[0]) : null;
  }

  async nextPayerNumber(): Promise<number> {
    const { rows } = await this.pool.query(
      `insert into payments.payer_number_series (id, last_no) values (true, 1)
       on conflict (id) do update set last_no = payments.payer_number_series.last_no + 1
       returning last_no`,
    );
    return Number(rows[0].last_no);
  }

  async addMandate(m: Mandate): Promise<void> {
    await this.pool.query(
      `insert into payments.mandate (mandate_id, party_id, payer_account_id, market, scheme, payer_number, account, source, signed_at, document_id, status, status_code, cancellation, created_at, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [m.id, m.partyId, m.payerAccountId, m.market, m.scheme, m.payerNumber, m.account, m.source, m.signedAt, m.documentId ?? null, m.status, m.statusCode ?? null, m.cancellation ?? null, m.createdAt, m.createdBy],
    );
  }

  async mandate(id: string): Promise<Mandate | null> {
    const { rows } = await this.pool.query(`select ${MANDATE} from payments.mandate where mandate_id = $1`, [id]);
    return rows[0] ? mandate(rows[0]) : null;
  }

  async mandates(filter: { partyId?: string; payerAccountId?: string }): Promise<Mandate[]> {
    const { rows } = await this.pool.query(
      `select ${MANDATE} from payments.mandate
       where ($1::text is null or party_id = $1) and ($2::text is null or payer_account_id = $2)
       order by created_at, mandate_id collate "C"`,
      [filter.partyId ?? null, filter.payerAccountId ?? null],
    );
    return rows.map(mandate);
  }

  async cancelMandate(id: string, cancellation: NonNullable<Mandate['cancellation']>): Promise<void> {
    const { rowCount } = await this.pool.query(`update payments.mandate set cancellation = $2 where mandate_id = $1 and cancellation is null`, [id, cancellation]);
    if (rowCount !== 1) throw new PayoutConflictError(`Mandate ${id} is cancelled already`);
  }

  async eraseMandates(partyId: string, at: Timestamp): Promise<number> {
    const { rowCount } = await this.pool.query(`update payments.mandate set account = '{}'::jsonb, erased_at = $2 where party_id = $1 and erased_at is null`, [partyId, at]);
    return rowCount ?? 0;
  }

  async addCollection(c: Collection): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `insert into payments.collection (collection_id, invoice_id, payer_account_id, party_id, market, currency, amount, due_date, payment_date, reference, mandate_id, payer_number, source_event_id, created_at, cancellation, result)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) on conflict (invoice_id) do nothing`,
      [c.id, c.invoiceId, c.payerAccountId, c.partyId, c.market, c.currency, c.amount, c.dueDate, c.paymentDate, c.reference, c.mandateId ?? null, c.payerNumber ?? null, c.sourceEventId, c.createdAt, c.cancellation ?? null, c.result ?? null],
    );
    return rowCount === 1;
  }

  async collection(id: string): Promise<Collection | null> {
    const { rows } = await this.pool.query(`select ${COLLECTION} from payments.collection where collection_id = $1`, [id]);
    return rows[0] ? collection(rows[0]) : null;
  }

  async collections(filter: { invoiceId?: string; payerAccountId?: string; partyId?: string }): Promise<Collection[]> {
    const { rows } = await this.pool.query(
      `select ${COLLECTION} from payments.collection
       where ($1::text is null or invoice_id = $1) and ($2::text is null or payer_account_id = $2) and ($3::text is null or party_id = $3)
       order by created_at, collection_id collate "C"`,
      [filter.invoiceId ?? null, filter.payerAccountId ?? null, filter.partyId ?? null],
    );
    return rows.map(collection);
  }

  async cancelCollection(id: string, cancellation: NonNullable<Collection['cancellation']>): Promise<void> {
    const { rowCount } = await this.pool.query(`update payments.collection set cancellation = $2 where collection_id = $1 and cancellation is null and result is null`, [id, cancellation]);
    if (rowCount !== 1) throw new PayoutConflictError(`Collection ${id} cannot be cancelled`);
  }

  async addAutogiroFile(f: AutogiroFile): Promise<void> {
    await this.pool.query(
      `insert into payments.autogiro_file (file_id, mandate_ids, mandate_cancellation_ids, collection_ids, collection_cancellation_ids, party_ids, sha256, created_by, created_at, content)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [f.id, f.mandateIds, f.mandateCancellationIds, f.collectionIds, f.collectionCancellationIds, f.partyIds, f.sha256, f.createdBy, f.createdAt, f.content],
    );
  }

  async autogiroFiles(): Promise<AutogiroFile[]> {
    const { rows } = await this.pool.query(`select ${AG_FILE} from payments.autogiro_file order by created_at desc, file_id collate "C" desc`);
    return rows.map(agFile);
  }

  async autogiroFile(id: string): Promise<AutogiroFile | null> {
    const { rows } = await this.pool.query(`select ${AG_FILE} from payments.autogiro_file where file_id = $1`, [id]);
    return rows[0] ? agFile(rows[0]) : null;
  }

  async setMandateStatus(id: string, status: Mandate['status'], statusCode: string | undefined, events: PaymentEvent[]): Promise<void> {
    await this.inTx(async (client) => {
      await client.query(`update payments.mandate set status = $2, status_code = $3 where mandate_id = $1`, [id, status, statusCode ?? null]);
      await insertEvents(client, events);
    });
  }

  async setCollectionResult(id: string, result: NonNullable<Collection['result']>, events: PaymentEvent[]): Promise<void> {
    await this.inTx(async (client) => {
      const res = await client.query(`update payments.collection set result = $2 where collection_id = $1 and (result is null or result->>'status' = 'retrying')`, [id, result]);
      if (res.rowCount !== 1) throw new PayoutConflictError(`Collection ${id} has its answer`);
      await insertEvents(client, events);
    });
  }

  async addAutogiroReport(r: AutogiroReportRecord): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      `insert into payments.autogiro_report (report_id, kind, written_on, sha256, imported_by, imported_at, outcome) values ($1, $2, $3, $4, $5, $6, $7) on conflict (sha256) do nothing`,
      [r.id, r.kind, r.writtenOn, r.sha256, r.importedBy, r.importedAt, r.outcome],
    );
    return rowCount === 1;
  }

  async autogiroReports(): Promise<AutogiroReportRecord[]> {
    const { rows } = await this.pool.query(
      `select report_id, kind, written_on::text as written_on, sha256, imported_by, imported_at, outcome from payments.autogiro_report order by imported_at desc, report_id collate "C" desc`,
    );
    return rows.map((r) => ({ id: r.report_id, kind: r.kind, writtenOn: r.written_on, sha256: r.sha256, importedBy: r.imported_by, importedAt: iso(r.imported_at), outcome: r.outcome }));
  }

  async addReversal(r: PaymentReversal, events: PaymentEvent[]): Promise<boolean> {
    let added = false;
    await this.inTx(async (client) => {
      const res = await client.query(
        `insert into payments.payment_reversal (payment_id, amount, reason_code, reversed_on, at) values ($1, $2, $3, $4, $5) on conflict (payment_id) do nothing`,
        [r.paymentId, r.amount, r.reasonCode, r.reversedOn, r.at],
      );
      added = res.rowCount === 1;
      if (added) await insertEvents(client, events);
    });
    return added;
  }

  async reversal(paymentId: string): Promise<PaymentReversal | null> {
    const { rows } = await this.pool.query(`select payment_id, amount, reason_code, reversed_on::text as reversed_on, at from payments.payment_reversal where payment_id = $1`, [paymentId]);
    const r = rows[0];
    return r ? { paymentId: r.payment_id, amount: Number(r.amount), reasonCode: r.reason_code, reversedOn: r.reversed_on, at: iso(r.at) } : null;
  }

  private async inTx(fn: (client: pg.PoolClient) => Promise<void>): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      await fn(client);
      await client.query('commit');
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  }

  async eraseAutogiroFiles(partyId: string): Promise<number> {
    const { rowCount } = await this.pool.query(`update payments.autogiro_file set content = null where $1 = any(party_ids) and content is not null`, [partyId]);
    return rowCount ?? 0;
  }

  async erasePayeeAccounts(partyId: string, at: Timestamp): Promise<number> {
    const { rowCount } = await this.pool.query(`update payments.payee_account set details = '{}'::jsonb, erased_at = $2 where party_id = $1 and erased_at is null`, [partyId, at]);
    return rowCount ?? 0;
  }

  async addPayout(p: Payout, step: PayoutStep, events: PaymentEvent[]): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      const ins = await client.query(
        `insert into payments.payout (payout_id, purpose, order_id, claim_id, decision_id, policy_id, market, currency, amount, party_id, clinic_id, provider, source_event_id, created_at, offset_id, offset_amount)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) on conflict (order_id) do nothing`,
        [
          p.id,
          p.purpose,
          p.orderId,
          p.claimId ?? null,
          p.decisionId ?? null,
          p.policyId ?? null,
          p.market,
          p.currency,
          p.amount,
          p.partyId ?? null,
          p.clinicId ?? null,
          p.provider,
          p.sourceEventId,
          p.createdAt,
          p.offset?.id ?? null,
          p.offset?.amount ?? null,
        ],
      );
      if (ins.rowCount === 0) {
        await client.query('rollback');
        return false;
      }
      await insertStep(client, p.id, 1, step);
      await insertEvents(client, events);
      await client.query('commit');
      return true;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  async addPayoutStep(payoutId: string, seq: number, step: PayoutStep, events: PaymentEvent[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('begin');
      // The previous step must be there: a step is never added past a gap.
      const prev = await client.query(`select count(*)::int as n from payments.payout_step where payout_id = $1`, [payoutId]);
      if (prev.rows[0].n !== seq - 1) throw new PayoutConflictError(`Step ${seq} of payout ${payoutId} is taken`);
      await insertStep(client, payoutId, seq, step);
      await insertEvents(client, events);
      await client.query('commit');
    } catch (err) {
      await client.query('rollback');
      if ((err as { code?: string }).code === UNIQUE_VIOLATION && (err as { constraint?: string }).constraint === 'payout_step_pkey') {
        throw new PayoutConflictError(`Step ${seq} of payout ${payoutId} is taken`);
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async payout(id: string): Promise<PayoutView | null> {
    return (await this.payoutRows(`p.payout_id = $1`, [id]))[0] ?? null;
  }

  async payouts(filter: PayoutFilter): Promise<PayoutView[]> {
    const rows = await this.payoutRows(
      `($1::text is null or p.claim_id = $1) and ($2::text is null or p.party_id = $2) and ($3::text is null or p.market = $3) and ($4::text is null or p.clinic_id = $4) and ($5::text is null or p.order_id = $5)`,
      [filter.claimId ?? null, filter.partyId ?? null, filter.market ?? null, filter.clinicId ?? null, filter.orderId ?? null],
    );
    return filter.status ? rows.filter((p) => p.status === filter.status) : rows;
  }

  private async payoutRows(where: string, params: unknown[]): Promise<PayoutView[]> {
    const { rows } = await this.pool.query(
      `select p.payout_id, p.purpose, p.order_id, p.claim_id, p.decision_id, p.policy_id, p.market, p.currency, p.amount, p.party_id, p.clinic_id, p.provider, p.source_event_id, p.created_at, p.offset_id, p.offset_amount,
              (select json_agg(json_build_object('status', s.status, 'at', s.at, 'by', s.by_whom, 'payeeAccountId', s.payee_account_id, 'providerRef', s.provider_ref, 'note', s.note) order by s.seq)
               from payments.payout_step s where s.payout_id = p.payout_id) as steps
       from payments.payout p where ${where}
       order by p.created_at, p.payout_id collate "C"`,
      params,
    );
    return rows.map((r) => {
      const steps: PayoutStep[] = (r.steps ?? []).map((x: Record<string, any>) => ({
        status: x.status,
        at: iso(x.at),
        by: x.by,
        ...(x.payeeAccountId ? { payeeAccountId: x.payeeAccountId } : {}),
        ...(x.providerRef ? { providerRef: x.providerRef } : {}),
        ...(x.note ? { note: x.note } : {}),
      }));
      return {
        id: r.payout_id,
        purpose: r.purpose,
        orderId: r.order_id,
        ...(r.claim_id ? { claimId: r.claim_id, decisionId: r.decision_id, policyId: r.policy_id } : {}),
        market: r.market,
        currency: r.currency,
        amount: Number(r.amount),
        ...(r.offset_id ? { offset: { id: r.offset_id as string, amount: Number(r.offset_amount) } } : {}),
        ...(r.clinic_id ? { clinicId: r.clinic_id as string } : { partyId: r.party_id as string }),
        provider: r.provider,
        sourceEventId: r.source_event_id,
        createdAt: iso(r.created_at),
        status: steps.at(-1)!.status,
        steps,
      };
    });
  }
}

const PAYOUT_FILE = `payout_file_id, provider, market, currency, execution_date::text as execution_date, payout_ids, total, sha256, created_by, created_at, content`;

function payoutFile(r: Record<string, any>): PayoutFile {
  return {
    id: r.payout_file_id,
    provider: r.provider,
    market: r.market,
    currency: r.currency,
    executionDate: r.execution_date,
    payoutIds: r.payout_ids,
    total: Number(r.total),
    sha256: r.sha256,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    content: r.content,
  };
}

const COLLECTION = `collection_id, invoice_id, payer_account_id, party_id, market, currency, amount, due_date::text as due_date, payment_date::text as payment_date, reference, mandate_id, payer_number, source_event_id, created_at, cancellation, result`;

function collection(r: Record<string, any>): Collection {
  return {
    id: r.collection_id,
    invoiceId: r.invoice_id,
    payerAccountId: r.payer_account_id,
    partyId: r.party_id,
    market: r.market,
    currency: r.currency,
    amount: Number(r.amount),
    dueDate: r.due_date,
    paymentDate: r.payment_date,
    reference: r.reference,
    ...(r.mandate_id ? { mandateId: r.mandate_id, payerNumber: r.payer_number } : {}),
    sourceEventId: r.source_event_id,
    createdAt: iso(r.created_at),
    ...(r.cancellation ? { cancellation: r.cancellation } : {}),
    ...(r.result ? { result: r.result } : {}),
  };
}

const AG_FILE = `file_id, mandate_ids, mandate_cancellation_ids, collection_ids, collection_cancellation_ids, party_ids, sha256, created_by, created_at, content`;

function agFile(r: Record<string, any>): AutogiroFile {
  return {
    id: r.file_id,
    mandateIds: r.mandate_ids,
    mandateCancellationIds: r.mandate_cancellation_ids,
    collectionIds: r.collection_ids,
    collectionCancellationIds: r.collection_cancellation_ids,
    partyIds: r.party_ids,
    sha256: r.sha256,
    createdBy: r.created_by,
    createdAt: iso(r.created_at),
    content: r.content,
  };
}

const MANDATE = `mandate_id, party_id, payer_account_id, market, scheme, payer_number, account, source, signed_at, document_id, status, status_code, cancellation, created_at, created_by, erased_at`;

function mandate(r: Record<string, any>): Mandate {
  return {
    id: r.mandate_id,
    partyId: r.party_id,
    payerAccountId: r.payer_account_id,
    market: r.market,
    scheme: r.scheme,
    payerNumber: r.payer_number,
    account: r.erased_at ? { clearing: '', account: '' } : r.account,
    source: r.source,
    signedAt: iso(r.signed_at),
    ...(r.document_id ? { documentId: r.document_id } : {}),
    status: r.status,
    ...(r.status_code ? { statusCode: r.status_code } : {}),
    ...(r.cancellation ? { cancellation: r.cancellation } : {}),
    createdAt: iso(r.created_at),
    createdBy: r.created_by,
    ...(r.erased_at ? { erasedAt: iso(r.erased_at) } : {}),
  };
}

const ACCOUNT = `payee_account_id, party_id, clinic_id, market, method, details, created_at, created_by`;

function account(r: Record<string, any>): PayeeAccount {
  return { id: r.payee_account_id, ...(r.clinic_id ? { clinicId: r.clinic_id as string } : { partyId: r.party_id as string }), market: r.market, method: r.method, details: r.details, createdAt: iso(r.created_at), createdBy: r.created_by };
}

async function insertStep(client: pg.PoolClient, payoutId: string, seq: number, s: PayoutStep) {
  await client.query(
    `insert into payments.payout_step (payout_id, seq, status, at, by_whom, payee_account_id, provider_ref, note) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [payoutId, seq, s.status, s.at, s.by, s.payeeAccountId ?? null, s.providerRef ?? null, s.note ?? null],
  );
}

async function insertEvents(client: pg.PoolClient, events: PaymentEvent[]) {
  for (const e of events) {
    await client.query(`insert into payments.outbox (event_id, type, payment_id, payout_id, mandate_id, collection_id, market, occurred_at, data) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [
      e.id,
      e.type,
      e.paymentId ?? null,
      e.payoutId ?? null,
      e.mandateId ?? null,
      e.collectionId ?? null,
      e.market,
      e.occurredAt,
      e.data,
    ]);
  }
}
