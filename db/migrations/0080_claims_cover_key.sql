-- migrate:up

-- A deductible period belongs to a stretch of unbroken cover (ADR 0044): the
-- policy and the first day of the cover with the same policyholder. Periods of
-- different stretches may overlap for the same animal, e.g. after a new owner.
-- A period from before has no key, and follows the animal as before.
alter table claims.deductible_period add column cover_key text;
alter table claims.deductible_period drop constraint deductible_period_animal_id_diagnosis_group_valid_excl;
alter table claims.deductible_period add constraint deductible_period_no_overlap
  exclude using gist (animal_id with =, diagnosis_group with =, (coalesce(cover_key, '')) with =, valid with &&);

-- migrate:down

alter table claims.deductible_period drop constraint deductible_period_no_overlap;
alter table claims.deductible_period add constraint deductible_period_animal_id_diagnosis_group_valid_excl
  exclude using gist (animal_id with =, diagnosis_group with =, valid with &&);
alter table claims.deductible_period drop column cover_key;
