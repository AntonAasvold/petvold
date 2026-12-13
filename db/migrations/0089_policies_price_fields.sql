-- migrate:up

-- The insurer's price fields about the policy (ADR 0045), field -> value: on the
-- term, and on a change from its day. Each is all of them; null: none.
alter table policies.term add column fields jsonb
  check (fields is null or (jsonb_typeof(fields) = 'object' and fields <> '{}'::jsonb));
alter table policies.term_change add column fields jsonb
  check (fields is null or (jsonb_typeof(fields) = 'object' and fields <> '{}'::jsonb));

-- migrate:down

alter table policies.term_change drop column fields;
alter table policies.term drop column fields;
