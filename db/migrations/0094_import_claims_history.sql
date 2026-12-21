-- migrate:up

-- Import I3 (ADR 0049): claims settled in the old system as history, what it
-- had paid of each annual limit as an opening balance, and its open deductible
-- periods. None of it is a decision of Petvold's.

create table claims.claim_history (
  id              text primary key check (id ~ '^chx_[A-Za-z0-9]+$'),
  market          text not null check (market ~ '^[A-Z]{2}$'),
  policy_id       text not null,
  animal_id       text not null,
  claim_no        text not null check (length(claim_no) between 1 and 50),
  treatment_from  date not null,
  diagnosis_code  text not null,
  currency        char(3) not null check (currency ~ '^[A-Z]{3}$'),
  claimed         bigint not null check (claimed >= 0),
  paid            bigint not null check (paid >= 0),
  outcome         text not null check (outcome in ('approved', 'partial', 'rejected', 'withdrawn')),
  decided_on      date not null check (decided_on >= treatment_from),
  source          text not null check (length(source) between 1 and 200),
  imported_by     text not null,
  imported_at     timestamptz not null
);
create index claim_history_animal on claims.claim_history (animal_id, treatment_from);
create index claim_history_policy on claims.claim_history (policy_id, treatment_from);

-- One opening balance per limit account, the account named as the ledger names it.
create table claims.limit_opening (
  id                 text primary key check (id ~ '^lop_[A-Za-z0-9]+$'),
  account            text not null unique check (account ~ '^limit_consumed:[A-Z]{3}:'),
  animal_id          text not null,
  coverage           text not null,
  policy_year_start  date not null,
  currency           char(3) not null check (currency ~ '^[A-Z]{3}$'),
  policy_id          text not null,
  amount             bigint not null check (amount > 0),
  source             text not null check (length(source) between 1 and 200),
  imported_by        text not null,
  imported_at        timestamptz not null
);

grant select, insert on claims.claim_history, claims.limit_opening to claims_service;

-- A period is opened by a claim here or by one of the history.
alter table claims.deductible_period drop constraint deductible_period_opened_by_claim_id_fkey;
create function claims.check_period_opener() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from claims.claim where id = new.opened_by_claim_id)
     and not exists (select 1 from claims.claim_history where id = new.opened_by_claim_id) then
    raise exception 'Deductible period % is opened by %, which is neither a claim nor in the claim history', new.id, new.opened_by_claim_id;
  end if;
  return new;
end $$;
create trigger deductible_period_opener before insert on claims.deductible_period
  for each row execute function claims.check_period_opener();

alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods'));
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods'));

-- migrate:down

delete from imports.mapping where part in ('claim-history', 'limits', 'deductible-periods');
delete from imports.file where part in ('claim-history', 'limits', 'deductible-periods');
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals', 'policies', 'payers'));
alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals', 'policies', 'payers'));

-- Imported periods cannot be expressed in the earlier schema.
delete from claims.deductible_period p where not exists (select 1 from claims.claim c where c.id = p.opened_by_claim_id);
drop trigger deductible_period_opener on claims.deductible_period;
drop function claims.check_period_opener();
alter table claims.deductible_period add constraint deductible_period_opened_by_claim_id_fkey foreign key (opened_by_claim_id) references claims.claim;
drop table claims.limit_opening;
drop table claims.claim_history;
