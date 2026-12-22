import { RefusedError } from '@aivilization/sim-core';
import { expect, test } from 'vitest';
import {
  COUNTER_POLICY,
  ORDER_SETTLEMENT_POLICY,
  applyCommerceEvent,
  emptyCommerceState,
  nextOfferWithRevision,
  sameOfferTerms,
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
  if (!bought.accepted) throw new RefusedError(bought.reason);
  const next = bought.events.reduce(applyCommerceEvent, seeded);
  expect(next.offers['legacy-counter']!.shelf).toBe(0);
});

test('orders.buy-now settles non-counter on-site offers atomically and holds remote offers in paid escrow', () => {
  let state: CommerceState = emptyCommerceState(
    undefined,
    MARKET_STREET_POLICY,
    ORDER_SETTLEMENT_POLICY,
    { counter: COUNTER_POLICY, enterpriseSellers: { version: 'commerce-enterprise-sellers-v1' } },
  );
  const balances: Record<string, number> = { seller: 0, buyer: 100_000 };
  const entBalances: Record<string, number> = { buyerFirm: 50_000, sellerFirm: 0 };
  const stocks: Record<string, number> = { seller: 40, buyer: 0 };
  const entStocks: Record<string, number> = { buyerFirm: 0, sellerFirm: 50 };
  const locations: Record<string, string> = { seller: 'market', buyer: 'market' };
  const ports: CommercePorts = {
    exists: (id) => Object.hasOwn(balances, id),
    balance: (id) => balances[id] ?? 0,
    stock: (id) => stocks[id] ?? 0,
    coLocated: (a, b) => locations[a] === locations[b],
    isAt: (id, placeId) => locations[id] === placeId,
    placeOfSale: () => undefined,
    pickupPoint: (id) => id === 'station',
    commodityExists: () => true,
    enterprise: {
      exists: (id) => Object.hasOwn(entBalances, id),
      operational: () => true,
      mayAct: (actor, id) => (id === 'buyerFirm' ? actor === 'buyer' : actor === 'seller'),
      insider: (actor, id) => (id === 'buyerFirm' ? actor === 'buyer' : actor === 'seller'),
      balance: (id) => entBalances[id] ?? 0,
      stock: (id) => entStocks[id] ?? 0,
    },
  };
  let txSeq = 0;
  const call = (actor: string, command: CommerceCommand) => {
    txSeq += 1;
    const d = decideCommerce(state, actor, 1_000 + txSeq, command, ports, `tx-${txSeq}`);
    if (!d.accepted) return d;
    for (const tx of d.transactions) {
      expect(tx.entries.reduce((sum, e) => sum + e.amount, 0)).toBe(0);
      for (const e of tx.entries) {
        if (e.account.sector === 'agent') {
          const id = e.account.accountId.slice('agent:'.length);
          balances[id] = (balances[id] ?? 0) + e.amount;
        } else if (e.account.sector === 'enterprise') {
          const id = e.account.accountId.slice('enterprise:'.length);
          entBalances[id] = (entBalances[id] ?? 0) + e.amount;
        }
      }
    }
    for (const t of d.stockTransfers) {
      const move = (kind: 'enterprise' | undefined, id: string, sign: number) => {
        if (kind === 'enterprise') entStocks[id] = (entStocks[id] ?? 0) + sign * t.quantity;
        else stocks[id] = (stocks[id] ?? 0) + sign * t.quantity;
      };
      if (t.from !== 'escrow') move(t.fromKind, t.from, -1);
      if (t.to !== 'escrow') move(t.toKind, t.to, 1);
    }
    state = d.events.reduce(applyCommerceEvent, state);
    return d;
  };

  // 1. Stall offer (non-counter) bought while buyer stands at market -> immediate spot completion
  expect(
    call('seller', {
      type: 'offers.publish',
      id: 'stall-offer',
      kind: 'goods',
      commodity: 'Apple',
      description: 'stall apples',
      unitPrice: 200,
      maxQuantity: 10,
      placeId: 'market',
    }).accepted,
  ).toBe(true);
  const spotBuy = call('buyer', {
    type: 'orders.buy-now',
    id: 'order-spot',
    offerId: 'stall-offer',
    offerRevision: 1,
    quantity: 4,
  });
  expect(spotBuy.accepted).toBe(true);
  expect(state.orders['order-spot']!.status).toBe('completed');
  expect(state.offers['stall-offer']!.maxQuantity).toBe(6);
  expect(stocks.buyer).toBe(4);
  expect(stocks.seller).toBe(36);
  expect(balances.buyer).toBe(100_000 - 800);
  expect(balances.seller).toBe(800);

  // 2. Remote B2B wholesale offer bought as buyerFirm -> straight to paid escrow -> deliver (no content) -> confirm
  expect(
    call('seller', {
      type: 'offers.publish',
      id: 'wholesale-flour',
      kind: 'goods',
      commodity: 'Flour',
      description: 'wholesale flour',
      unitPrice: 100,
      maxQuantity: 30,
      asEnterpriseId: 'sellerFirm',
      placeId: 'market',
    }).accepted,
  ).toBe(true);
  locations.buyer = 'home'; // away from market
  const insufficient = call('buyer', {
    type: 'orders.buy-now',
    id: 'order-too-big',
    offerId: 'wholesale-flour',
    offerRevision: 1,
    quantity: 30,
    asEnterpriseId: 'buyerFirm',
  });
  expect(insufficient.accepted).toBe(true); // 3000 <= 50000
  expect(state.orders['order-too-big']!.status).toBe('paid');
  expect(state.orders['order-too-big']!.escrow).toBe(3_000);
  expect(state.orders['order-too-big']!.stockHeld).toBe(30);
  expect(entBalances.buyerFirm).toBe(47_000);
  expect(entStocks.sellerFirm).toBe(20);
  expect(state.offers['wholesale-flour']!.active).toBe(false);

  // Deliver once buyer returns (with omitted content -> clean default receipt)
  locations.buyer = 'market';
  const delivered = call('seller', {
    type: 'orders.deliver',
    id: 'order-too-big',
    expectedRevision: 1,
  });
  expect(delivered.accepted).toBe(true);
  expect(state.orders['order-too-big']!.status).toBe('delivered');
  expect(entStocks.buyerFirm).toBe(30);

  const confirmed = call('buyer', {
    type: 'orders.confirm',
    id: 'order-too-big',
    expectedRevision: 2,
  });
  expect(confirmed.accepted).toBe(true);
  expect(state.orders['order-too-big']!.status).toBe('completed');
  expect(entBalances.sellerFirm).toBe(3_000);

  // 3. Buyer cancel on paid enterprise escrow order returns cash to buyerFirm and stock to sellerFirm
  expect(
    call('seller', {
      type: 'offers.publish',
      id: 'wholesale-cancel',
      kind: 'goods',
      commodity: 'Flour',
      description: 'cancel test',
      unitPrice: 500,
      maxQuantity: 10,
      asEnterpriseId: 'sellerFirm',
      placeId: 'market',
    }).accepted,
  ).toBe(true);
  locations.buyer = 'home';
  expect(
    call('buyer', {
      type: 'orders.buy-now',
      id: 'order-cancel',
      offerId: 'wholesale-cancel',
      offerRevision: 1,
      quantity: 10,
      asEnterpriseId: 'buyerFirm',
    }).accepted,
  ).toBe(true);
  expect(entBalances.buyerFirm).toBe(42_000);
  expect(entStocks.sellerFirm).toBe(10);
  const cancelled = call('buyer', {
    type: 'orders.cancel',
    id: 'order-cancel',
    expectedRevision: 1,
  });
  expect(cancelled.accepted).toBe(true);
  expect(entBalances.buyerFirm).toBe(47_000);
  expect(entStocks.sellerFirm).toBe(20);

  // 4. Shipped offer delivers clean domain error (no CLI hint) on orders.deliver
  expect(
    call('seller', {
      type: 'offers.publish',
      id: 'shipped-apple',
      kind: 'goods',
      commodity: 'Apple',
      description: 'shipped',
      unitPrice: 100,
      maxQuantity: 5,
      deliveryMode: 'shipped',
    }).accepted,
  ).toBe(true);
  const shippedBuy = call('buyer', {
    type: 'orders.buy-now',
    id: 'order-shipped',
    offerId: 'shipped-apple',
    offerRevision: 1,
    quantity: 2,
    pickupPointId: 'station',
  });
  expect(shippedBuy.accepted).toBe(true);
  expect(state.orders['order-shipped']!.status).toBe('paid');
  const deliverShipped = call('seller', {
    type: 'orders.deliver',
    id: 'order-shipped',
    expectedRevision: 1,
  });
  expect(deliverShipped).toEqual({
    accepted: false,
    reason: 'shipped-order-requires-parcel',
  });

  // 5. Legacy non-ASCII offer ID already in state stays operable while new non-ASCII IDs remain rejected
  const legacyOffer: Offer = {
    id: 'auto-counter:grocery:日用品:1',
    sellerId: 'seller',
    kind: 'goods',
    deliveryMode: 'in-person',
    commodity: 'Apple',
    description: 'legacy',
    unitPrice: 100,
    maxQuantity: 5,
    revision: 1,
    active: true,
    at: 1,
    placeId: 'market',
    counter: true,
    shelf: 2,
  };
  state = applyCommerceEvent(state, { type: 'OfferChanged', offer: legacyOffer });
  const repricedLegacy = call('seller', {
    type: 'offers.reprice',
    id: 'auto-counter:grocery:日用品:1',
    expectedRevision: 1,
    unitPrice: 150,
  });
  expect(repricedLegacy.accepted).toBe(true);
  const newBadId = call('seller', {
    type: 'offers.publish',
    id: 'bad-id-中文',
    kind: 'goods',
    commodity: 'Apple',
    description: 'bad',
    unitPrice: 100,
    maxQuantity: 5,
  });
  expect(newBadId).toEqual({ accepted: false, reason: 'invalid-id' });
});

test('nextOfferWithRevision shares sameOfferTerms invariant with applyCommerceEvent', () => {
  const base: Offer = {
    id: 'auto-counter:tavern:酒水:1',
    sellerId: 'seller',
    sellerAccount: { kind: 'enterprise', id: 'tavern' },
    kind: 'goods',
    commodity: '酒水',
    description: '酒馆现货 酒水',
    unitPrice: 800,
    maxQuantity: 80,
    placeId: 'shop',
    deliveryMode: 'in-person',
    confirmationTimeoutMs: 86_400_000,
    counter: true,
    shelf: 60,
    revision: 1,
    active: true,
    at: 0,
  };
  const h = harness();
  let state = applyCommerceEvent(h.state(), { type: 'OfferChanged', offer: base });

  // Shelf-only restock keeps revision unchanged.
  const shelfOnly = nextOfferWithRevision(base, { shelf: 75 });
  expect(sameOfferTerms(base, shelfOnly)).toBe(true);
  expect(shelfOnly.revision).toBe(1);
  state = applyCommerceEvent(state, { type: 'OfferChanged', offer: shelfOnly });

  // Same unitPrice, maxQuantity expands (60 -> 100 > maxQ 80): revision advances by 1.
  const expanded = nextOfferWithRevision(shelfOnly, {
    unitPrice: 800,
    shelf: 100,
    maxQuantity: 100,
  });
  expect(sameOfferTerms(shelfOnly, expanded)).toBe(false);
  expect(expanded.revision).toBe(2);
  state = applyCommerceEvent(state, { type: 'OfferChanged', offer: expanded });

  // Combined price + maxQuantity change advances revision by exactly 1 (never +2).
  const repricedAndExpanded = nextOfferWithRevision(expanded, {
    unitPrice: 900,
    shelf: 120,
    maxQuantity: 120,
  });
  expect(repricedAndExpanded.revision).toBe(3);
  state = applyCommerceEvent(state, { type: 'OfferChanged', offer: repricedAndExpanded });

  // Applying a stale revision with changed maxQuantity still throws commerce-revision-gap.
  expect(() =>
    applyCommerceEvent(state, {
      type: 'OfferChanged',
      offer: { ...repricedAndExpanded, maxQuantity: 130 },
    }),
  ).toThrow('commerce-revision-gap');
});
