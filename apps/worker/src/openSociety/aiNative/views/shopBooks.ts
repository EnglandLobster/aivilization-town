/**
 * What whoever runs a firm reads of its trade: what was made, went and spoiled yesterday, how much is
 * kept, what it sold for beside its wages and purchases, and where the money lies. Facts only: whether it pays to go on is for them to say.
 */
import {
  batchesToKept,
  firmBookOf,
  firmSalesBetween,
  firmStockOf,
  goneToSomebody,
  keptOf,
  resolveFactoryLine,
  type WorldProjection,
} from '@aivilization/world';
import { ledgerMoneyViewsFor } from '../../ledger/ledger';
import type { OpenSocietyState } from '../../types';
import { nightCentsAt } from '../../settlement';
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

/**
 * What came in for its goods and what went out for them, day beside day: what it sold for against
 * the wages and the goods it bought; whatever else came in (capital, a deposit, a grant) stands
 * beside them. The week so far says what one good market day hides.
 */
function moneyByDay(state: OpenSocietyState, firm: Firm, today: number) {
  const account = `enterprise:${firm.enterpriseId}`;
  const moved = ledgerMoneyViewsFor(state, String(firm.ownerAgentId)).filter(
    ({ accountId }) => accountId === account,
  );
  const row = (when: string, from: number, to: number) => {
    const those = moved.filter(({ at }) => at >= from * DAY_MS && at < to * DAY_MS);
    const cents = (rows: typeof those) =>
      Math.round(rows.reduce((all, { amountCents }) => all + amountCents, 0));
    // What it gave back to a customer is a sale less, not a purchase.
    const isRefund = ({ reason }: (typeof those)[number]) => reason.includes('refund');
    const out = those.filter((one) => one.direction === 'out' && !isRefund(one));
    const back = those.filter((one) => one.direction === 'out' && isRefund(one));
    const sum = (rows: typeof out) => centsToYuan(cents(rows));
    const soldCents = firmSalesBetween(state.world, firm.enterpriseId, from, to);
    const inCents = cents(those.filter(({ direction }) => direction === 'in')) - cents(back);
    const isMain = (purpose: string) => purpose === 'wages' || purpose === 'goods';
    return {
      when,
      soldForYuan: centsToYuan(soldCents),
      otherReceivedYuan: centsToYuan(Math.max(0, inCents - soldCents)),
      wagesYuan: sum(out.filter(({ purpose }) => purpose === 'wages')),
      goodsBoughtYuan: sum(out.filter(({ purpose }) => purpose === 'goods')),
      otherPaidYuan: sum(out.filter(({ purpose }) => !isMain(purpose))),
    };
  };
  const from = Math.max(0, today - 6);
  return [
    row('今天', today, today + 1),
    ...(today === 0 ? [] : [row('昨天', today - 1, today)]),
    ...(today < 2 ? [] : [row(`最近 ${today - from + 1} 天`, from, today + 1)]),
  ];
}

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
  const nights = input.manifest.townDefinition?.gen2?.settlement?.trade.builders;
  const isInn =
    nights !== undefined &&
    firm.placeId !== undefined &&
    w.locations[firm.placeId]?.kind === 'residence';
  return {
    ...(isInn
      ? {
          bedANightYuan: centsToYuan(nightCentsAt(w, firm.placeId!, nights.usualNightCents)),
          bedNote: `工地上的外来工人按这个价来住空着的床，一晚超过 ${centsToYuan(nights.nightCents)} 元他们就不住。改价：set_shop_policy(service_name="住宿", service_price_yuan=<一晚多少>)`,
        }
      : {}),
    ...(goods.length === 0 ? {} : { goodsWeMake: goods }),
    money: moneyByDay(state, firm, day),
    stockWorthYuan: centsToYuan(Math.round(worth.reduce((sum, one) => sum + one.cents, 0))),
    mostWorthInStock: worth.slice(0, 5).map(({ commodity, quantity, cents }) => ({
      commodity,
      quantity,
      worthYuan: centsToYuan(Math.round(cents)),
    })),
  };
}
