-- migrate:up

-- Price fields (ADR 0045): the insurer's own facts about an animal or a policy
-- that a price may depend on, as a kind of reference data with a definition.
-- appliesTo and type never change, and a code of the field is never removed.
alter table catalog.reference_item add column definition jsonb;

alter table catalog.reference_item drop constraint reference_item_kind_check;
alter table catalog.reference_item add constraint reference_item_kind_check
  check (kind in ('species', 'breed', 'sex', 'price-field'));

alter table catalog.reference_item add constraint reference_item_definition check (
  (kind = 'price-field') = (definition is not null)
  and (definition is null or (
    jsonb_typeof(definition) = 'object'
    and definition->>'appliesTo' in ('animal', 'policy')
    and definition->>'type' in ('integer', 'boolean', 'code')
  ))
);

create or replace function catalog.check_reference_item() returns trigger language plpgsql as $$
declare
  previous catalog.reference_item;
begin
  if new.kind = 'breed' and not exists (
    select 1 from catalog.reference_item where kind = 'species' and code = new.parent
  ) then
    raise exception 'Species % does not exist', new.parent;
  end if;
  if new.revision > 1 then
    select * into previous from catalog.reference_item
      where kind = new.kind and code = new.code and revision = new.revision - 1;
    if not found then
      raise exception 'Revision % of % % has no previous revision', new.revision, new.kind, new.code;
    end if;
    if previous.parent is distinct from new.parent then
      raise exception 'The parent of % % cannot change', new.kind, new.code;
    end if;
    if new.kind = 'price-field' then
      if previous.definition->>'appliesTo' <> new.definition->>'appliesTo' or previous.definition->>'type' <> new.definition->>'type' then
        raise exception 'appliesTo and type of price field % cannot change', new.code;
      end if;
      if exists (
        select 1 from jsonb_array_elements(coalesce(previous.definition->'codes', '[]'::jsonb)) p
        where not exists (
          select 1 from jsonb_array_elements(coalesce(new.definition->'codes', '[]'::jsonb)) n where n->>'code' = p->>'code'
        )
      ) then
        raise exception 'A code of price field % cannot be removed', new.code;
      end if;
    end if;
  end if;
  return new;
end $$;

-- migrate:down

create or replace function catalog.check_reference_item() returns trigger language plpgsql as $$
declare
  previous text;
begin
  if new.kind = 'breed' and not exists (
    select 1 from catalog.reference_item where kind = 'species' and code = new.parent
  ) then
    raise exception 'Species % does not exist', new.parent;
  end if;
  if new.revision > 1 then
    select parent into previous from catalog.reference_item
      where kind = new.kind and code = new.code and revision = new.revision - 1;
    if not found then
      raise exception 'Revision % of % % has no previous revision', new.revision, new.kind, new.code;
    end if;
    if previous is distinct from new.parent then
      raise exception 'The parent of % % cannot change', new.kind, new.code;
    end if;
  end if;
  return new;
end $$;

delete from catalog.reference_item where kind = 'price-field';
alter table catalog.reference_item drop constraint reference_item_definition;
alter table catalog.reference_item drop constraint reference_item_kind_check;
alter table catalog.reference_item add constraint reference_item_kind_check
  check (kind in ('species', 'breed', 'sex'));
alter table catalog.reference_item drop column definition;
