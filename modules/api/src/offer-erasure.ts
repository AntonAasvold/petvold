/**
 * Erasing an offer's personal data (ADR 0047 §6, O5). The offer is in the
 * policies module and its PDF in the documents module; this composes them, as
 * neither reads the other (ADR 0001).
 */
import type { ErasureHook, OfferRetention } from '@petvold/parties';
import type { Offer, OfferErasureBasis, PolicyService } from '@petvold/policies';
import type { DocumentService } from '@petvold/documents';

type Deps = { policies: Pick<PolicyService, 'eraseOffer' | 'offersDueForErasure' | 'listOffers'>; documents: () => Pick<DocumentService, 'eraseOfferDocuments'> };

/** The PDF first: if the offer is not erased after it, the next run or request finds it again. */
export async function eraseOfferWithDocuments(d: Deps, offerId: string, input: { basis: OfferErasureBasis; reason: string }, by: string): Promise<Offer> {
  await d.documents().eraseOfferDocuments(offerId);
  return d.policies.eraseOffer(offerId, input, by);
}

/** For the retention run: offers that were not accepted, `days` after their last valid day. */
export function offerRetention(d: Deps): OfferRetention {
  return {
    async eraseOffers({ markets, days, dryRun, settingsVersion }, by) {
      const due = await d.policies.offersDueForErasure(markets, days);
      for (const { offer, retainedUntil } of due) {
        if (dryRun) continue;
        const reason = `Retention of ${days(offer.market)} days after ${offer.validUntil} ended ${retainedUntil} (settings version ${settingsVersion})`;
        await eraseOfferWithDocuments(d, offer.id, { basis: 'retention', reason }, by);
      }
      return due.map(({ offer, retainedUntil }) => ({ offerId: offer.id, market: offer.market, retainedUntil }));
    },
  };
}

/** A customer's offers go with the customer (ADR 0028), accepted ones too: they followed the customer's retention. */
export function offerErasureHook(d: Deps): ErasureHook {
  return {
    name: 'offers',
    blocker: async () => null,
    async erase(partyId) {
      for (const o of await d.policies.listOffers({ partyId, erased: false })) {
        await eraseOfferWithDocuments(d, o.id, { basis: 'party-anonymized', reason: `Party ${partyId} anonymized` }, 'parties.erasure');
      }
    },
  };
}
