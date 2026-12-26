import type { Offer } from '@aivilization/commerce';
import type { WorldProjection } from './projection';
import type { PassersByServedPayload } from './events';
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
 * not. A counter's goods are on its shelf; goods laid out on a stall are still in the seller's stock,
 * and what is not there cannot be sold.
 */
export function goodsOnSaleHere(w: WorldProjection, offer: Offer): number {
  if (!offer.active || offer.kind !== 'goods' || offer.placeId === undefined) return 0;
  if (offer.counter === true) return offer.shelf ?? 0;
  if (offer.servedOnSite === true || (offer.deliveryMode ?? 'in-person') !== 'in-person') return 0;
  const held = holderOf(w, offer)?.inventory[offer.commodity] ?? 0;
  return Math.max(0, Math.floor(Math.min(offer.maxQuantity, held)));
}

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

/** What is left on sale while several buyers are served one after another. */
export function goodsLeftOnSale(w: WorldProjection) {
  const sold = new Map<string, number>();
  /** Two stall offers of one seller's same good draw on one stock. */
  const stock = (offer: Offer) =>
    `${offer.sellerAccount?.id ?? offer.sellerId}\n${offer.commodity}`;
  const soldOf = (key: string) => sold.get(key) ?? 0;
  return {
    left: (offer: Offer): number => {
      const open = goodsOnSaleHere(w, offer) - soldOf(offer.id);
      if (offer.counter === true || open <= 0) return Math.max(0, open);
      const held = holderOf(w, offer)?.inventory[offer.commodity] ?? 0;
      return Math.max(0, Math.min(open, Math.floor(held - soldOf(stock(offer)))));
    },
    takeOne: (offer: Offer): void => {
      sold.set(offer.id, soldOf(offer.id) + 1);
      if (offer.counter !== true) sold.set(stock(offer), soldOf(stock(offer)) + 1);
    },
  };
}

/** The town with what was bought gone from its shelves and stalls, for whoever comes next. */
export function withoutSold(
  w: WorldProjection,
  servings: readonly { readonly offerId: string; readonly quantity: number }[],
): WorldProjection {
  const commerce = w.residentCommerce;
  if (commerce === undefined || servings.length === 0) return w;
  const offers = { ...commerce.offers };
  for (const { offerId, quantity } of servings) {
    const offer = offers[offerId]!;
    offers[offerId] =
      offer.counter === true
        ? { ...offer, shelf: (offer.shelf ?? 0) - quantity }
        : { ...offer, maxQuantity: offer.maxQuantity - quantity };
  }
  return { ...w, residentCommerce: { ...commerce, offers } };
}
