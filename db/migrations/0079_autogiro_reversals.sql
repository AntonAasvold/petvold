-- migrate:up

-- A refund the payer's bank made of a draw (TK77, ADR 0042, punkt 6): the
-- payment is reversed once. The payment itself never changes.
create table payments.payment_reversal (
  payment_id text primary key references payments.payment (payment_id),
  amount bigint not null check (amount > 0),
  reason_code text not null,
  reversed_on date not null,
  at timestamptz not null
);
grant select, insert on payments.payment_reversal to payments_service;
alter table payments.outbox drop constraint outbox_type_check;
alter table payments.outbox add constraint outbox_type_check
  check (type in ('payment.succeeded', 'payout.paid', 'payout.failed', 'mandate.activated', 'mandate.ended', 'collection.failed', 'payment.reversed'));

-- Billing takes back what the payment paid: the invoices open again, and the
-- payer owes what was reversed. Kept beside the allocations, which never change.
create table billing.payment_reversal (
  payment_id text primary key references billing.payment_receipt (payment_id),
  account_id text references billing.payer_account (account_id),
  amount bigint not null check (amount > 0),
  reason text not null,
  reversed_on date not null,
  -- What it took back from each invoice: [{ invoiceId, amount }].
  allocations jsonb not null,
  at timestamptz not null,
  source_event_id text not null
);
grant select, insert on billing.payment_reversal to billing_service;
alter table billing.outbox drop constraint outbox_type_check;
alter table billing.outbox add constraint outbox_type_check
  check (type in ('invoice.issued', 'invoice.credited', 'invoice.paid', 'invoice.overdue', 'refund.ordered', 'payment.matched', 'recovery.proposed', 'recovery.decided', 'receipt.reversed'));

-- migrate:down

delete from billing.outbox where type = 'receipt.reversed';
alter table billing.outbox drop constraint outbox_type_check;
alter table billing.outbox add constraint outbox_type_check
  check (type in ('invoice.issued', 'invoice.credited', 'invoice.paid', 'invoice.overdue', 'refund.ordered', 'payment.matched', 'recovery.proposed', 'recovery.decided'));
drop table billing.payment_reversal;
delete from payments.outbox where type = 'payment.reversed';
alter table payments.outbox drop constraint outbox_type_check;
alter table payments.outbox add constraint outbox_type_check
  check (type in ('payment.succeeded', 'payout.paid', 'payout.failed', 'mandate.activated', 'mandate.ended', 'collection.failed'));
drop table payments.payment_reversal;
