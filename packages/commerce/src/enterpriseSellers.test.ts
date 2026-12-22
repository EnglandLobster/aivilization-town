import { RefusedError } from '@aivilization/sim-core';
import { expect, test } from 'vitest';
import {
  ENTERPRISE_SELLERS_POLICY,
  ORDER_SETTLEMENT_POLICY,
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
import { decideOrderShipment } from './shipping';

/**
 * commerce-enterprise-sellers-v1 at the domain boundary: money and stock belong to the enterprise,
 * the publisher is a signature only, current authorization decides the seller side, and insiders
 * cannot buy. Scripted evidence on a small in-memory world.
 */
type EnterpriseFacts = {
  balance: number;
  stock: Record<string, number>;
  operational: boolean;
  operators: ReadonlySet<string>;
  insiders: ReadonlySet<string>;
};

function harness(over: { enterpriseSellers?: boolean } = {}) {
  let s: CommerceState = emptyCommerceState(
    undefined,
    MARKET_STREET_POLICY,
    ORDER_SETTLEMENT_POLICY,
    over.enterpriseSellers === false ? {} : { enterpriseSellers: ENTERPRISE_SELLERS_POLICY },
  );
  const balances: Record<string, number> = { pub: 50, buyer: 100, other: 100, successor: 0 };
  const stocks: Record<string, number> = { pub: 0, buyer: 0, other: 0 };
  const enterprise: EnterpriseFacts = {
    balance: 0,
    stock: { Apple: 5 },
    operational: true,
    operators: new Set(['pub']),
    insiders: new Set(),
  };
  const ports: CommercePorts = {
    exists: (id) => Object.hasOwn(balances, id),
    balance: (id) => balances[id] ?? 0,
    stock: (id) => stocks[id] ?? 0,
    coLocated: () => true,
    commodityExists: () => true,
    enterprise: {
      exists: () => true,
      operational: () => enterprise.operational,
      mayAct: (actor) => enterprise.operators.has(actor),
      insider: (actor) => enterprise.insiders.has(actor),
      balance: () => enterprise.balance,
      stock: (_id, commodity) => enterprise.stock[commodity] ?? 0,
    },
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
          } else if (e.account.sector === 'enterprise') {
            enterprise.balance += e.amount;
          }
        }
      }
      for (const t of d.stockTransfers) {
        const move = (kind: 'enterprise' | undefined, id: string, sign: number) => {
          const q = sign * t.quantity;
          if (kind === 'enterprise')
            enterprise.stock[t.commodity] = (enterprise.stock[t.commodity] ?? 0) + q;
          else stocks[id] = (stocks[id] ?? 0) + q;
        };
        if (t.from !== 'escrow') move(t.fromKind, t.from, -1);
        if (t.to !== 'escrow') move(t.toKind, t.to, 1);
      }
      s = d.events.reduce(applyCommerceEvent, s);
    }
    return d;
  };
  const publish = (
    actor: string,
    over: Partial<Extract<CommerceCommand, { type: 'offers.publish' }>> = {},
  ) =>
    call(actor, {
      type: 'offers.publish',
      id: 'offer',
      kind: 'goods',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 10,
      maxQuantity: 5,
      asEnterpriseId: 'ent',
      ...over,
    });
  const conserved = (stockTotal = 5) => {
    const escrow = commerceEscrowStock(s);
    expect(
      balances.pub! +
        balances.buyer! +
        balances.other! +
        balances.successor! +
        enterprise.balance +
        commerceEscrowBalance(s),
    ).toBe(250);
    expect(
      stocks.pub! +
        stocks.buyer! +
        stocks.other! +
        (enterprise.stock.Apple ?? 0) +
        (escrow.Apple ?? 0),
    ).toBe(stockTotal);
  };
  return { call, publish, s: () => s, balances, stocks, enterprise, conserved };
}

test('C-T1: old states stay byte-for-byte; disabled strategies refuse enterprise and counter commands', () => {
  expect(JSON.stringify(emptyCommerceState())).toBe(
    JSON.stringify({
      policy: {
        version: 'resident-commerce-v1',
        maxText: 8000,
        maxParticipants: 20,
        maxAmount: 100_000_000,
      },
      offers: {},
      orders: {},
      requests: {},
      deposits: {},
    }),
  );
  const plain = emptyCommerceState(undefined, MARKET_STREET_POLICY, ORDER_SETTLEMENT_POLICY);
  expect(plain).not.toHaveProperty('enterpriseSellers');
  expect(plain).not.toHaveProperty('counter');
  const h = harness({ enterpriseSellers: false });
  expect(h.publish('pub')).toMatchObject({
    accepted: false,
    reason: 'enterprise-sellers-not-enabled',
  });
  const withCounter = harness();
  expect(
    withCounter.call('pub', {
      type: 'offers.publish',
      id: 'c',
      kind: 'goods',
      commodity: 'Apple',
      description: 'apples',
      unitPrice: 1,
      maxQuantity: 1,
      counter: true,
      shelf: 1,
      placeId: 'shop',
    }),
  ).toMatchObject({ accepted: false, reason: 'counter-not-enabled' });
});

test('C-T2: publishing for an enterprise needs it to exist, operate, and authorize this actor now', () => {
  const h = harness();
  expect(h.publish('other')).toMatchObject({
    accepted: false,
    reason: 'not-authorized-for-enterprise:ent',
  });
  h.enterprise.operational = false;
  expect(h.publish('pub')).toMatchObject({
    accepted: false,
    reason: 'enterprise-not-operational:ent',
  });
  h.enterprise.operational = true;
  const ok = h.publish('pub');
  expect(ok.accepted).toBe(true);
  if (!ok.accepted) throw new RefusedError(ok.reason);
  expect(h.s().offers.offer).toMatchObject({
    sellerId: 'pub',
    sellerAccount: { kind: 'enterprise', id: 'ent' },
  });
});

test('C-T3: an insider may not buy the enterprise’s offer; an outsider may', () => {
  const h = harness();
  h.publish('pub');
  // The owner, a shareholder, another employee, the controller and their collective all count.
  for (const insider of ['owner', 'shareholder', 'employee-2', 'controller', 'collective-member']) {
    h.enterprise.insiders = new Set([insider]);
    h.call(insider, {
      type: 'orders.create',
      id: `o-${insider}`,
      offerId: 'offer',
      offerRevision: 1,
      quantity: 1,
    });
    h.balances[insider] = 100;
    expect(
      h.call(insider, {
        type: 'orders.create',
        id: `o2-${insider}`,
        offerId: 'offer',
        offerRevision: 1,
        quantity: 1,
      }),
    ).toMatchObject({ accepted: false, reason: 'enterprise-insider-cannot-buy:ent' });
  }
  h.enterprise.insiders = new Set();
  expect(
    h.call('buyer', {
      type: 'orders.create',
      id: 'o',
      offerId: 'offer',
      offerRevision: 1,
      quantity: 2,
    }),
  ).toMatchObject({ accepted: true });
});

test('C-T4: an enterprise sale moves its own stock and money; the publisher’s balance and bag never move', () => {
  const h = harness();
  h.publish('pub');
  h.enterprise.stock = { Apple: 2 };
  expect(
    h.call('buyer', {
      type: 'orders.create',
      id: 'o',
      offerId: 'offer',
      offerRevision: 1,
      quantity: 2,
    }).accepted,
  ).toBe(true);
  expect(h.call('pub', { type: 'orders.accept', id: 'o', expectedRevision: 1 }).accepted).toBe(
    true,
  );
  expect(h.enterprise.stock.Apple).toBe(0);
  expect(h.call('buyer', { type: 'orders.pay', id: 'o', expectedRevision: 2 }).accepted).toBe(true);
  expect(
    h.call('pub', { type: 'orders.deliver', id: 'o', expectedRevision: 3, content: 'handed over' })
      .accepted,
  ).toBe(true);
  expect(h.call('buyer', { type: 'orders.confirm', id: 'o', expectedRevision: 4 }).accepted).toBe(
    true,
  );
  expect(h.enterprise.balance).toBe(20);
  expect(h.balances.pub).toBe(50);
  expect(h.stocks.pub).toBe(0);
  expect(h.stocks.buyer).toBe(2);
  h.conserved(2);
});

test('C-T5: after the publisher leaves, only current authorization may act for the seller', () => {
  const h = harness();
  h.publish('pub');
  h.call('buyer', {
    type: 'orders.create',
    id: 'o',
    offerId: 'offer',
    offerRevision: 1,
    quantity: 1,
  });
  h.call('pub', { type: 'orders.accept', id: 'o', expectedRevision: 1 });
  h.call('buyer', { type: 'orders.pay', id: 'o', expectedRevision: 2 });
  h.enterprise.operators = new Set(['successor']);
  // The former publisher is no longer a party at all; a stranger neither.
  expect(
    h.call('pub', { type: 'orders.deliver', id: 'o', expectedRevision: 3, content: 'x' }),
  ).toMatchObject({
    accepted: false,
    reason: 'order-not-found',
  });
  expect(
    h.call('pub', { type: 'orders.refund', id: 'o', expectedRevision: 3, amount: 5 }),
  ).toMatchObject({
    accepted: false,
    reason: 'order-not-found',
  });
  expect(
    h.call('pub', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 3,
      amount: 5,
      content: 'refund',
    }),
  ).toMatchObject({ accepted: false, reason: 'order-not-found' });
  expect(
    h.call('successor', { type: 'orders.deliver', id: 'o', expectedRevision: 3, content: 'here' })
      .accepted,
  ).toBe(true);
  expect(
    h.call('successor', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 4,
      amount: 2,
      content: 'partial',
    }),
  ).toMatchObject({ accepted: true });
});

test('C-T6: a confirmation that could pay a closed enterprise is returned to the buyer instead', () => {
  const h = harness();
  h.publish('pub');
  h.call('buyer', {
    type: 'orders.create',
    id: 'o',
    offerId: 'offer',
    offerRevision: 1,
    quantity: 2,
  });
  h.call('pub', { type: 'orders.accept', id: 'o', expectedRevision: 1 });
  h.call('buyer', { type: 'orders.pay', id: 'o', expectedRevision: 2 });
  h.call('pub', { type: 'orders.deliver', id: 'o', expectedRevision: 3, content: 'handed over' });
  h.enterprise.operational = false;
  const confirmed = h.call('buyer', { type: 'orders.confirm', id: 'o', expectedRevision: 4 });
  expect(confirmed.accepted).toBe(true);
  expect(h.s().orders.o).toMatchObject({ status: 'refunded', escrow: 0, refunded: 20 });
  expect(h.s().orders.o!.statements.at(-1)).toMatchObject({
    kind: 'seller-enterprise-not-operational',
  });
  expect(h.balances.buyer).toBe(100);
  expect(h.enterprise.balance).toBe(0);
  h.conserved();
});

test('P1-7: a settlement needs the other side, not another manager of the same enterprise', () => {
  const h = harness();
  expect(h.publish('pub').accepted).toBe(true);
  expect(
    h.call('buyer', {
      type: 'orders.create',
      id: 'o',
      offerId: 'offer',
      offerRevision: 1,
      quantity: 1,
    }).accepted,
  ).toBe(true);
  expect(h.call('pub', { type: 'orders.accept', id: 'o', expectedRevision: 1 }).accepted).toBe(
    true,
  );
  expect(h.call('buyer', { type: 'orders.pay', id: 'o', expectedRevision: 2 }).accepted).toBe(true);
  // The buyer joining the seller firm must not become a seller of their own order.
  (h.enterprise.operators as Set<string>).add('buyer');
  (h.enterprise.insiders as Set<string>).add('buyer');
  expect(
    h.call('buyer', {
      type: 'orders.refund',
      id: 'o',
      expectedRevision: 3,
      amount: 5,
    }),
  ).toMatchObject({ accepted: false });
  expect(
    h.call('pub', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 3,
      amount: 5,
      content: 'seller proposal',
    }).accepted,
  ).toBe(true);
  (h.enterprise.operators as Set<string>).add('successor');
  expect(
    h.call('successor', {
      type: 'orders.respond-settlement',
      id: 'o',
      expectedRevision: 4,
      accept: true,
    }),
  ).toMatchObject({ accepted: false, reason: 'counterparty-consent-required' });
  const proposedState = h.s();
  const proposal = proposedState.orders.o!.settlement!;
  const forged = {
    ...proposedState.orders.o!,
    revision: 5,
    status: 'settled' as const,
    settlement: {
      ...proposal,
      status: 'accepted' as const,
      respondedBy: 'successor',
      respondedByRole: 'seller' as const,
    },
  };
  expect(() => applyCommerceEvent(proposedState, { type: 'OrderChanged', order: forged })).toThrow(
    'commerce-settlement-counterparty-required',
  );
  expect(
    h.call('buyer', {
      type: 'orders.respond-settlement',
      id: 'o',
      expectedRevision: 4,
      accept: true,
    }).accepted,
  ).toBe(true);
  expect(h.s().orders.o!.status).toBe('settled');
});

test('P1-6: only the enterprise’s current manager ships its order', () => {
  const base = emptyCommerceState(undefined, MARKET_STREET_POLICY, undefined, {
    enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
  });
  const s = {
    ...base,
    orders: {
      o: {
        id: 'o',
        offerId: 'offer',
        offerRevision: 1,
        sellerId: 'pub',
        sellerAccount: { kind: 'enterprise' as const, id: 'ent' },
        buyerId: 'buyer',
        kind: 'goods' as const,
        deliveryMode: 'shipped' as const,
        pickupPointId: 'shop',
        commodity: 'Apple',
        terms: 'terms',
        quantity: 1,
        total: 10,
        revision: 3,
        status: 'paid' as const,
        escrow: 10,
        stockHeld: 1,
        paid: 10,
        refunded: 0,
        delivered: false,
        at: 0,
        statements: [],
      },
    },
  };
  const operators = new Set(['successor']);
  const mayAct = (actorId: string) => operators.has(actorId);
  expect(
    decideOrderShipment(s, 'pub', 0, {
      id: 'o',
      expectedRevision: 3,
      parcelId: 'parcel-1',
      enterpriseMayAct: mayAct,
    }),
  ).toMatchObject({ accepted: false, reason: 'not-authorized-for-enterprise' });
  expect(
    decideOrderShipment(s, 'successor', 0, {
      id: 'o',
      expectedRevision: 3,
      parcelId: 'parcel-1',
      enterpriseMayAct: mayAct,
    }).accepted,
  ).toBe(true);
  // The buyer joining the seller firm still cannot ship their own order.
  operators.add('buyer');
  expect(
    decideOrderShipment(s, 'buyer', 0, {
      id: 'o',
      expectedRevision: 3,
      parcelId: 'parcel-1',
      enterpriseMayAct: mayAct,
    }),
  ).toMatchObject({ accepted: false });
});
