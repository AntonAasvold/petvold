-- migrate:up

-- Life cover on a term (ADR 0043): the sum, the days it applies and the
-- product's terms for it, copied when the term was made. Null: no life cover.
alter table policies.term add column life jsonb check (life is null or jsonb_typeof(life) = 'object');

-- migrate:down

alter table policies.term drop column life;
