-- migrate:up

-- Import of an existing book (ADR 0049): runs with their files, and the mapping
-- from the old system's id to Petvold's. A mapping never changes: a row is
-- imported once, and a change is made in Petvold.
create schema imports;

create table imports.run (
  import_id      text not null primary key check (import_id ~ '^imp_[A-Za-z0-9]+$'),
  market         text not null check (market ~ '^[A-Z]{2}$'),
  status         text not null check (status in ('invalid', 'validated', 'loaded', 'failed')),
  parts          jsonb not null,
  problems       jsonb not null,
  problem_count  integer not null check (problem_count >= 0),
  created_by     text not null,
  created_at     timestamptz not null,
  loaded_by      text,
  loaded_at      timestamptz,
  failure        jsonb,
  check ((loaded_by is null) = (loaded_at is null))
);
create index run_created on imports.run (created_at desc);

create table imports.file (
  import_id  text not null references imports.run (import_id),
  part       text not null check (part in ('parties', 'animals')),
  content    text not null,
  primary key (import_id, part)
);

create table imports.mapping (
  part         text not null check (part in ('parties', 'animals')),
  external_id  text not null check (length(external_id) between 1 and 100),
  id           text not null,
  import_id    text not null references imports.run (import_id),
  hash         text not null check (hash ~ '^[0-9a-f]{64}$'),
  created_at   timestamptz not null,
  primary key (part, external_id)
);
create index mapping_import on imports.mapping (import_id);

grant usage on schema imports to imports_service;
grant select, insert on imports.run, imports.file, imports.mapping to imports_service;
grant update (status, parts, problems, problem_count, loaded_by, loaded_at, failure) on imports.run to imports_service;

-- migrate:down

revoke all on imports.run, imports.file, imports.mapping from imports_service;
revoke usage on schema imports from imports_service;
drop schema imports cascade;
