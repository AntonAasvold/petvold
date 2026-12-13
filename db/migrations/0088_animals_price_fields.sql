-- migrate:up

-- The insurer's price fields about the animal (ADR 0045), field -> value, on
-- each revision like the other details. Null: none.
alter table animals.animal_revision add column fields jsonb
  check (fields is null or (jsonb_typeof(fields) = 'object' and fields <> '{}'::jsonb));

-- migrate:down

alter table animals.animal_revision drop column fields;
