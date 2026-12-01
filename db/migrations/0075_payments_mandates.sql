-- migrate:up

-- Mandates for direct debit (ADR 0042, punkt 2 and 3). A mandate is the
-- customer's consent that the insurer draws from a bank account. The account
-- is personal data: erased with the party, the row kept. The status comes from
-- Bankgirot (step 7f); a cancellation is added once.
create table payments.mandate (
  mandate_id text primary key check (mandate_id ~ '^mnd_[A-Za-z0-9]+$'),
  party_id text not null,
  payer_account_id text not null,
  market text not null,
  scheme text not null check (scheme in ('autogiro')),
  payer_number text not null check (payer_number ~ '^[0-9]{16}$'),
  account jsonb not null,
  source text not null check (source in ('channel', 'internetbank', 'paper')),
  signed_at timestamptz not null,
  document_id text,
  status text not null check (status in ('pending', 'active', 'rejected', 'cancelled')),
  status_code text,
  cancellation jsonb,
  created_at timestamptz not null,
  created_by text not null,
  erased_at timestamptz,
  check (erased_at is null or account = '{}'::jsonb)
);
create index mandate_party on payments.mandate (party_id);
create index mandate_payer_account on payments.mandate (payer_account_id);
-- A payer account keeps its payer number across mandates; the series never gives one twice.
create index mandate_payer_number on payments.mandate (payer_number);

-- The installation's payer number series: one row, counting from 1.
create table payments.payer_number_series (
  id boolean primary key default true check (id),
  last_no bigint not null
);

-- A mandate changes in three ways only: its status (step 7f), one cancellation, and erasure.
create function payments.mandate_changes_only() returns trigger language plpgsql as $$
begin
  if (new.mandate_id, new.party_id, new.payer_account_id, new.market, new.scheme, new.payer_number, new.source, new.signed_at, new.document_id, new.created_at, new.created_by)
     is distinct from (old.mandate_id, old.party_id, old.payer_account_id, old.market, old.scheme, old.payer_number, old.source, old.signed_at, old.document_id, old.created_at, old.created_by)
     or (old.cancellation is not null and new.cancellation is distinct from old.cancellation)
     or (old.erased_at is not null and (new.erased_at is distinct from old.erased_at or new.account <> old.account))
     or (old.erased_at is null and new.erased_at is null and new.account <> old.account) then
    raise exception 'A mandate changes only its status, one cancellation, and erasure' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger mandate_changes_only before update on payments.mandate
  for each row execute function payments.mandate_changes_only();

grant select, insert on payments.mandate to payments_service;
grant update (status, status_code, cancellation, account, erased_at) on payments.mandate to payments_service;
grant select, insert, update on payments.payer_number_series to payments_service;

-- migrate:down

drop table payments.payer_number_series;
drop trigger if exists mandate_changes_only on payments.mandate;
drop function if exists payments.mandate_changes_only();
drop table payments.mandate;
