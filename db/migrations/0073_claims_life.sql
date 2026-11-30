-- migrate:up

-- Life claims (ADR 0043): the animal died or was put down, and the life cover
-- is claimed. kind is null for vet care; life holds the cause, whether it was
-- put down, and whether a vet's statement is attached.
alter table claims.claim
  add column kind text check (kind is null or kind = 'life'),
  add column life jsonb,
  add constraint claim_life_facts check ((kind = 'life') = (life is not null));

-- migrate:down

alter table claims.claim drop constraint claim_life_facts, drop column life, drop column kind;
