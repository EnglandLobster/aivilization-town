import {
  createCommandEnvelope,
  asAgentId,
  asLocationId,
  createEventEnvelope,
} from '@aivilization/sim-core';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  ORDER_SETTLEMENT_POLICY,
  applyCommerceEvent,
  closeCommerceOfDeceased,
  commerceEscrowStock,
  decideCourtEscrowDivision,
  emptyCommerceState,
  settleExpiredDeliveredOrders,
  type CommerceCommand,
} from '@aivilization/commerce';
import type { EnterpriseState } from '@aivilization/enterprise';
import { expect, test } from 'vitest';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import type { WorldEvent } from './events';
import {
  residentCommerceEvent,
  residentOrdersAutoConfirmedEvent,
  type ResidentCommercePayload,
} from './residentCommerce';
import { enableOutsideTraderEvent } from './outsideTrader';
import { handleAgentCloseEnterpriseCommand } from './handlers/enterprise';
import { applyResidentCommerceProjection } from './projectionReducers/residentCommerce';
import { closureInventoryValue } from './townSafeguards';

/**
 * Track C at the world boundary: enterprise sellers and a one-step counter against a real
 * projection, replay, the public price record, estate custody, closure blocking and court
 * division. Scripted mechanism evidence on a small synthetic world; no scale claim follows.
 */
const DAY = 86_400_000;
const SIM = 'sim-phase-b-commerce';

function agent(
  agentId: string,
  balance: number,
  inventory: Record<string, number> = {},
  locationId: string | null = 'shop',
) {
  return {
    agentId: asAgentId(agentId),
    locationId: locationId === null ? null : asLocationId(locationId),
    physiology: { energy: 100, satiety: 100, health: 100 },
    educationScore: 0,
    balance,
    residentialTier: 1,
    job: null,
    inventory,
  };
}

function enterprise(over: Partial<EnterpriseState> = {}): EnterpriseState {
  return {
    enterpriseId: 'ent',
    name: 'Enterprise',
    ownerAgentId: asAgentId('owner'),
    occupationName: 'Trader',
    balance: 0,
    inventory: { Apple: 10 },
    maxEmployees: 10,
    employeeAgentIds: [],
    status: 'active',
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
    ...over,
  };
}

const locations = [
  {
    locationId: asLocationId('shop'),
    name: 'Shop',
    kind: 'market' as const,
    activityAffinities: [],
    capacity: null,
  },
];

function baseWorld(over: { enterprises?: EnterpriseState[]; outside?: boolean } = {}) {
  let w = createWorldProjection({
    agents: [agent('owner', 100, { Apple: 10 }), agent('buyer', 100), agent('buyer2', 100)],
    enterprises: over.enterprises ?? [enterprise()],
    locations,
    marketPools: [{ commodity: 'Apple', commodityReserve: 100, currencyReserve: 1_000 }],
    moneySupply: 300,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
  if (over.outside)
    w = applyWorldEvent(
      w,
      enableOutsideTraderEvent({
        projection: w,
        simulationId: SIM,
        requestId: 'outside',
        nextSequence: 1,
        policy: {
          version: 'outside-market-trader-v1',
          halfSpread: 0.05,
          intervalMs: DAY,
          dailyReversion: 0.1,
          valueAddedPremium: 0.1,
          shock: {
            dailyProbability: 0,
            minMagnitude: 0,
            maxMagnitude: 0,
            minDays: 1,
            maxDays: 1,
          },
          priceRecordLimit: 10,
        },
        seed: 'seed',
      }),
    );
  return {
    ...w,
    residentCommerce: emptyCommerceState(
      COMMERCE_POLICY,
      MARKET_STREET_POLICY,
      ORDER_SETTLEMENT_POLICY,
      {
        enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
        counter: COUNTER_POLICY,
      },
    ),
  };
}

class Sim {
  sequence = 1;
  events: WorldEvent[] = [];
  constructor(public world: WorldProjection) {}
  run(actorId: string, command: CommerceCommand) {
    const r = residentCommerceEvent({
      projection: this.world,
      actorId,
      command,
      requestId: `req-${this.world.clock.now}-${this.sequence}`,
      simulationId: SIM,
      nextSequence: this.sequence,
    });
    if (!r.accepted) return r;
    for (const event of r.events) this.world = applyWorldEvent(this.world, event);
    this.events.push(...r.events);
    this.sequence += r.events.length;
    return r;
  }
  apply(event: WorldEvent) {
    this.world = applyWorldEvent(this.world, event);
    this.events.push(event);
    this.sequence += 1;
  }
}

const publishEnterprise: CommerceCommand = {
  type: 'offers.publish',
  id: 'ent-offer',
  kind: 'goods',
  commodity: 'Apple',
  description: 'enterprise apples',
  unitPrice: 10,
  maxQuantity: 5,
  asEnterpriseId: 'ent',
};

const publishCounter: CommerceCommand = {
  type: 'offers.publish',
  id: 'counter',
  kind: 'goods',
  commodity: 'Apple',
  description: 'counter apples',
  unitPrice: 10,
  maxQuantity: 5,
  placeId: 'shop',
  counter: true,
  shelf: 3,
};

/** Order 2 apples from the enterprise offer through payment and delivery, at time 0. */
function enterpriseOrder(sim: Sim, id = 'o') {
  expect(
    sim.run('buyer', {
      type: 'orders.create',
      id,
      offerId: 'ent-offer',
      offerRevision: 1,
      quantity: 2,
    }).accepted,
  ).toBe(true);
  expect(sim.run('owner', { type: 'orders.accept', id, expectedRevision: 1 }).accepted).toBe(true);
  expect(sim.run('buyer', { type: 'orders.pay', id, expectedRevision: 2 }).accepted).toBe(true);
  expect(
    sim.run('owner', { type: 'orders.deliver', id, expectedRevision: 3, content: 'handed over' })
      .accepted,
  ).toBe(true);
}

test('C-T7: a counter sale enters the public price record and completes in one step', () => {
  const sim = new Sim(baseWorld({ outside: true }));
  expect(sim.run('owner', publishCounter).accepted).toBe(true);
  expect(
    sim.run('buyer', {
      type: 'orders.buy-now',
      id: 'c1',
      offerId: 'counter',
      offerRevision: 1,
      quantity: 2,
    }).accepted,
  ).toBe(true);
  expect(sim.world.residentCommerce!.orders.c1).toMatchObject({
    status: 'completed',
    counter: true,
  });
  expect(sim.world.outsideTrader!.townPrices.Apple?.at(-1)).toMatchObject({
    unitPrice: 10,
    quantity: 2,
    at: 0,
  });
  expect(sim.world.agents.buyer!.inventory.Apple).toBe(2);
  expect(sim.world.residentCommerce!.offers.counter).toMatchObject({ shelf: 1, revision: 1 });
});

test('C-T8: the projection refuses a shelf event that did not move the goods', () => {
  const sim = new Sim(baseWorld());
  sim.run('owner', publishCounter);
  const offer = sim.world.residentCommerce!.offers.counter!;
  const payload = {
    policyVersion: 'resident-commerce-v1',
    events: [{ type: 'OfferChanged', offer: { ...offer, shelf: (offer.shelf ?? 0) + 1 } }],
    transactions: [],
    stockTransfers: [],
  } satisfies ResidentCommercePayload;
  const tampered = createEventEnvelope({
    id: 'tampered',
    simulationId: SIM,
    type: 'ResidentCommerceCommitted',
    sequence: sim.sequence,
    occurredAt: 0,
    payload,
  });
  expect(() => applyWorldEvent(sim.world, tampered)).toThrow('commerce-stock-mismatch');
});

test('C-T9: a resident counter shelf goes to the estate; an enterprise offer survives its publisher', () => {
  const sim = new Sim(baseWorld());
  sim.run('owner', publishCounter);
  sim.run('owner', publishEnterprise);
  sim.run('buyer', {
    type: 'orders.create',
    id: 'o',
    offerId: 'ent-offer',
    offerRevision: 1,
    quantity: 1,
  });
  const closed = closeCommerceOfDeceased(
    sim.world.residentCommerce!,
    'owner',
    50,
    (id) => id !== 'owner',
  );
  // The enterprise deal is not the dead publisher's: no order event, no enterprise offer change.
  expect(closed.events.some((e) => e.type === 'OrderChanged')).toBe(false);
  expect(closed.events.some((e) => e.type === 'OfferChanged' && e.offer.id === 'ent-offer')).toBe(
    false,
  );
  // The resident's own counter shelf is withdrawn into the estate's goods.
  expect(closed.events).toContainEqual({
    type: 'OfferChanged',
    offer: { ...sim.world.residentCommerce!.offers.counter!, active: false, shelf: 0, revision: 2 },
  });
  expect(closed.goods).toEqual([{ to: 'owner', commodity: 'Apple', quantity: 3 }]);
  let state = sim.world.residentCommerce!;
  for (const e of closed.events) state = applyCommerceEvent(state, e);
  expect(state.offers['ent-offer']?.active).toBe(true);
  expect(state.orders.o?.status).toBe('pending');
  expect(commerceEscrowStock(state).Apple ?? 0).toBe(0);
});

test('C-T10: an enterprise with commerce still open cannot close; once settled it can', () => {
  const sim = new Sim(baseWorld());
  sim.run('owner', publishEnterprise);
  const close = () =>
    handleAgentCloseEnterpriseCommand({
      command: createCommandEnvelope({
        id: 'close',
        simulationId: SIM,
        actorId: 'owner',
        type: 'AgentCloseEnterprise',
        payload: { enterpriseId: 'ent' },
        issuedAt: 0,
      }),
      projection: sim.world,
      policy: {
        policyVersion: 'enterprise-v1',
        minimumInitialCapital: 100,
        maximumInitialCapital: 10_000,
        maximumEmployees: 10,
      },
      nextSequence: sim.sequence,
    });
  const taxBaseBefore = closureInventoryValue(
    sim.world,
    sim.world.enterprises.ent!.inventory,
    sim.world.clock.now,
  );
  const rejected = close();
  expect(rejected[0]?.type).toBe('ActionRejected');
  expect((rejected[0]!.payload as { reason: string }).reason).toMatch(
    /^enterprise-has-open-commerce:ent-offer/,
  );
  // The blocked closure never assesses the tax on stock already on the loading dock.
  expect(
    closureInventoryValue(sim.world, sim.world.enterprises.ent!.inventory, sim.world.clock.now),
  ).toBe(taxBaseBefore);
  // Withdrawing the offer clears the shop; the enterprise may close.
  expect(
    sim.run('owner', { type: 'offers.withdraw', id: 'ent-offer', expectedRevision: 1 }).accepted,
  ).toBe(true);
  const allowed = close();
  if (allowed[0]?.type === 'ActionRejected')
    throw new Error((allowed[0].payload as { reason: string }).reason);
  expect(allowed[0]?.type).toBe('EnterpriseClosed');
});

test('C-T11: a court divides an enterprise order to the enterprise, or back to the buyer if it stopped', () => {
  const build = () => {
    const sim = new Sim(baseWorld());
    sim.run('owner', publishEnterprise);
    enterpriseOrder(sim);
    return sim;
  };
  const sim = build();
  const division = decideCourtEscrowDivision(sim.world.residentCommerce!, {
    record: { kind: 'order', id: 'o' },
    toFirst: 5,
    caseId: 'case-1',
    judgeId: 'judge',
    at: 100,
    transactionId: 'court',
    enterprise: { operational: () => true },
  });
  expect(division.accepted).toBe(true);
  if (!division.accepted) throw Error(division.reason);
  const destinations = division.transactions.flatMap((t) =>
    t.entries.filter((e) => e.amount > 0).map((e) => [e.account.accountId, e.amount]),
  );
  expect(destinations).toEqual([
    ['agent:buyer', 5],
    ['enterprise:ent', 15],
  ]);
  const stopped = decideCourtEscrowDivision(sim.world.residentCommerce!, {
    record: { kind: 'order', id: 'o' },
    toFirst: 5,
    caseId: 'case-1',
    judgeId: 'judge',
    at: 100,
    transactionId: 'court',
    enterprise: { operational: () => false },
  });
  expect(stopped.accepted).toBe(true);
  if (!stopped.accepted) throw Error(stopped.reason);
  expect(
    stopped.transactions.flatMap((t) =>
      t.entries.filter((e) => e.amount > 0).map((e) => [e.account.accountId, e.amount]),
    ),
  ).toEqual([
    ['agent:buyer', 5],
    ['agent:buyer', 15],
  ]);
  expect(stopped.events[0]).toMatchObject({
    type: 'OrderChanged',
    order: { status: 'settled', refunded: 20 },
  });
});

test('C-T12: automatic confirmation pays the enterprise; an open court case waits', () => {
  const sim = new Sim(baseWorld());
  sim.run('owner', publishEnterprise);
  enterpriseOrder(sim);
  sim.world = { ...sim.world, clock: { ...sim.world.clock, now: DAY + 1 } };
  expect(
    settleExpiredDeliveredOrders(sim.world.residentCommerce!, DAY + 1, {
      hasOpenCase: () => true,
      transactionId: 'auto-skipped',
      enterprise: { operational: () => true },
    }),
  ).toBeUndefined();
  const event = residentOrdersAutoConfirmedEvent({
    projection: sim.world,
    simulationId: SIM,
    requestId: 'auto',
    nextSequence: sim.sequence,
  });
  expect(event).toBeDefined();
  sim.apply(event!);
  expect(sim.world.enterprises.ent!.balance).toBe(20);
  expect(sim.world.residentCommerce!.orders.o).toMatchObject({ status: 'completed', escrow: 0 });
});

test('C-T14: the event sequence replays to the same projection', () => {
  const initial = baseWorld();
  const sim = new Sim(initial);
  sim.run('owner', publishEnterprise);
  sim.run('owner', publishCounter);
  enterpriseOrder(sim, 'o');
  expect(sim.run('buyer', { type: 'orders.confirm', id: 'o', expectedRevision: 4 }).accepted).toBe(
    true,
  );
  expect(
    sim.run('buyer', {
      type: 'orders.buy-now',
      id: 'c1',
      offerId: 'counter',
      offerRevision: 1,
      quantity: 1,
    }).accepted,
  ).toBe(true);
  const replayed = sim.events.reduce(applyWorldEvent, initial);
  expect(replayed).toEqual(sim.world);
  expect(commerceEscrowStock(replayed.residentCommerce).Apple ?? 0).toBe(2);
});

test('P1-7: a settlement acceptance without actorId cannot replay for an enterprise order', () => {
  const sim = new Sim(baseWorld());
  expect(sim.run('owner', publishEnterprise).accepted).toBe(true);
  enterpriseOrder(sim, 'o');
  expect(
    sim.run('owner', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 4,
      amount: 5,
      content: 'seller proposal',
    }).accepted,
  ).toBe(true);
  const before = sim.world;
  const accepted = sim.run('buyer', {
    type: 'orders.respond-settlement',
    id: 'o',
    expectedRevision: 5,
    accept: true,
  });
  expect(accepted.accepted).toBe(true);
  if (!accepted.accepted) return;
  const event = accepted.events.find((e) => e.type === 'ResidentCommerceCommitted')!;
  if (event.type !== 'ResidentCommerceCommitted') throw Error('no commerce commit');
  const { actorId: _actor, ...payload } = event.payload;
  void _actor;
  const forged = { ...event, payload };
  expect(() => applyWorldEvent(before, forged)).toThrow('commerce-settlement-actor-required');
  const orderEvent = event.payload.events.find((e) => e.type === 'OrderChanged');
  if (orderEvent?.type !== 'OrderChanged') throw Error('no order event');
  const statements = [...orderEvent.order.statements];
  statements[statements.length - 1] = {
    ...statements.at(-1)!,
    authorId: 'third',
  };
  const forgedStatement = {
    ...event,
    payload: {
      ...event.payload,
      events: [{ ...orderEvent, order: { ...orderEvent.order, statements } }],
    },
  };
  expect(() => applyWorldEvent(before, forgedStatement)).toThrow(
    /commerce-settlement-(order|statement)-mismatch/,
  );
  const transactions = event.payload.transactions.map((transaction) => ({
    ...transaction,
    entries: transaction.entries.map((entry) =>
      entry.amount > 0 && entry.account.accountId !== 'public-service:resident-commerce'
        ? { ...entry, account: { ...entry.account, accountId: 'agent:third' } }
        : entry,
    ),
  }));
  const forgedCash = { ...event, payload: { ...event.payload, transactions } };
  expect(() => applyWorldEvent(before, forgedCash)).toThrow(
    'commerce-settlement-cash-endpoint-mismatch',
  );
});

test('P1-7: a seller going bankrupt after proposing settles 2 + 3 and replays exactly', () => {
  const sim = new Sim(baseWorld());
  expect(sim.run('owner', { ...publishEnterprise, unitPrice: 5, maxQuantity: 1 }).accepted).toBe(
    true,
  );
  expect(
    sim.run('buyer', {
      type: 'orders.create',
      id: 'o',
      offerId: 'ent-offer',
      offerRevision: 1,
      quantity: 1,
    }).accepted,
  ).toBe(true);
  expect(sim.run('owner', { type: 'orders.accept', id: 'o', expectedRevision: 1 }).accepted).toBe(
    true,
  );
  expect(sim.run('buyer', { type: 'orders.pay', id: 'o', expectedRevision: 2 }).accepted).toBe(
    true,
  );
  expect(
    sim.run('owner', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 3,
      amount: 2,
      content: 'split',
    }).accepted,
  ).toBe(true);
  sim.world = {
    ...sim.world,
    enterprises: {
      ...sim.world.enterprises,
      ent: { ...sim.world.enterprises.ent!, status: 'bankrupt' },
    },
  };
  const before = sim.world;
  const accepted = sim.run('buyer', {
    type: 'orders.respond-settlement',
    id: 'o',
    expectedRevision: 4,
    accept: true,
  });
  expect(accepted.accepted).toBe(true);
  if (!accepted.accepted) return;
  expect(sim.world.residentCommerce!.orders.o).toMatchObject({
    status: 'settled',
    escrow: 0,
    refunded: 5,
  });
  const event = accepted.events.find((e) => e.type === 'ResidentCommerceCommitted')!;
  expect(() => applyWorldEvent(before, event)).not.toThrow();
});

test('P1-7: a proved court ruling applies over a proposed settlement while ordinary replay still checks', () => {
  const sim = new Sim(baseWorld());
  expect(sim.run('owner', publishEnterprise).accepted).toBe(true);
  enterpriseOrder(sim, 'o');
  expect(
    sim.run('owner', {
      type: 'orders.propose-settlement',
      id: 'o',
      expectedRevision: 4,
      amount: 5,
      content: 'pending split',
    }).accepted,
  ).toBe(true);
  const division = decideCourtEscrowDivision(sim.world.residentCommerce!, {
    record: { kind: 'order', id: 'o' },
    toFirst: 5,
    caseId: 'case-1',
    judgeId: 'judge',
    at: 100,
    transactionId: 'court',
    enterprise: { operational: () => true },
  });
  if (!division.accepted) throw Error(division.reason);
  const event = createEventEnvelope({
    id: 'court-ruling-commerce',
    simulationId: SIM,
    sequence: 1,
    occurredAt: 100,
    type: 'ResidentCommerceCommitted',
    payload: {
      policyVersion: 'resident-commerce-v1' as const,
      events: division.events,
      transactions: division.transactions,
      stockTransfers: division.stockTransfers,
    },
  });
  expect(() => applyResidentCommerceProjection(sim.world, event)).toThrow(
    'commerce-settlement-actor-required',
  );
  const moved = applyResidentCommerceProjection(sim.world, event, {
    verifiedCourtRuling: true,
  });
  expect(moved).toBeDefined();
  expect(moved!.residentCommerce!.orders.o).toMatchObject({
    status: 'settled',
    escrow: 0,
    stockHeld: 0,
    ruledBy: 'case-1',
  });
});
