-- migrate:up

-- An offer taken out (ADR 0047, O4): it ends as accepted with the customer and
-- what it became, in the same transaction as the policy or application. A
-- person may tie an open offer to an identified customer first; that is a row
-- of its own and never changes. The policy keeps the offer it came from; an
-- application keeps it with its choices.
alter table policies.offer_end
  drop constraint offer_end_outcome_check,
  add constraint offer_end_outcome_check check (outcome in ('expired', 'withdrawn', 'accepted')),
  add column party_id text check (party_id ~ '^pty_[A-Za-z0-9]{1,64}$'),
  add column policy_id text,
  add column application_id text,
  add constraint offer_end_accepted check ((outcome = 'accepted') = (party_id is not null and (policy_id is not null or application_id is not null)));
create index offer_end_party on policies.offer_end (party_id) where party_id is not null;

create table policies.offer_link (
  offer_id   text not null primary key references policies.offer (offer_id),
  party_id   text not null check (party_id ~ '^pty_[A-Za-z0-9]{1,64}$'),
  reason     text not null,
  linked_by  text not null,
  linked_at  timestamptz not null
);
create index offer_link_party on policies.offer_link (party_id);

alter table policies.policy add column offer_id text check (offer_id ~ '^ofr_[A-Za-z0-9]+$');

revoke all on policies.offer_link from public;
grant select, insert on policies.offer_link to policies_service;

-- migrate:down

revoke all on policies.offer_link from policies_service;
alter table policies.policy drop column offer_id;
drop table policies.offer_link;
delete from policies.offer_end where outcome = 'accepted';
drop index policies.offer_end_party;
alter table policies.offer_end
  drop constraint offer_end_accepted,
  drop column application_id,
  drop column policy_id,
  drop column party_id,
  drop constraint offer_end_outcome_check,
  add constraint offer_end_outcome_check check (outcome in ('expired', 'withdrawn'));
