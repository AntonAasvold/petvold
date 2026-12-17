/**
 * The facts a tariff and its price terms read (ADR 0045), so a channel knows
 * what to ask for. Either model of each: a v1 is read as the v2 it converts
 * to, which reads the same facts. Pure.
 */
import { conditionFacts } from './conditions.ts';
import type { PriceTermsContent, TariffContent } from './index.ts';
import { isPriceTermsV2, priceTermsV2From, type PriceTermsV2Content } from './price-terms-v2.ts';
import { isTariffV2, tariffV2Facts, tariffV2From, type TariffV2Content } from './tariff-v2.ts';

/** Every fact the tariff and the price terms read, the tariff's first, each once. */
export function pricedFacts(tariff: TariffContent | TariffV2Content, terms?: PriceTermsContent | PriceTermsV2Content): string[] {
  const t = isTariffV2(tariff) ? tariff : tariffV2From(tariff);
  const out = tariffV2Facts(t);
  const add = (key: string) => {
    if (!out.includes(key)) out.push(key);
  };
  if (terms) {
    const v2: PriceTermsV2Content = isPriceTermsV2(terms) ? terms : priceTermsV2From(terms);
    for (const r of v2.rules) if (r.when) conditionFacts(r.when).forEach(add);
  }
  return out;
}
