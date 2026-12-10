-- migrate:up

-- An offer's PDF (ADR 0047, O2): a document may belong to an offer, and a
-- customer's link to it may last until the offer's last day instead of at
-- most seven days. Both are set when the document is made and never change.
alter table documents.document
  add column owner_offer_id text check (owner_offer_id ~ '^ofr_[A-Za-z0-9]+$'),
  add column customer_links_until timestamptz,
  drop constraint document_check,
  add constraint document_owner check (owner_claim_id is not null or owner_policy_id is not null or owner_notice_id is not null or owner_offer_id is not null);

create index document_offer on documents.document (owner_offer_id) where owner_offer_id is not null;

-- migrate:down

delete from documents.link_access where link_id in (select l.id from documents.link l join documents.document d on d.id = l.document_id where d.owner_offer_id is not null);
delete from documents.link where document_id in (select id from documents.document where owner_offer_id is not null);
delete from documents.document where owner_offer_id is not null and owner_claim_id is null and owner_policy_id is null and owner_notice_id is null;
drop index documents.document_offer;
alter table documents.document
  drop constraint document_owner,
  drop column customer_links_until,
  drop column owner_offer_id,
  add constraint document_check check (owner_claim_id is not null or owner_policy_id is not null or owner_notice_id is not null);
