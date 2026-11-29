-- migrate:up
-- The fake bank's own record (docs/teknik/demotjanst.md, the bank): each
-- payment it sent to Petvold for a customer, and Petvold's answer. Payouts
-- into the accounts come from the events (payout.paid) and are not kept here.
create table bank_payment (
  id text primary key,
  party_id text not null,
  invoice_id text,
  -- pay, short, over, no-reference or twice: the customer's action.
  kind text not null,
  market text not null,
  currency text not null,
  amount bigint not null check (amount > 0),
  reference text,
  booked_on date not null,
  sent_at timestamptz not null,
  notification_id text not null,
  -- Petvold's HTTP status for the notification; null if it never answered.
  answer integer
);
create index bank_payment_party on bank_payment (party_id);

do $$
begin
  if exists (select from pg_roles where rolname = 'demo_service') then
    grant select, insert, update on bank_payment to demo_service;
  end if;
end $$;

-- migrate:down
drop table bank_payment;
