-- migrate:up

-- Unpaid, overdue premium offset against a claim's payout to the policyholder
-- (ADR 0040, punkt 8). Once per payout order, before the payout is sent, and
-- never changed. What it paid of each invoice is in `invoices`; the ledger
-- counts it as money received on the account.
create table billing.payout_offset (
  offset_id       text not null primary key check (offset_id ~ '^pof_[A-Za-z0-9]+$'),
  order_id        text not null unique,
  claim_id        text not null,
  decision_id     text not null,
  policy_id       text not null,
  party_id        text not null,
  account_id      text not null references billing.payer_account (account_id),
  market          text not null check (market ~ '^[A-Z]{2}$'),
  currency        text not null check (currency ~ '^[A-Z]{3}$'),
  payout_amount   bigint not null check (payout_amount > 0),
  amount          bigint not null check (amount > 0 and amount <= payout_amount),
  invoices        jsonb not null check (jsonb_typeof(invoices) = 'array' and jsonb_array_length(invoices) > 0),
  on_date         date not null,
  at              timestamptz not null
);
create index payout_offset_claim on billing.payout_offset (claim_id);
create index payout_offset_account on billing.payout_offset (account_id);
grant select, insert on billing.payout_offset to billing_service;

alter table billing.outbox add column offset_id text references billing.payout_offset (offset_id);
alter table billing.outbox drop constraint outbox_subject;
alter table billing.outbox add constraint outbox_subject check (num_nonnulls(invoice_id, refund_id, payment_id, recovery_id, offset_id) = 1);
alter table billing.outbox drop constraint outbox_type_check;
alter table billing.outbox add constraint outbox_type_check
  check (type in ('invoice.issued', 'invoice.credited', 'invoice.paid', 'invoice.overdue', 'refund.ordered', 'payment.matched', 'recovery.proposed', 'recovery.decided', 'receipt.reversed', 'premium.offset'));

-- migrate:down

delete from billing.outbox where offset_id is not null;
alter table billing.outbox drop constraint outbox_type_check;
alter table billing.outbox add constraint outbox_type_check
  check (type in ('invoice.issued', 'invoice.credited', 'invoice.paid', 'invoice.overdue', 'refund.ordered', 'payment.matched', 'recovery.proposed', 'recovery.decided', 'receipt.reversed'));
alter table billing.outbox drop constraint outbox_subject;
alter table billing.outbox add constraint outbox_subject check (num_nonnulls(invoice_id, refund_id, payment_id, recovery_id) = 1);
alter table billing.outbox drop column offset_id;
revoke all on billing.payout_offset from billing_service;
drop table billing.payout_offset;
