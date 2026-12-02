import { outsideQuote, type OutsideShock } from '@aivilization/economy';
import type { WorldProjection } from '@aivilization/world';

/** The one line a wake carries about the market (outside-market-trader-v1); the rest is pulled. */
export const OUTSIDE_MARKET_SIGNPOST =
  'town city observe --view market: outside bid/ask, outside events, recent prices of completed orders between residents';

const money = (value: number) => Math.round(value * 100) / 100;

function shockFact(shock: OutsideShock | undefined) {
  return shock
    ? {
        commodity: shock.commodity,
        referencePriceChange: `${shock.direction === 'up' ? '+' : '-'}${Math.round(shock.magnitude * 100)}%`,
        factor: shock.factor,
        since: shock.since,
        until: shock.until,
      }
    : null;
}

/**
 * outside-market-trader-v1 additions to `city observe --view market`: the outside's bid and ask
 * per good, its reference price (shifted while an outside event lasts), the active and the latest
 * ended outside event, and the public price record of completed resident orders. Facts only, in
 * fixed order (goods by name, records by time); no advice, no ranking. `section` names one good
 * (or `service`) to read its whole record, which may be empty. O(pools + record keys).
 */
export function outsideMarketView(w: WorldProjection, section: string | undefined) {
  const s = w.outsideTrader!;
  const p = s.policy;
  const records = s.townPrices;
  const quote = ([key, pool]: [string, (typeof w.marketPools)[string]]) => {
    const q = outsideQuote(pool, p);
    const ref = s.references[key];
    const factor = s.shock?.commodity === pool.commodity ? s.shock.factor : 1;
    return {
      commodity: pool.commodity,
      bid: money(q.bid),
      ask: money(q.ask),
      referencePrice: ref ? money((ref.currencyReserve * factor) / ref.commodityReserve) : null,
    };
  };
  if (section !== undefined && section !== '') {
    const entries = Object.hasOwn(records, section) ? records[section] : undefined;
    if (entries !== undefined)
      return {
        townPrices: {
          commodity: section,
          entries: [...entries].reverse(),
          limit: p.priceRecordLimit,
        },
      };
    // A good nobody has sold between residents yet: that is the fact, with the outside's quote.
    const quotes = Object.entries(w.marketPools)
      .filter(([, pool]) => pool.commodity === section)
      .map(quote);
    return {
      ...(quotes.length ? { outside: { quotes } } : {}),
      townPrices: {
        commodity: section,
        entries: [],
        limit: p.priceRecordLimit,
        note: `No completed order between residents for ${section} yet.${quotes.length ? '' : ' The outside does not trade it.'}`,
        recordedGoods: Object.keys(records).sort(),
      },
    };
  }
  return {
    outside: {
      policyVersion: p.version,
      halfSpread: p.halfSpread,
      dailyReversion: p.dailyReversion,
      nextDayAt: s.settledAt + p.intervalMs,
      quotes: Object.entries(w.marketPools)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(quote),
      event: shockFact(s.shock),
      lastEndedEvent: shockFact(s.lastShock),
      note: 'Bid is what the outside pays per unit, ask what it charges, before the price impact of the quantity. Each outside day its prices move part of the way back toward the reference price; an outside event shifts one good’s reference price between its since and until times.',
    },
    townPrices: {
      goods: Object.keys(records)
        .sort()
        .map((commodity) => {
          const entries = records[commodity]!;
          const latest = entries[entries.length - 1]!;
          return {
            commodity,
            latest: { unitPrice: latest.unitPrice, quantity: latest.quantity, at: latest.at },
            recorded: entries.length,
          };
        }),
      readWith: 'town city observe --view market --section GOOD (or service)',
      note: `Completed orders between residents: unit price actually paid, quantity, time; no names. The latest ${p.priceRecordLimit} per good are kept.`,
    },
  };
}
