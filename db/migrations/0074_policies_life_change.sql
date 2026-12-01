-- migrate:up

-- Changing the life cover during a term (ADR 0043, F4d). A change holds the
-- life cover from its day, or says it was removed; neither means as before.
alter table policies.term_change
  add column life jsonb,
  add column life_removed boolean not null default false,
  add constraint term_change_life check (not (life_removed and life is not null));

-- migrate:down

alter table policies.term_change drop constraint term_change_life, drop column life_removed, drop column life;
