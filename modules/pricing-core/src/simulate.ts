/**
 * Simulation of a tariff or price terms version against stored prices (ADR 0018, 0030).
 *
 * Each stored price is computed again from its stored input, with the version
 * tried in place of the one of the same kind it was priced with; the other
 * kind stays at the version the price had. Pure: nothing is stored or charged.
 * A fact the stored price did not read was not kept with it (ADR 0045), so the
 * version tried sees it as unknown.
 */
import { price, PricingError, type PriceInput, type PriceResult, type PriceTermsContent, type TariffContent, type TariffRef } from './index.ts';
import type { PriceTermsV2Content } from './price-terms-v2.ts';
import type { TariffV2Content } from './tariff-v2.ts';

type TariffLike = TariffContent | TariffV2Content;
type TermsLike = PriceTermsContent | PriceTermsV2Content;

/** A price stored on a term or a change of a term (ADR 0030). */
export interface StoredPrice {
  policyId: string;
  termNo: number;
  /** Omitted: the term's own price, not a change. */
  changeNo?: number;
  /** The day the price applies from: the term's start or the change's. */
  from: string;
  /** What the price was computed from, with the zone instead of the postal code. */
  input: PriceInput;
  result: PriceResult;
  /** The premium was set by hand; the computed one is in `result`. */
  manual?: boolean;
}

export interface SimulatedPrice {
  policyId: string;
  termNo: number;
  changeNo?: number;
  from: string;
  currency: string;
  /** The stored computed price and the version of the same kind it was priced with. */
  stored: { version: string; annualPremium: number; termPremium: number };
  /** Omitted when the version tried could not price it: see `problem`. */
  simulated?: { annualPremium: number; termPremium: number };
  problem?: string;
  /** simulated.annualPremium − stored.annualPremium; 0 when it could not be priced. */
  annualDelta: number;
  /** The premium charged was set by hand and would stay. */
  manual: boolean;
}

export interface PriceSimulationTotals {
  currency: string;
  prices: number;
  /** The yearly premiums of the prices that could be priced again, stored and simulated. */
  storedAnnual: number;
  simulatedAnnual: number;
}

export interface PriceSimulationResult {
  kind: 'prices';
  /** The version tried, as SERIES@VERSION. */
  rulesVersion: string;
  calculationModel: string;
  prices: number;
  changed: number;
  /** Prices the version could not compute, e.g. an age outside its table. */
  failed: number;
  /** Per currency, never added across currencies (ADR 0014). */
  totals: PriceSimulationTotals[];
  /** The prices that change or fail, at most 200. */
  items: SimulatedPrice[];
}

const MAX_ITEMS = 200;
const key = (r: Pick<TariffRef, 'series' | 'version'>) => `${r.series}@${r.version}`;

/**
 * Simulates `target`, a tariff or price terms version, against `stored`.
 * `versions` has the content of every other version the stored prices were
 * priced with, by SERIES@VERSION. A price of another series is skipped.
 */
export function simulatePrices(
  stored: ReadonlyArray<StoredPrice>,
  target: { kind: 'tariff' | 'price-terms'; series: string; version: number; calculationModel: string; content: TariffLike | TermsLike },
  versions: ReadonlyMap<string, TariffLike | TermsLike>,
): PriceSimulationResult {
  const mine = stored.filter((s) => (target.kind === 'tariff' ? s.result.tariff : s.result.priceTerms)?.series === target.series);
  const all: SimulatedPrice[] = mine.map((s) => {
    const own = (target.kind === 'tariff' ? s.result.tariff : s.result.priceTerms)!;
    const base = {
      policyId: s.policyId,
      termNo: s.termNo,
      ...(s.changeNo !== undefined ? { changeNo: s.changeNo } : {}),
      from: s.from,
      currency: s.result.currency,
      stored: { version: key(own), annualPremium: s.result.annualPremium, termPremium: s.result.termPremium },
      manual: !!s.manual,
    };
    try {
      const tariff = target.kind === 'tariff' ? (target.content as TariffLike) : (need(versions, s.result.tariff) as TariffLike);
      const terms =
        target.kind === 'price-terms' ? (target.content as TermsLike) : s.result.priceTerms ? (need(versions, s.result.priceTerms) as TermsLike) : undefined;
      const r = price({ content: tariff }, s.input, terms ? { content: terms } : undefined);
      if (r.currency !== s.result.currency) throw new PricingError(`The version prices in ${r.currency}, not ${s.result.currency}`);
      return {
        ...base,
        simulated: { annualPremium: r.annualPremium, termPremium: r.termPremium },
        annualDelta: r.annualPremium - s.result.annualPremium,
      };
    } catch (e) {
      if (!(e instanceof PricingError)) throw e;
      return { ...base, problem: e.message, annualDelta: 0 };
    }
  });
  const totals = new Map<string, PriceSimulationTotals>();
  for (const x of all) {
    const t = totals.get(x.currency) ?? { currency: x.currency, prices: 0, storedAnnual: 0, simulatedAnnual: 0 };
    t.prices += 1;
    if (x.simulated) {
      t.storedAnnual += x.stored.annualPremium;
      t.simulatedAnnual += x.simulated.annualPremium;
    }
    totals.set(x.currency, t);
  }
  const isChanged = (x: SimulatedPrice) => !!x.simulated && (x.simulated.annualPremium !== x.stored.annualPremium || x.simulated.termPremium !== x.stored.termPremium);
  const changed = all.filter(isChanged);
  const failed = all.filter((x) => !x.simulated);
  return {
    kind: 'prices',
    rulesVersion: key(target),
    calculationModel: target.calculationModel,
    prices: all.length,
    changed: changed.length,
    failed: failed.length,
    totals: [...totals.values()].sort((a, b) => (a.currency < b.currency ? -1 : 1)),
    items: [...failed, ...changed].slice(0, MAX_ITEMS),
  };
}

function need(versions: ReadonlyMap<string, TariffLike | TermsLike>, r: TariffRef | undefined): TariffLike | TermsLike {
  const c = r && versions.get(key(r));
  if (!c) throw new PricingError(`The version ${r ? key(r) : '(none)'} the price had is not known`);
  return c;
}
