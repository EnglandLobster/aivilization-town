/**
 * What whoever runs a firm reads of its goods: what was made, went and spoiled yesterday, how much
 * is kept, and where the money lies. Facts only: whether it pays to go on is for them to say.
 */
import {
  batchesToKept,
  firmBookOf,
  firmStockOf,
  goneToSomebody,
  keptOf,
  resolveFactoryLine,
  type WorldProjection,
} from '@aivilization/world';
import { periodEnterpriseSales, readCityLedgerFamily } from '../../city/cityState';
import type { OpenSocietyState } from '../../types';
import { centsToYuan } from '../selfHeal';
import { outsideAskCents } from '../sourcing';
import type { AiQueryInput } from './shared';

type Firm = WorldProjection['enterprises'][string];
const DAY_MS = 86_400_000;
const round = (value: number): number => Math.round(value * 100) / 100;

/** The goods a firm makes: its line's, and whatever else it made since yesterday. */
function goodsMade(w: WorldProjection, firm: Firm): readonly string[] {
  const book = firmBookOf(w, firm.enterpriseId);
  const line = resolveFactoryLine({ projection: w, enterprise: firm });
  return [
    ...new Set([
      ...(line?.kind === 'recipe' ? Object.keys(line.recipe.outputs) : []),
      ...Object.keys(book?.today.made ?? {}),
      ...Object.keys(book?.yesterday?.made ?? {}),
      ...Object.keys(book?.yesterday?.opened ?? {}),
    ]),
  ];
}

/** What it sold for, whoever bought: the same sum it is taxed on. */
const salesOn = (state: OpenSocietyState, enterpriseId: string, day: number): number =>
  periodEnterpriseSales(readCityLedgerFamily(state.w3?.families['cityLedger']), day, day + 1)[
    enterpriseId
  ] ?? 0;

export function shopBooks(input: AiQueryInput, firm: Firm) {
  const { state } = input;
  const w = state.world;
  const book = firmBookOf(w, firm.enterpriseId);
  const day = Math.floor(w.clock.now / DAY_MS);
  const goods = goodsMade(w, firm).map((commodity) => {
    const { warehouse, counter, underWay } = firmStockOf(w, firm, commodity);
    const closed = book?.yesterday;
    const kept = keptOf(firm, commodity);
    return {
      commodity,
      // A good that had no page yesterday: nothing is known of it, which is not nothing sold.
      ...(closed === undefined || closed.opened[commodity] === undefined
        ? {}
        : {
            madeYesterday: round(closed.made[commodity] ?? 0),
            soldOrTakenYesterday: round(goneToSomebody(closed, commodity)),
            spoiledYesterday: round(closed.spoiled[commodity] ?? 0),
          }),
      madeToday: round(book?.today.made[commodity] ?? 0),
      inStock: round(warehouse + counter),
      beingMade: round(underWay),
      targetStock: kept,
      stillToMake: batchesToKept(w, firm, { [commodity]: 1 }),
    };
  });
  // At what the port asks for it today; what the port does not know, at the shop's own price.
  const onCounters = Object.values(w.residentCommerce?.offers ?? {})
    .filter((offer) => offer.counter === true && offer.sellerAccount?.id === firm.enterpriseId)
    .map(({ commodity }) => commodity);
  const worth = [...new Set([...Object.keys(firm.inventory), ...onCounters])]
    .map((commodity) => {
      const { warehouse, counter } = firmStockOf(w, firm, commodity);
      const each =
        outsideAskCents(input, commodity) ??
        firm.operatingPolicy?.skus[commodity]?.retailPriceCents ??
        0;
      return {
        commodity,
        quantity: round(warehouse + counter),
        cents: (warehouse + counter) * each,
      };
    })
    .filter(({ cents }) => cents > 0)
    .sort((a, b) => b.cents - a.cents || a.commodity.localeCompare(b.commodity, 'zh'));
  return {
    ...(goods.length === 0 ? {} : { goodsWeMake: goods }),
    ...(day === 0
      ? {}
      : {
          salesYesterdayYuan: centsToYuan(salesOn(state, firm.enterpriseId, day - 1)),
        }),
    salesTodayYuan: centsToYuan(salesOn(state, firm.enterpriseId, day)),
    stockWorthYuan: centsToYuan(Math.round(worth.reduce((sum, one) => sum + one.cents, 0))),
    mostWorthInStock: worth.slice(0, 5).map(({ commodity, quantity, cents }) => ({
      commodity,
      quantity,
      worthYuan: centsToYuan(Math.round(cents)),
    })),
  };
}
