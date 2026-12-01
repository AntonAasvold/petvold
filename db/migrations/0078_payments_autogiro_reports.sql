-- migrate:up

-- Bankgirot's reports read in (ADR 0042, punkt 6): what each gave, by checksum,
-- so the same report is read once.
create table payments.autogiro_report (
  report_id text primary key check (report_id ~ '^agr_[A-Za-z0-9]+$'),
  kind text not null check (kind in ('mandate-notice', 'payment-specification', 'rejected-payments')),
  written_on date not null,
  sha256 text not null unique,
  imported_by text not null,
  imported_at timestamptz not null,
  outcome jsonb not null
);
grant select, insert on payments.autogiro_report to payments_service;

-- The events of mandates and draws: each has one subject.
alter table payments.outbox add column mandate_id text references payments.mandate (mandate_id);
alter table payments.outbox add column collection_id text references payments.collection (collection_id);
alter table payments.outbox drop constraint outbox_subject;
alter table payments.outbox add constraint outbox_subject check (num_nonnulls(payment_id, payout_id, mandate_id, collection_id) = 1);
alter table payments.outbox drop constraint outbox_type_check;
alter table payments.outbox add constraint outbox_type_check
  check (type in ('payment.succeeded', 'payout.paid', 'payout.failed', 'mandate.activated', 'mandate.ended', 'collection.failed'));

-- migrate:down

alter table payments.outbox drop constraint outbox_type_check;
alter table payments.outbox add constraint outbox_type_check check (type in ('payment.succeeded', 'payout.paid', 'payout.failed'));
alter table payments.outbox drop constraint outbox_subject;
alter table payments.outbox add constraint outbox_subject check ((payment_id is null) <> (payout_id is null));
alter table payments.outbox drop column collection_id;
alter table payments.outbox drop column mandate_id;
drop table payments.autogiro_report;
