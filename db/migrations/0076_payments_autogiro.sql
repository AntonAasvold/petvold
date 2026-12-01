-- migrate:up

-- Draws by Autogiro (ADR 0042, punkt 4): one per invoice, ordered by billing.
-- A draw changes twice at most: one cancellation, and Bankgirot's answer.
create table payments.collection (
  collection_id text primary key check (collection_id ~ '^col_[A-Za-z0-9]+$'),
  invoice_id text not null unique,
  payer_account_id text not null,
  party_id text not null,
  market text not null,
  currency text not null,
  amount bigint not null check (amount > 0),
  due_date date not null,
  payment_date date not null,
  reference text not null check (reference ~ '^[0-9]{1,16}$'),
  mandate_id text references payments.mandate (mandate_id),
  payer_number text check (payer_number ~ '^[0-9]{16}$'),
  source_event_id text not null,
  created_at timestamptz not null,
  cancellation jsonb,
  result jsonb,
  check ((mandate_id is null) = (payer_number is null))
);
create index collection_payer_account on payments.collection (payer_account_id);
create index collection_party on payments.collection (party_id);

create function payments.collection_changes_only() returns trigger language plpgsql as $$
begin
  if (new.collection_id, new.invoice_id, new.payer_account_id, new.party_id, new.market, new.currency, new.amount, new.due_date, new.payment_date, new.reference, new.mandate_id, new.payer_number, new.source_event_id, new.created_at)
     is distinct from (old.collection_id, old.invoice_id, old.payer_account_id, old.party_id, old.market, old.currency, old.amount, old.due_date, old.payment_date, old.reference, old.mandate_id, old.payer_number, old.source_event_id, old.created_at)
     or (old.cancellation is not null and new.cancellation is distinct from old.cancellation)
     or (old.result is not null and new.result is distinct from old.result and (old.result->>'status') <> 'retrying') then
    raise exception 'A draw changes only by one cancellation and Bankgirot''s answer' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger collection_changes_only before update on payments.collection
  for each row execute function payments.collection_changes_only();

-- Files to Bankgirot (ADR 0042, punkt 5). Kept, so they can be fetched again;
-- the content holds personal and account numbers and goes with a party in it.
create table payments.autogiro_file (
  file_id text primary key check (file_id ~ '^agf_[A-Za-z0-9]+$'),
  mandate_ids text[] not null,
  mandate_cancellation_ids text[] not null,
  collection_ids text[] not null,
  collection_cancellation_ids text[] not null,
  party_ids text[] not null,
  sha256 text not null,
  created_by text not null,
  created_at timestamptz not null,
  content text
);

grant select, insert on payments.collection to payments_service;
grant update (cancellation, result) on payments.collection to payments_service;
grant select, insert on payments.autogiro_file to payments_service;
grant update (content) on payments.autogiro_file to payments_service;

-- migrate:down

drop table payments.autogiro_file;
drop trigger if exists collection_changes_only on payments.collection;
drop function if exists payments.collection_changes_only();
drop table payments.collection;
