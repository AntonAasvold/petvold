-- migrate:up

-- An offer as a notice (ADR 0047, O3). The recipient is a party, or the person
-- the offer was made to: then the notice has the offer and no party, and the
-- document system reads the name and email address from the offer. The notice
-- itself holds no name or address, so erasing the offer is enough (O5).
alter table communications.notice drop constraint notice_type_check;
alter table communications.notice add constraint notice_type_check
  check (type in ('policy-confirmation', 'renewal-notice', 'insurer-termination', 'cancellation-confirmation', 'application-declined', 'transfer-offer',
                  'claim-decision', 'claim-information-request', 'claim-information-reminder', 'claim-information-expired', 'invoice', 'payment-reminder',
                  'credit-note', 'offer'));
alter table communications.notice
  alter column recipient_party_id drop not null,
  add column offer_id text check (offer_id ~ '^ofr_[A-Za-z0-9]+$'),
  add constraint notice_recipient check (recipient_party_id is not null or offer_id is not null),
  drop constraint notice_check,
  add constraint notice_subject check (policy_id is not null or application_id is not null or invoice_id is not null or offer_id is not null);

create index notice_offer on communications.notice (offer_id) where offer_id is not null;

-- migrate:down

delete from communications.outbox where notice_id in (select notice_id from communications.notice where type = 'offer' or offer_id is not null);
delete from communications.delivery where notice_id in (select notice_id from communications.notice where type = 'offer' or offer_id is not null);
delete from communications.notice_document where notice_id in (select notice_id from communications.notice where type = 'offer' or offer_id is not null);
delete from communications.notice where type = 'offer' or offer_id is not null;
drop index communications.notice_offer;
alter table communications.notice
  drop constraint notice_recipient,
  drop constraint notice_subject,
  drop column offer_id,
  add constraint notice_check check (policy_id is not null or application_id is not null or invoice_id is not null),
  alter column recipient_party_id set not null;
alter table communications.notice drop constraint notice_type_check;
alter table communications.notice add constraint notice_type_check
  check (type in ('policy-confirmation', 'renewal-notice', 'insurer-termination', 'cancellation-confirmation', 'application-declined', 'transfer-offer',
                  'claim-decision', 'claim-information-request', 'claim-information-reminder', 'claim-information-expired', 'invoice', 'payment-reminder',
                  'credit-note'));
