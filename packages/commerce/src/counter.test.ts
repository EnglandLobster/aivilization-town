import { expect, test } from 'vitest';
import {
  COUNTER_POLICY,
  applyCommerceEvent,
  commerceEscrowBalance,
  commerceEscrowStock,
  emptyCommerceState,
  type CommerceCommand,
  type CommercePorts,
  type CommerceState,
} from './model';
import { MARKET_STREET_POLICY } from './marketStreet';
import { decideCommerce } from './aggregate';

/**
 * commerce-counter-v1 at the domain boundary: a shelf is real stock in commerce escrow, a buyer at
 * the place takes it and pays in one step, restocks keep the terms revision, and a withdrawal takes
 * the shelf back. Scripted evidence on a small in-memory world.
 */
function harness(over: { shop?: boolean; sellerAtShop?: boolean; buyerAtShop?: boolean } = {}) {
  let s: CommerceState = emptyCommerceState(undefined, MARKET_STREET_POLICY, undefined, {
    counter: COUNTER_POLICY,
  });
  const balances: Record<string, number> = { seller: 100, buyer: 100, buyer2: 100 };
  const stocks: Record<string, number> = { seller: 10, buyer: 0, buyer2: 0 };
  const shop = over.shop ?? true;
  const sellerAt = over.sellerAtShop ?? true;
  const buyerAt = over.buyerAtShop ?? true;
  const ports: CommercePorts = {
    exists: (id) => Object.hasOwn(balances, id),
    balance: (id) => balances[id] ?? 0,
    stock: (id, item) => stocks[`${id}:${item}`] ?? (id === 'seller' ? (stocks.seller ?? 0) : 0),
    coLocated: () => true,
    commodityExists: () => true,
    placeOfSale: () => undefined,
    isAt: (id, placeId) =>
      placeId === 'shop' && (id === 'seller' ? sellerAt : id.startsWith('buyer') ? buyerAt : shop),
  };
  const call = (actor: string, c: CommerceCommand) => {
    const d = decideCommerce(s, actor, 0, c, ports, 'tx');
    if (d.accepted) {
      for (const t of d.transactions) {
        expect(t.entries.reduce((n, e) => n + e.amount, 0)).toBe(0);
        for (const e of t.entries) {
          if (e.account.sector === 'agent') {
            const id = e.account.accountId.slice('agent:'.length);
            balances[id] = balances[id]! + e.amount;
          }
        }
      }
      for (const t of d.stockTransfers) {
        const move = (id: string, sign: number) => {
          if (id === 'escrow') return;
          stocks[id] = (stocks[id] ?? 0) + sign * t.quantity;
        };
        move(t.from, -1);
        move(t.to, 1);
      }
      s = d.events.reduce(applyCommerceEvent, s);
    }
    return d;
  };
  const publish = (over: Partial<Extract<CommerceCommand, { type: 'offers.publish' }>> = {}) =>
    call('seller', {
      type: 'offers.publish',
      id: 'counter',
      kind: 'goods',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 10,
      maxQuantity: 5,
      placeId: 'shop',
      counter: true,
      shelf: 4,
      ...over,
    });
  const buy = (actor: string, quantity: number, offerRevision = 1, id = `order-${actor}`) =>
    call(actor, { type: 'orders.buy-now', id, offerId: 'counter', offerRevision, quantity });
  return { call, publish, buy, s: () => s, balances, stocks };
}

test('C-T7: a counter sale is one step, from real shelf stock, and survives two buyers on one revision', () => {
  const h = harness();
  expect(h.publish().accepted).toBe(true);
  expect(h.s().offers.counter).toMatchObject({ active: true, counter: true, shelf: 4 });
  expect(h.stocks.seller).toBe(6);
  expect(commerceEscrowStock(h.s())).toEqual({ Apple: 4 });

  const first = h.buy('buyer', 2);
  expect(first.accepted).toBe(true);
  if (!first.accepted) throw Error(first.reason);
  expect(h.s().offers.counter).toMatchObject({ shelf: 2, revision: 1 });
  expect(h.s().orders['order-buyer']).toMatchObject({
    status: 'completed',
    counter: true,
    delivered: true,
    paid: 20,
    escrow: 0,
    stockHeld: 0,
    quantity: 2,
    sellerId: 'seller',
  });
  expect(h.balances.buyer).toBe(80);
  expect(h.balances.seller).toBe(120);
  expect(h.stocks.buyer).toBe(2);
  const second = h.buy('buyer2', 1, 1);
  expect(second.accepted).toBe(true);
  expect(h.s().offers.counter).toMatchObject({ shelf: 1, revision: 1 });
  expect(h.balances.seller).toBe(130);
  expect(commerceEscrowBalance(h.s())).toBe(0);
});

test('C-T7: every counter refusal says what to fix', () => {
  const atPlace = harness({ sellerAtShop: false });
  expect(atPlace.publish()).toMatchObject({
    accepted: false,
    reason: 'counter-publisher-must-be-at:shop',
  });
  const badShelf = harness();
  expect(badShelf.publish({ shelf: 0 })).toMatchObject({
    accepted: false,
    reason: 'counter-shelf-invalid',
  });
  const notAt = harness({ buyerAtShop: false });
  notAt.publish();
  expect(notAt.buy('buyer', 1)).toMatchObject({
    accepted: false,
    reason: 'counter-buyer-must-be-at:shop',
  });
  const empty = harness();
  empty.publish({ shelf: 1 });
  empty.buy('buyer', 1);
  expect(empty.buy('buyer2', 1, 1, 'later')).toMatchObject({
    accepted: false,
    reason: 'counter-shelf-empty',
  });
  const overShelf = harness();
  overShelf.publish({ shelf: 2, maxQuantity: 5 });
  expect(overShelf.buy('buyer', 3)).toMatchObject({
    accepted: false,
    reason: 'counter-shelf-empty',
  });
  const tooDear = harness();
  tooDear.publish({ shelf: 2, unitPrice: 600_000, maxQuantity: 2 });
  expect(tooDear.buy('buyer', 2)).toMatchObject({
    accepted: false,
    reason: 'order-total-limit',
  });
  const poor = harness();
  poor.balances.buyer = 5;
  poor.publish({ shelf: 2 });
  expect(poor.buy('buyer', 1)).toMatchObject({
    accepted: false,
    reason: 'insufficient-balance',
  });
  const wrongKind = harness();
  expect(wrongKind.publish({ kind: 'service', commodity: 'service' })).toMatchObject({
    accepted: false,
    reason: 'counter-needs-place-and-goods',
  });
});

test('a shelf without counter: true is refused, not dropped', () => {
  // commerce-counter-v1: shelf is real escrowed stock; a publish that names it but is not a counter
  // offer must not quietly become a plain offer with the shelf forgotten.
  const plain = harness();
  expect(
    plain.call('seller', {
      type: 'offers.publish',
      id: 'plain',
      kind: 'goods',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 10,
      maxQuantity: 5,
      placeId: 'shop',
      deliveryMode: 'in-person',
      shelf: 4,
    }),
  ).toMatchObject({ accepted: false, reason: 'counter-required-for-shelf' });
  expect(plain.stocks.seller).toBe(10);
  expect(plain.s().offers.plain).toBeUndefined();
  const off = harness();
  expect(
    off.call('seller', {
      type: 'offers.publish',
      id: 'off',
      kind: 'goods',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 10,
      maxQuantity: 5,
      placeId: 'shop',
      deliveryMode: 'in-person',
      counter: false,
      shelf: 4,
    }),
  ).toMatchObject({ accepted: false, reason: 'counter-required-for-shelf' });
  expect(off.stocks.seller).toBe(10);
  expect(off.s().offers.off).toBeUndefined();
});

test('C-T8: restock and withdraw move real stock, keep the terms revision, and escrow includes shelves', () => {
  const h = harness();
  h.publish();
  const restock = h.call('seller', { type: 'offers.restock', id: 'counter', quantity: 2 });
  expect(restock.accepted).toBe(true);
  expect(h.s().offers.counter).toMatchObject({ shelf: 6, revision: 1 });
  expect(h.stocks.seller).toBe(4);
  expect(commerceEscrowStock(h.s())).toEqual({ Apple: 6 });
  const withdraw = h.call('seller', {
    type: 'offers.withdraw',
    id: 'counter',
    expectedRevision: 1,
  });
  expect(withdraw.accepted).toBe(true);
  expect(h.s().offers.counter).toMatchObject({ active: false, shelf: 0, revision: 2 });
  expect(h.stocks.seller).toBe(10);
  expect(commerceEscrowStock(h.s())).toEqual({});
  // A shelf-only change keeps the revision; any other change under the same revision is refused.
  expect(() =>
    applyCommerceEvent(h.s(), {
      type: 'OfferChanged',
      offer: { ...h.s().offers.counter!, unitPrice: 99 },
    }),
  ).toThrow('commerce-revision-gap');
});
