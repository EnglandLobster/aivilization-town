/**
 * Orders from other towns that wait at a counter of this one for the lorry they go with: paid for,
 * and first come, first served. What the shelf has, and what comes onto it, is theirs before it is
 * anybody's who stands there.
 */
import type { InterTownOrder } from '@aivilization/commerce';
import type { WorldProjection } from './projection';

export type WaitingOrder = InterTownOrder & {
  readonly side: 'buyer' | 'seller';
  /** Seller's side: when it came. */
  readonly takenAt?: number;
};
type WithOrders = WorldProjection & {
  readonly interTownTrade?: { readonly orders: Readonly<Record<string, WaitingOrder>> };
};

const byCounter = new WeakMap<object, ReadonlyMap<string, readonly WaitingOrder[]>>();

/** Those at one counter, the first that came first. */
export function waitingAt(projection: WorldProjection, offerId: string): readonly WaitingOrder[] {
  const orders = (projection as WithOrders).interTownTrade?.orders;
  if (orders === undefined) return [];
  let waiting = byCounter.get(orders);
  if (waiting === undefined) {
    const found = new Map<string, WaitingOrder[]>();
    for (const one of Object.values(orders))
      if (one.side === 'seller' && one.status === 'ordered' && one.offerId !== undefined)
        found.set(one.offerId, [...(found.get(one.offerId) ?? []), one]);
    for (const list of found.values())
      list.sort((a, b) => (a.takenAt ?? 0) - (b.takenAt ?? 0) || (a.orderId < b.orderId ? -1 : 1));
    waiting = found;
    byCounter.set(orders, waiting);
  }
  return waiting.get(offerId) ?? [];
}

/** How many of a counter's goods are paid for from elsewhere already. */
export const spokenFor = (projection: WorldProjection, offerId: string): number =>
  waitingAt(projection, offerId).reduce((sum, { quantity }) => sum + quantity, 0);
