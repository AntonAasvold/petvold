-- migrate:up

-- Import I2 (ADR 0049): policies and payers are parts of an import, and an
-- invoice may come from the old system, open when it was imported.
alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals', 'policies', 'payers'));
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals', 'policies', 'payers'));

-- The import it came from; its number and reference are the old system's, and it has no lines.
alter table billing.invoice add column imported_from text check (length(imported_from) between 1 and 200);

-- migrate:down

alter table billing.invoice drop column imported_from;
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals'));
alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals'));
