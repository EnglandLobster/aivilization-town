import { expect, test } from 'vitest';
import {
  COUNTER_POLICY,
  ORDER_SETTLEMENT_POLICY,
  applyCommerceEvent,
  emptyCommerceState,
  type CommerceCommand,
  type CommercePorts,
  type CommerceState,
  type Offer,
} from './model';
import { MARKET_STREET_POLICY } from './marketStreet';
import { decideCommerce } from './aggregate';

function harness() {
  let state: CommerceState = emptyCommerceState(
    undefined,
    MARKET_STREET_POLICY,
    ORDER_SETTLEMENT_POLICY,
    { counter: COUNTER_POLICY },
  );
  const balances: Record<string, number> = { seller: 0, buyer: 100_000 };
  const stocks: Record<string, number> = { seller: 50, buyer: 0 };
  const ports: CommercePorts = {
    exists: (id) => Object.hasOwn(balances, id),
    balance: (id) => balances[id] ?? 0,
    stock: (id) => stocks[id] ?? 0,
    coLocated: () => true,
    isAt: (_id, placeId) => placeId === 'shop',
    placeOfSale: () => undefined,
    commodityExists: () => true,
  };
  const call = (actor: string, command: CommerceCommand) => {
    const decision = decideCommerce(state, actor, 1_000, command, ports, 'tx-test');
    if (!decision.accepted) return decision;
    for (const transaction of decision.transactions) {
      expect(transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
      for (const entry of transaction.entries) {
        if (entry.account.sector === 'agent') {
          const id = entry.account.accountId.slice('agent:'.length);
          balances[id] = (balances[id] ?? 0) + entry.amount;
        }
      }
    }
    for (const transfer of decision.stockTransfers) {
      const move = (id: string, sign: number) => {
        stocks[id] = (stocks[id] ?? 0) + sign * transfer.quantity;
      };
      if (transfer.from !== 'escrow') move(transfer.from, -1);
      if (transfer.to !== 'escrow') move(transfer.to, 1);
    }
    state = decision.events.reduce(applyCommerceEvent, state);
    return decision;
  };
  return { call, balances, stocks, state: () => state };
}

test('restocking a counter keeps the offer terms and the whole shelf can still be bought', () => {
  const h = harness();
  const published = h.call('seller', {
    type: 'offers.publish',
    id: 'counter-1',
    kind: 'goods',
    commodity: 'Apple',
    description: 'apples',
    unitPrice: 100,
    maxQuantity: 5,
    counter: true,
    shelf: 5,
    placeId: 'shop',
  });
  expect(published.accepted).toBe(true);
  const restocked = h.call('seller', {
    type: 'offers.restock',
    id: 'counter-1',
    quantity: 20,
  });
  expect(restocked.accepted).toBe(true);
  const offer = h.state().offers['counter-1']!;
  expect(offer.shelf).toBe(25);
  expect(offer.maxQuantity).toBe(5);
  const bought = h.call('buyer', {
    type: 'orders.buy-now',
    id: 'order-1',
    offerId: 'counter-1',
    offerRevision: offer.revision,
    quantity: 25,
  });
  expect(bought.accepted).toBe(true);
  expect(h.state().offers['counter-1']!.shelf).toBe(0);
  expect(h.stocks.buyer).toBe(25);
  expect(h.balances.buyer).toBe(100_000 - 25 * 100);
  expect(h.balances.seller).toBe(25 * 100);
});

test('a counter offer with stale maxQuantity below its shelf can still sell the whole shelf', () => {
  const h = harness();
  const stale: Offer = {
    id: 'legacy-counter',
    sellerId: 'seller',
    kind: 'goods',
    deliveryMode: 'in-person',
    commodity: 'Apple',
    description: 'apples',
    unitPrice: 100,
    maxQuantity: 5,
    revision: 1,
    active: true,
    at: 100,
    placeId: 'shop',
    counter: true,
    shelf: 25,
  };
  // Seed the legacy state through the public event application path.
  const seeded = applyCommerceEvent(h.state(), { type: 'OfferChanged', offer: stale });
  const ports: CommercePorts = {
    exists: (id) => id === 'seller' || id === 'buyer',
    balance: (id) => (id === 'buyer' ? 100_000 : 0),
    stock: () => 0,
    coLocated: () => true,
    isAt: (_id, placeId) => placeId === 'shop',
    placeOfSale: () => undefined,
    commodityExists: () => true,
  };
  const bought = decideCommerce(
    seeded,
    'buyer',
    1_000,
    {
      type: 'orders.buy-now',
      id: 'order-legacy',
      offerId: 'legacy-counter',
      offerRevision: 1,
      quantity: 25,
    },
    ports,
    'tx-legacy',
  );
  expect(bought.accepted).toBe(true);
  if (!bought.accepted) throw new Error(bought.reason);
  const next = bought.events.reduce(applyCommerceEvent, seeded);
  expect(next.offers['legacy-counter']!.shelf).toBe(0);
});
