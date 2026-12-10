-- migrate:up

-- Offers to prospective customers (ADR 0047, O1). An offer keeps what was
-- offered, the price with its evidence (ADR 0018) and the zone, never the
-- postal code. The recipient is a party, or a name, email address and language
-- for someone who is not a customer. An offer never changes; its end
-- (expired or withdrawn) is a row of its own, as for applications.
create table policies.offer (
  offer_id         text not null primary key check (offer_id ~ '^ofr_[A-Za-z0-9]+$'),
  market           text not null check (market ~ '^[A-Z]{2}$'),
  product_version  text not null,
  start_date       date not null,
  end_date         date not null check (end_date > start_date),
  choices          jsonb not null,
  animal           jsonb not null,
  price            jsonb not null,
  premium          bigint not null check (premium >= 0),
  currency         text not null check (currency ~ '^[A-Z]{3}$'),
  party_id         text check (party_id ~ '^pty_[A-Za-z0-9]{1,64}$'),
  recipient_name   text,
  recipient_email  text,
  language         text,
  requested_via    text not null check (requested_via in ('phone', 'email', 'web', 'other')),
  valid_until      date not null,
  created_by       text not null,
  created_at       timestamptz not null,
  check ((party_id is null) = (recipient_email is not null))
);
create index offer_valid_until on policies.offer (valid_until);
create index offer_party on policies.offer (party_id) where party_id is not null;
create index offer_email on policies.offer (lower(recipient_email)) where recipient_email is not null;

create table policies.offer_end (
  offer_id   text not null primary key references policies.offer (offer_id),
  outcome    text not null check (outcome in ('expired', 'withdrawn')),
  reason     text,
  ended_by   text not null,
  ended_at   timestamptz not null
);

-- Events about an offer have neither policy nor application.
alter table policies.outbox
  add column offer_id text,
  drop constraint outbox_subject,
  add constraint outbox_subject check (policy_id is not null or application_id is not null or offer_id is not null);

revoke all on policies.offer, policies.offer_end from public;
grant select, insert on policies.offer, policies.offer_end to policies_service;

-- migrate:down

revoke all on policies.offer, policies.offer_end from policies_service;
delete from policies.outbox where offer_id is not null and policy_id is null and application_id is null;
alter table policies.outbox
  drop constraint outbox_subject,
  drop column offer_id,
  add constraint outbox_subject check (policy_id is not null or application_id is not null);
drop table policies.offer_end;
drop table policies.offer;
