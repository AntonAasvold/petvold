-- migrate:up

-- The reconciliation of an import run (ADR 0049, punkt 7): per part, measure and
-- currency, the header's control total, the sum of the file's rows and, once
-- loaded, what the modules hold for them. Runs before it have none.
alter table imports.run add column reconciliation jsonb not null default '[]';
grant update (reconciliation) on imports.run to imports_service;

-- migrate:down

revoke update (reconciliation) on imports.run from imports_service;
alter table imports.run drop column reconciliation;
