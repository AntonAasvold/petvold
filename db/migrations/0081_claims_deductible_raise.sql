-- migrate:up

-- A fixed deductible raised at the renewal, within an open period (ADR 0044, T3):
-- the period keeps the fixed deductible it opened with, and the raise paid
-- in it is kept per claim, once per period. A new decision replaces the
-- claim's raise, as its period.
alter table claims.deductible_period add column fixed_amount bigint check (fixed_amount is null or fixed_amount >= 0);

create table claims.deductible_raise (
  claim_id text primary key references claims.claim (id),
  opened_by_claim_id text not null,
  amount bigint not null check (amount > 0)
);
create index deductible_raise_period on claims.deductible_raise (opened_by_claim_id);
grant select, insert, delete on claims.deductible_raise to claims_service;

-- migrate:down

drop table claims.deductible_raise;
alter table claims.deductible_period drop column fixed_amount;
