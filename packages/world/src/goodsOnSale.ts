import type { Offer } from '@aivilization/commerce';
import type { WorldProjection } from './projection';
import type { PassersByServedPayload } from './events';
import { spokenFor } from './interTownWaiting';
import { OUTSIDER_FLOW_ACCOUNT } from './outsiderFlow';
import {
  createMoneyTransfer,
  economicAccount,
  roundCents,
  type EconomicAccount,
} from '@aivilization/economy';

/** Whose stock a stall's goods come out of. */
const holderOf = (w: WorldProjection, offer: Offer) =>
  offer.sellerAccount === undefined
    ? w.agents[offer.sellerId]
    : w.enterprises[offer.sellerAccount.id];

/**
 * How many units somebody standing at the offer's place can take home now, whether they live here or
 * not. A counter's goods are on its shelf, less what orders from other towns wait for there; goods
 * laid out on a stall are still in the seller's stock, and what is not there cannot be sold.
 */
export function goodsOnSaleHere(w: WorldProjection, offer: Offer): number {
  if (!isOnSaleHere(offer)) return 0;
  if (offer.counter === true) return Math.max(0, (offer.shelf ?? 0) - spokenFor(w, offer.id));
  const held = holderOf(w, offer)?.inventory[offer.commodity] ?? 0;
  return Math.max(0, Math.floor(Math.min(offer.maxQuantity, held)));
}

/** Whether it is sold to whoever stands there, as long as there is any. */
export const isOnSaleHere = (offer: Offer): boolean =>
  offer.active &&
  offer.kind === 'goods' &&
  offer.placeId !== undefined &&
  (offer.counter === true ||
    (offer.servedOnSite !== true && (offer.deliveryMode ?? 'in-person') === 'in-person'));

/** What people from outside bought of one offer, and their money for it. */
export function servingOf(
  offer: Offer,
  quantity: number,
  eventId: string,
  from: Pick<EconomicAccount, 'accountId'> & {
    readonly reason: string;
    readonly sector?: 'external' | 'public-service';
  } = {
    accountId: OUTSIDER_FLOW_ACCOUNT,
    reason: 'passers-by-purchase',
  },
): PassersByServedPayload['servings'][number] {
  const amount = roundCents(offer.unitPrice * quantity);
  return {
    offerId: offer.id,
    offerRevision: offer.revision,
    commodity: offer.commodity,
    quantity,
    unitPrice: offer.unitPrice,
    amount,
    transaction: createMoneyTransfer({
      transactionId: `${eventId}:${offer.id}`,
      reason: from.reason,
      from: { accountId: from.accountId, sector: from.sector ?? 'external' },
      to:
        offer.sellerAccount === undefined
          ? economicAccount('agent', offer.sellerId)
          : economicAccount('enterprise', offer.sellerAccount.id),
      amount,
    }),
  };
}

/**
 * What is left on sale while buyers are served one after another: the one reckoning of it, for
 * whoever decides who gets what (`goShopping`) and for the town that carries it out
 * (`soldToOutsiders`).
 */
export function goodsLeftOnSale(
  w: WorldProjection,
  /** For whom: whoever comes by, or, for a fact that says who has it, all that stands there. */
  whose: 'passers-by' | 'anybody' = 'passers-by',
) {
  const sold = new Map<string, number>();
  const stocked = new Map<string, number>();
  /** Two stall offers of one seller's same good draw on one stock. */
  const stock = (offer: Offer) =>
    `${offer.sellerAccount?.id ?? offer.sellerId}\n${offer.commodity}`;
  /** What the seller had when the first of them was looked at: a reducer writes the rest as it goes. */
  const heldAtFirst = (offer: Offer): number => {
    const key = stock(offer);
    const held = stocked.get(key) ?? holderOf(w, offer)?.inventory[offer.commodity] ?? 0;
    stocked.set(key, held);
    return held;
  };
  const soldOf = (key: string) => sold.get(key) ?? 0;
  return {
    left: (offer: Offer): number => {
      if (!isOnSaleHere(offer)) return 0;
      if (offer.counter === true) {
        const there = whose === 'anybody' ? (offer.shelf ?? 0) : goodsOnSaleHere(w, offer);
        return Math.max(0, there - soldOf(offer.id));
      }
      const open = Math.floor(offer.maxQuantity) - soldOf(offer.id);
      return Math.max(0, Math.min(open, Math.floor(heldAtFirst(offer) - soldOf(stock(offer)))));
    },
    take: (offer: Offer, quantity: number): void => {
      sold.set(offer.id, soldOf(offer.id) + quantity);
      if (offer.counter !== true) sold.set(stock(offer), soldOf(stock(offer)) + quantity);
    },
  };
}
