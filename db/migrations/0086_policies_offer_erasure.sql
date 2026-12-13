-- migrate:up

-- An offer's personal data erased (ADR 0047 §6, O5): the recipient's name and
-- email address and the animal's name go, once, when the retention after
-- valid_until ends, when the person asks, or with an anonymized customer. What
-- was offered, the price, the zone and the status stay.
alter table policies.offer
  add column erasure_basis  text check (erasure_basis in ('retention', 'erasure-request', 'party-anonymized')),
  add column erasure_reason text,
  add column erased_by      text,
  add column erased_at      timestamptz,
  add constraint offer_erasure check (
    (erased_at is null and erasure_basis is null and erasure_reason is null and erased_by is null)
    or (erased_at is not null and erasure_basis is not null and erasure_reason is not null and erased_by is not null
        and recipient_name is null and recipient_email is null and not (animal ? 'name'))
  ),
  drop constraint offer_check1,
  -- Not valid: the rule it replaces held for every row, and a row erased before a
  -- rollback has neither party nor email address, so it cannot be checked again.
  add constraint offer_recipient check (erased_at is not null or (party_id is null) = (recipient_email is not null)) not valid;

-- The only change to an offer: its erasure, once.
create function policies.check_offer_update() returns trigger language plpgsql as $$
begin
  if old.erased_at is not null or new.erased_at is null then
    raise exception 'An offer never changes, except to be erased once' using errcode = 'check_violation';
  end if;
  if (new.offer_id, new.market, new.product_version, new.start_date, new.end_date, new.choices, new.animal - 'name', new.price, new.premium,
      new.currency, new.party_id, new.language, new.requested_via, new.valid_until, new.created_by, new.created_at)
     is distinct from (old.offer_id, old.market, old.product_version, old.start_date, old.end_date, old.choices, old.animal - 'name', old.price, old.premium,
      old.currency, old.party_id, old.language, old.requested_via, old.valid_until, old.created_by, old.created_at) then
    raise exception 'Only the erasure of offer % may be recorded', old.offer_id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger offer_update_checked before update on policies.offer for each row execute function policies.check_offer_update();

grant update (recipient_name, recipient_email, animal, erasure_basis, erasure_reason, erased_by, erased_at) on policies.offer to policies_service;

-- migrate:down

revoke update on policies.offer from policies_service;
drop trigger offer_update_checked on policies.offer;
drop function policies.check_offer_update();
alter table policies.offer
  drop constraint offer_recipient,
  drop constraint offer_erasure,
  drop column erased_at,
  drop column erased_by,
  drop column erasure_reason,
  drop column erasure_basis;
-- An erased offer has neither party nor email address: the old rule holds for new rows only.
alter table policies.offer add constraint offer_check1 check ((party_id is null) = (recipient_email is not null)) not valid;
