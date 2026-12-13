/**
 * An offer as a PDF from Petvold's template `offer` (ADR 0047, O2). The data
 * holds what was offered and the product's documents with their checksums;
 * names (the recipient's, the animal's, the product's, the species' and the
 * breed's) are read now and never stored as data. A customer's link to the PDF
 * may last until the end of the offer's last day in its market.
 */
import { labelFor, type CatalogService, type ProductService } from '@petvold/catalog';
import { marketDayStart, marketLanguage, addDays } from '@petvold/common';
import { CommunicationsError, type CommunicationsService } from '@petvold/communications';
import type { DocumentService, StoredDocument } from '@petvold/documents';
import type { PartyService } from '@petvold/parties';
import { PolicyError, type Offer } from '@petvold/policies';

export interface OfferPdfDeps {
  documents: DocumentService;
  products: ProductService;
  catalog: CatalogService;
  parties: PartyService;
  communications: CommunicationsService;
  clock: { now(): string };
}

/** The template's data: what the offer says, without names. Pure. */
export function offerPdfData(o: Offer, productDocuments: { type: string; language: string; sha256: string; uri: string }[]): Record<string, unknown> {
  return {
    offerId: o.id,
    market: o.market,
    productVersion: o.productVersion,
    startDate: o.startDate,
    endDate: o.endDate,
    validUntil: o.validUntil,
    vetCare: o.vetCare,
    deductibleOption: o.deductibleOption,
    ...(o.life ? { life: { sum: o.life.sum } } : {}),
    ...(o.campaignCode ? { campaignCode: o.campaignCode } : {}),
    premium: o.premium,
    annualPremium: o.price.annualPremium,
    paymentInterval: o.paymentInterval,
    hasUnderwriting: o.hasUnderwriting,
    animal: { species: o.animal.species, ...(o.animal.breed ? { breed: o.animal.breed } : {}), birthDate: o.animal.birthDate },
    productDocuments,
  };
}

/** The end of the offer's last day in its market: a customer's link lasts until then, no longer. Pure. */
export const offerLinksUntil = (o: Pick<Offer, 'market' | 'validUntil'>): string => marketDayStart(o.market, addDays(o.validUntil, 1));

/** The recipient's name and language: the offer's, or the party's when it is a customer. */
async function recipientOf(d: OfferPdfDeps, o: Offer): Promise<{ name: string; language: string }> {
  if ('email' in o.recipient) return { name: o.recipient.name, language: o.recipient.language };
  if (!('partyId' in o.recipient)) return { name: '', language: o.recipient.language };
  const p = await d.parties.get(o.recipient.partyId).catch(() => null);
  const name = p ? (p.name ?? [p.givenName, p.familyName].filter(Boolean).join(' ')) : '';
  return { name, language: p?.language ?? marketLanguage(o.market) ?? 'en' };
}

/** Makes the offer's PDF. Throws the documents module's 'unavailable' without a renderer. */
export async function makeOfferPdf(d: OfferPdfDeps, o: Offer, by: string): Promise<StoredDocument> {
  if (o.erasure) throw new PolicyError('conflict', `Offer ${o.id} is erased; it has no PDF`);
  const { name, language } = await recipientOf(d, o);
  const [product, version] = o.productVersion.split('@');
  const pv = await d.products.get(product!, version!).catch(() => null);
  const all = pv?.content.documents ?? [];
  // The documents in the offer's language, else all of them, so none is left out.
  const inLanguage = all.filter((x) => x.language === language);
  const productDocuments = (inLanguage.length ? inLanguage : all).map((x) => ({ type: x.type, language: x.language, sha256: x.sha256, uri: x.uri }));
  const label = async (kind: string, code: string | undefined) =>
    code ? await d.catalog.getReference(kind, code).then((i) => labelFor(i.labels, language), () => undefined) : undefined;
  const [speciesName, breedName] = await Promise.all([label('species', o.animal.species), label('breed', o.animal.breed)]);
  const settings = await d.communications.settings().catch(() => null);
  const texts = settings?.markets[o.market]?.texts;
  const sender = texts?.[language]?.sender ?? texts?.[marketLanguage(o.market) ?? '']?.sender;
  const doc = await d.documents.generate(
    {
      template: 'offer',
      market: o.market,
      language,
      data: offerPdfData(o, productDocuments),
      context: {
        now: d.clock.now(),
        ...(name ? { recipient: { name, addressLines: [] } } : {}),
        ...(sender ? { sender } : {}),
        ...(o.animal.name ? { animalName: o.animal.name } : {}),
        ...(speciesName ? { speciesName } : {}),
        ...(breedName ? { breedName } : {}),
        ...(pv ? { productName: labelFor(pv.content.names, language) } : {}),
      },
      owner: { offerId: o.id },
      partyIds: 'partyId' in o.recipient ? [o.recipient.partyId] : [],
      customerLinksUntil: offerLinksUntil(o),
    },
    by,
  );
  // The offer's notice, if the relay made it before the PDF, sends this one (O3).
  for (const n of await d.communications.list({ offerId: o.id, type: 'offer' })) {
    if (n.document) continue;
    await d.communications.addDocument(n.id, { id: doc.id, sha256: doc.sha256 }, 'petvold').catch((e: unknown) => {
      if (!(e instanceof CommunicationsError && e.code === 'conflict')) throw e;
    });
  }
  return doc;
}
