-- migrate:up

-- Import I4 (ADR 0049): open claims from the old system, with the channel
-- import, their old number and when their basis was complete there; and the
-- import's opening entry in accounting.

alter table claims.claim drop constraint claim_channel_check;
alter table claims.claim add constraint claim_channel_check check (channel in ('clinic_direct', 'customer', 'import'));
alter table claims.claim add column imported_from text check (length(imported_from) between 1 and 200);
alter table claims.claim add column imported_claim_no text check (length(imported_claim_no) between 1 and 50);
alter table claims.claim add column basis_complete_from timestamptz check (basis_complete_from >= received_at);
alter table claims.claim add constraint claim_imported check (
  (channel = 'import') = (imported_from is not null)
  and (imported_from is null) = (imported_claim_no is null)
  and (basis_complete_from is null or imported_from is not null)
);
create index claim_imported_no on claims.claim (imported_claim_no) where imported_claim_no is not null;

alter table accounting.verification_line drop constraint verification_line_account_check;
alter table accounting.verification_line add constraint verification_line_account_check
  check (account in ('bank', 'premium-receivable', 'premium-income', 'premium-tax', 'installment-fees', 'unmatched-payments',
                     'customer-losses', 'claims-cost', 'claims-payable', 'refunds-payable', 'recoveries-receivable', 'opening-balance'));
alter table accounting.verification drop constraint verification_object_type_check;
alter table accounting.verification add constraint verification_object_type_check
  check (object_type in ('invoice', 'credit-note', 'payment', 'payout', 'refund', 'claim', 'import'));

alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods', 'claims'));
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods', 'claims'));

-- migrate:down

delete from imports.mapping where part = 'claims';
delete from imports.file where part = 'claims';
alter table imports.mapping drop constraint mapping_part_check;
alter table imports.mapping add constraint mapping_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods'));
alter table imports.file drop constraint file_part_check;
alter table imports.file add constraint file_part_check check (part in ('parties', 'animals', 'policies', 'payers', 'claim-history', 'limits', 'deductible-periods'));

-- Opening entries cannot be expressed in the earlier schema.
delete from accounting.verification_line where verification_id in (select verification_id from accounting.verification where object_type = 'import');
delete from accounting.verification where object_type = 'import';
alter table accounting.verification drop constraint verification_object_type_check;
alter table accounting.verification add constraint verification_object_type_check
  check (object_type in ('invoice', 'credit-note', 'payment', 'payout', 'refund', 'claim'));
alter table accounting.verification_line drop constraint verification_line_account_check;
alter table accounting.verification_line add constraint verification_line_account_check
  check (account in ('bank', 'premium-receivable', 'premium-income', 'premium-tax', 'installment-fees', 'unmatched-payments',
                     'customer-losses', 'claims-cost', 'claims-payable', 'refunds-payable', 'recoveries-receivable'));

-- Imported claims cannot be expressed in the earlier schema: they keep the channel customer.
alter table claims.claim drop constraint claim_imported;
drop index claims.claim_imported_no;
alter table claims.claim drop column basis_complete_from;
alter table claims.claim drop column imported_claim_no;
alter table claims.claim drop column imported_from;
update claims.claim set channel = 'customer' where channel = 'import';
alter table claims.claim drop constraint claim_channel_check;
alter table claims.claim add constraint claim_channel_check check (channel in ('clinic_direct', 'customer'));
