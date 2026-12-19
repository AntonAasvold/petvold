-- migrate:up

-- Unpaid premium that billing offset against a claim's payout before it was
-- paid (ADR 0040, punkt 8): the payout's amount is what is left. Both or neither.
alter table payments.payout add column offset_id text check (offset_id ~ '^pof_[A-Za-z0-9]+$');
alter table payments.payout add column offset_amount bigint check (offset_amount > 0);
alter table payments.payout add constraint payout_offset_both check ((offset_id is null) = (offset_amount is null));

-- migrate:down

alter table payments.payout drop constraint payout_offset_both;
alter table payments.payout drop column offset_amount;
alter table payments.payout drop column offset_id;
