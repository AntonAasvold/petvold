-- migrate:up

-- Four eyes for the role settings (ADR 0020, amended 2026-11-30): a change is
-- proposed by one person and becomes a version only when another approves it.
-- The version keeps who approved it.
alter table access.role_config add column approved_by text check (approved_by is null or approved_by <> changed_by);

create table access.role_change (
  id                text primary key,
  based_on_version  int not null check (based_on_version >= 1),
  roles             jsonb not null check (jsonb_typeof(roles) = 'object'),
  reason            text not null check (btrim(reason) <> ''),
  proposed_by       text not null check (proposed_by <> ''),
  proposed_at       timestamptz not null,
  status            text not null check (status in ('pending', 'approved', 'rejected')),
  decided_by        text,
  decided_at        timestamptz,
  decision_reason   text,
  -- The version it became, once approved.
  version           int references access.role_config (version),
  check ((status = 'pending') = (decided_by is null and decided_at is null)),
  check (status <> 'approved' or (version is not null and decided_by <> proposed_by)),
  check (status <> 'rejected' or btrim(coalesce(decision_reason, '')) <> '')
);

-- At most one change waits at a time.
create unique index role_change_one_pending on access.role_change ((true)) where status = 'pending';

revoke all on access.role_change from public;
grant select, insert, update on access.role_change to access_service;

-- migrate:down

revoke select, insert, update on access.role_change from access_service;
drop table access.role_change;
alter table access.role_config drop column approved_by;
