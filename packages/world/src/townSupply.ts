import type { Order } from '@aivilization/commerce';
import {
  FULL_SUPPORT,
  PORT_DAY_MS,
  portTradeOn,
  reviewSupport,
  type GoodSupport,
  type OutsidePort,
  type SupplyDay,
} from '@aivilization/economy';
import { firmBookOf, lastClosedDay } from './firmBooks';
import { readEnterpriseRestockAlerts } from './handlers/enterprise';
import type { WorldProjection } from './projection';

const add = (sums: Map<string, number>, good: string, quantity: number) =>
  sums.set(good, (sums.get(good) ?? 0) + quantity);

const NOT_TAKEN: ReadonlySet<Order['status']> = new Set(['cancelled', 'refunded']);

/**
 * What the town made of its own goods on a closed day and who took them, from the committed books,
 * orders and restock alerts. Only goods somebody here makes, or another town sent, are in it.
 */
export function townSupplyOn(
  w: WorldProjection,
  port: OutsidePort,
  day: number,
): ReadonlyMap<string, SupplyDay> {
  const from = day * PORT_DAY_MS;
  const to = from + PORT_DAY_MS;
  const goods = new Set(Object.keys(port.book.support));
  const made = new Map<string, number>();
  /** By firm, the goods it is a maker of. */
  const makers = new Map<string, readonly string[]>();
  for (const firmId of Object.keys(w.enterprises)) {
    const book = firmBookOf(w, firmId);
    const closed = lastClosedDay(book);
    if (book === undefined || closed?.closedAt !== to) continue;
    makers.set(firmId, book.makes);
    for (const [good, quantity] of Object.entries(closed.made)) add(made, good, quantity);
    for (const good of book.makes) goods.add(good);
  }
  const taken = new Map<string, number>();
  for (const order of Object.values(w.residentCommerce?.orders ?? {}))
    if (order.kind === 'goods' && order.at >= from && order.at < to && !NOT_TAKEN.has(order.status))
      add(taken, order.commodity, order.quantity);
  const failed = new Set<string>();
  for (const alert of Object.values(readEnterpriseRestockAlerts(w))) {
    if (alert.at < from || alert.at >= to || alert.reason === 'price-band-clamped') continue;
    // A shop that asks less than the good costs could have it: that is its price, not a want.
    if (alert.reason === 'no-margin') continue;
    if (alert.reason !== 'cash-reserve') failed.add(alert.commodity);
    // A maker without the money for its material: none of its goods can be counted on.
    else for (const good of makers.get(alert.enterpriseId) ?? []) failed.add(good);
  }
  const trade = port.book.days.find((one) => one.day === day)?.goods ?? {};
  for (const good of Object.keys(trade)) if ((trade[good]?.fromTowns ?? 0) > 0) goods.add(good);
  /**
   * What can still be had: on the counters, or behind them at whoever makes it. What another firm
   * bought for itself is no supply, unless nobody here makes the good and that is all there is.
   */
  const left = new Map<string, number>();
  for (const good of goods) {
    const here = [...makers].filter(([, makes]) => makes.includes(good)).map(([id]) => id);
    for (const firmId of here.length > 0 ? here : Object.keys(w.enterprises))
      add(left, good, w.enterprises[firmId]!.inventory[good] ?? 0);
  }
  for (const offer of Object.values(w.residentCommerce?.offers ?? {}))
    if (offer.active) add(left, offer.commodity, offer.shelf ?? 0);
  return new Map(
    [...goods].sort().map((good) => {
      const {
        import: imported = 0,
        fromTowns = 0,
        toTowns = 0,
      } = portTradeOn(port.book, day, good);
      const supplied = (made.get(good) ?? 0) + fromTowns;
      return [
        good,
        {
          supplied,
          taken: (taken.get(good) ?? 0) + fromTowns + toTowns,
          imported,
          failed: failed.has(good) || (supplied === 0 && (left.get(good) ?? 0) < 1),
        },
      ];
    }),
  );
}

/** How much of the outside's extra help each good still has after a closed day. */
export function supportAfterDay(
  w: WorldProjection,
  port: OutsidePort,
  day: number,
): Readonly<Record<string, GoodSupport>> {
  return Object.fromEntries(
    [...townSupplyOn(w, port, day)].map(([good, supply]) => [
      good,
      reviewSupport(port.book.support[good] ?? FULL_SUPPORT, supply, port.terms.weaning),
    ]),
  );
}
