-- migrate:up

-- The policies taken out, newest first (GET /v1/policies without a filter), and
-- on the days between two dates.
create index policy_created on policies.policy (created_at desc, policy_id desc);

-- migrate:down

drop index policies.policy_created;
