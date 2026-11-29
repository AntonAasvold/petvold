-- migrate:up
-- The event's hash per accepted call (check H2, docs/teknik/demotjanst.md): a
-- repeat has the same, while the same id with another event does not. Calls
-- received before this have none.
alter table delivery add column body_sha256 text;

-- migrate:down
alter table delivery drop column body_sha256;
