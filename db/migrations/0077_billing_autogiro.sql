-- migrate:up

-- A payer account pays by invoice or by Autogiro (ADR 0042, punkt 1). The
-- method changes from the next invoice; each change is kept with who made it.
alter table billing.payer_account drop constraint payer_account_payment_method_check;
alter table billing.payer_account add constraint payer_account_payment_method_check check (payment_method in ('invoice', 'autogiro'));
grant update (payment_method) on billing.payer_account to billing_service;

create table billing.payment_method_change (
  account_id text not null references billing.payer_account (account_id),
  seq integer not null check (seq >= 1),
  payment_method text not null check (payment_method in ('invoice', 'autogiro')),
  reason text not null,
  changed_by text not null,
  changed_at timestamptz not null,
  primary key (account_id, seq)
);
grant select, insert on billing.payment_method_change to billing_service;

-- An invoice keeps the method it was made with: with autogiro it is the notice
-- of the draw, and payments draws it.
alter table billing.invoice add column payment_method text not null default 'invoice' check (payment_method in ('invoice', 'autogiro'));

-- migrate:down

alter table billing.invoice drop column payment_method;
drop table billing.payment_method_change;
revoke update (payment_method) on billing.payer_account from billing_service;
alter table billing.payer_account drop constraint payer_account_payment_method_check;
alter table billing.payer_account add constraint payer_account_payment_method_check check (payment_method in ('invoice'));
