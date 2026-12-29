import { describe, expect, test } from 'vitest';
import { NEW_PORT_BOOK, OUTSIDE_PORT_VERSION, type OutsidePortTerms } from '@aivilization/economy';
import { ENTERPRISE_SELLERS_POLICY } from '@aivilization/commerce';
import { asAgentId } from '@aivilization/sim-core';
import './worldAppliers';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { enableResidentCommerceEvent } from './residentCommerce';
import { planMarketProcurement } from './procurement';

const DAY_MS = 86_400_000;
const SIM_ID = 'test-ainative-line1';
const OWNER = asAgentId('agent-owner');
const BUYER = asAgentId('agent-buyer');
const SELLER_A = asAgentId('agent-seller-a');
const SELLER_B = asAgentId('agent-seller-b');
const STRANGER = asAgentId('agent-stranger');

const PORT_GOODS: readonly (readonly [string, number, number])[] = [
  ['砖', 30_000, 1000],
  ['水泥', 42_000, 1000],
  ['砂石', 12_000, 1000],
  ['钢材', 460, 10_000],
  ['板材', 120_000, 1000],
  ['五金件', 800, 10_000],
  ['修缮耗材', 1000, 10_000],
  ['水', 300, 500],
  ['大米', 600, 500],
];

const PORT_TERMS: OutsidePortTerms = {
  version: OUTSIDE_PORT_VERSION,
  currency: 'CNY',
  portDistanceKm: 0,
  lorryKmPerHour: 40,
  freightPerKgKm: 0,
  drift: { days: 5, most: 0.3 },
  buying: { hours: 12, kindsAtOnce: 1, kindsAtOnceInRescue: 1, moreDepth: 0, dearer: 0, kinds: [] },
  rescue: {
    drainShare: 0.005,
    visitors: 1,
    atMinute: 900,
    mostOverReference: 0.35,
    spending: [],
  },
  weaning: { step: 0.25, rounds: 2, ownShare: 0.8, takenShare: 0.5, needHeld: 0.8 },
  goods: PORT_GOODS.map(([commodity, referencePrice, dailyImportDepth]) => ({
    commodity,
    unitWeightKg: 1,
    path: {
      referencePrice,
      meanReversion: 1,
      volatility: 0,
      min: Math.max(1, Math.floor(referencePrice * 0.5)),
      max: referencePrice * 2,
    },
    importMarkup: 0,
    exportDiscount: 0,
    dailyImportDepth,
    dailyExportDepth: dailyImportDepth,
  })),
};

const portOf = (terms: OutsidePortTerms) => ({ terms, seed: 'seed-1', book: NEW_PORT_BOOK });

function makeBaseWorld(): WorldProjection {
  let w = createWorldProjection({
    clock: { now: DAY_MS, tick: 1 },
    agents: [
      {
        agentId: BUYER,
        name: 'Buyer',
        balance: 20_000_000, // 200,000 yuan
        locationId: 'home-west',
        residenceLocationId: 'home-west',
        inventory: { 砖: 2 },
        physiology: { satiety: 80, energy: 80, health: 100, mood: 70 },
      },
      {
        agentId: OWNER,
        name: 'Owner',
        balance: 500_000,
        locationId: 'shop-1',
        residenceLocationId: 'home-west',
        inventory: {},
        physiology: { satiety: 80, energy: 80, health: 100, mood: 70 },
      },
      {
        agentId: SELLER_A,
        name: 'Seller A',
        balance: 100_000,
        locationId: 'shop-1',
        residenceLocationId: 'home-west',
        inventory: { 砖: 50, 水泥: 50, 大米: 50 },
        physiology: { satiety: 80, energy: 80, health: 100, mood: 70 },
      },
      {
        agentId: SELLER_B,
        name: 'Seller B',
        balance: 100_000,
        locationId: 'shop-2',
        residenceLocationId: 'home-west',
        inventory: { 砖: 50, 大米: 50 },
        physiology: { satiety: 80, energy: 80, health: 100, mood: 70 },
      },
      {
        agentId: STRANGER,
        name: 'Stranger',
        balance: 100_000,
        locationId: 'shop-2',
        residenceLocationId: 'home-west',
        inventory: {},
        physiology: { satiety: 80, energy: 80, health: 100, mood: 70 },
      },
    ],
    locations: [
      {
        locationId: 'home-west',
        name: 'West Home',
        kind: 'residence',
        capacity: 10,
        activityAffinities: [],
      },
      {
        locationId: 'shop-1',
        name: 'Shop 1',
        kind: 'production',
        capacity: 10,
        activityAffinities: [],
      },
      {
        locationId: 'shop-2',
        name: 'Shop 2',
        kind: 'production',
        capacity: 10,
        activityAffinities: [],
      },
    ],
    marketPools: [],
    moneySupply: 20_800_000,
  } as unknown as Parameters<typeof createWorldProjection>[0]);
  w = { ...w, treasury: 1_000_000 };

  w = applyWorldEvent(
    w,
    enableResidentCommerceEvent({
      simulationId: SIM_ID,
      requestId: 'init-commerce',
      nextSequence: 1,
      at: DAY_MS,
      policy: {
        version: 'resident-commerce-v1',
        maxText: 500,
        maxParticipants: 20,
        maxAmount: 100_000_000,
      },
      enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
      counter: { version: 'commerce-counter-v1', maxShelf: 500 },
      marketStreet: { version: 'market-street-v1' },
    }),
  );

  // Add active counters for tests.
  const baseOffers = w.residentCommerce!.offers;
  w = {
    ...w,
    residentCommerce: {
      ...w.residentCommerce!,
      offers: {
        ...baseOffers,
        'offer-b-cheap': {
          id: 'offer-b-cheap',
          sellerId: SELLER_B,
          kind: 'goods',
          commodity: '大米',
          description: 'Seller B rice',
          unitPrice: 500,
          maxQuantity: 50,
          placeId: 'shop-2',
          deliveryMode: 'in-person',
          confirmationTimeoutMs: DAY_MS,
          counter: true,
          shelf: 10,
          revision: 1,
          active: true,
          at: DAY_MS,
        },
        'offer-a-tie': {
          id: 'offer-a-tie',
          sellerId: SELLER_A,
          kind: 'goods',
          commodity: '大米',
          description: 'Seller A rice',
          unitPrice: 500,
          maxQuantity: 50,
          placeId: 'shop-1',
          deliveryMode: 'in-person',
          confirmationTimeoutMs: DAY_MS,
          counter: true,
          shelf: 10,
          revision: 1,
          active: true,
          at: DAY_MS,
        },
        'offer-buyer-own': {
          id: 'offer-buyer-own',
          sellerId: BUYER,
          kind: 'goods',
          commodity: '大米',
          description: 'Own rice',
          unitPrice: 100,
          maxQuantity: 50,
          placeId: 'home-west',
          deliveryMode: 'in-person',
          confirmationTimeoutMs: DAY_MS,
          counter: true,
          shelf: 50,
          revision: 1,
          active: true,
          at: DAY_MS,
        },
        'offer-brick-local': {
          id: 'offer-brick-local',
          sellerId: SELLER_A,
          kind: 'goods',
          commodity: '砖',
          description: 'Local bricks',
          unitPrice: 28_000,
          maxQuantity: 50,
          placeId: 'shop-1',
          deliveryMode: 'in-person',
          confirmationTimeoutMs: DAY_MS,
          counter: true,
          shelf: 10,
          revision: 1,
          active: true,
          at: DAY_MS,
        },
        'offer-cement-local': {
          id: 'offer-cement-local',
          sellerId: SELLER_A,
          kind: 'goods',
          commodity: '水泥',
          description: 'Local cement',
          unitPrice: 40_000,
          maxQuantity: 50,
          placeId: 'shop-1',
          deliveryMode: 'in-person',
          confirmationTimeoutMs: DAY_MS,
          counter: true,
          shelf: 5,
          revision: 1,
          active: true,
          at: DAY_MS,
        },
      },
    },
  };
  return w;
}

describe('planMarketProcurement', () => {
  test('orders local counters by (unitPrice ASC, offerId ASC), skips own offers, fills deficit from port', () => {
    const world = makeBaseWorld();
    const plan = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 25 },
      buyFrom: 'town-first',
      maxTotalCents: 100_000,
      port: portOf(PORT_TERMS),
      at: DAY_MS,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(
      plan.allocations.map((a) =>
        a.source === 'local-counter'
          ? a.offerId
          : a.source === 'outside-port'
            ? a.source
            : a.counterId,
      ),
    ).toEqual(['offer-a-tie', 'offer-b-cheap', 'outside-port']);
    expect(plan.allocations[0]!.quantity).toBe(10);
    expect(plan.allocations[1]!.quantity).toBe(10);
    expect(plan.allocations[2]!.quantity).toBe(5);
    expect(plan.localSpendCents).toBe(10 * 500 + 10 * 500);
    expect(plan.importSpendCents).toBe(5 * 600);
    expect(plan.totalSpendCents).toBe(13_000);
  });

  test('refuses atomically on price-above-cap, port-quota-exhausted, and budget-exceeded', () => {
    const world = makeBaseWorld();
    const overCap = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 5 },
      buyFrom: 'town-first',
      maxUnitPriceByGood: { 大米: 400 },
      maxTotalCents: 100_000,
      port: portOf(PORT_TERMS),
      at: DAY_MS,
    });
    expect(overCap.ok).toBe(false);
    if (!overCap.ok) {
      expect(overCap.reason).toBe('price-above-cap');
      expect(overCap.observedUnitPriceCents).toBe(500);
    }

    const overQuota = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 600 },
      buyFrom: 'town-first',
      maxTotalCents: 10_000_000,
      port: portOf(PORT_TERMS),
      at: DAY_MS,
    });
    expect(overQuota.ok).toBe(false);
    if (!overQuota.ok) {
      expect(overQuota.reason).toBe('port-quota-exhausted');
      expect(overQuota.shortByCommodity['大米']).toBe(80);
    }

    // A buyer who takes part of it gets the counters' and the port's day.
    if (!overQuota.ok)
      expect(overQuota.available.allocations.map((one) => one.quantity)).toEqual([10, 10, 500]);

    const overBudget = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 5 },
      buyFrom: 'town-first',
      maxTotalCents: 1_000,
      port: portOf(PORT_TERMS),
      at: DAY_MS,
    });
    expect(overBudget.ok).toBe(false);
    if (!overBudget.ok) {
      expect(overBudget.reason).toBe('budget-exceeded');
      expect(overBudget.requiredCents).toBe(2_500);
    }
  });

  test('whoever is cheaper sells first; the port alone when that is what the buyer decided', () => {
    const sources = (buyFrom: 'cheapest' | 'port-only', outside: number) => {
      const plan = planMarketProcurement({
        projection: makeBaseWorld(),
        buyerId: BUYER,
        buyerKind: 'agent',
        needs: { 大米: 25 },
        buyFrom,
        maxTotalCents: 1_000_000,
        port: portOf({
          ...PORT_TERMS,
          goods: PORT_TERMS.goods.map((good) => ({
            ...good,
            path: { ...good.path, referencePrice: outside, min: outside, max: outside },
          })),
        }),
        at: DAY_MS,
      });
      return plan.ok ? plan.allocations.map((one) => [one.source, one.quantity]) : plan.reason;
    };
    expect(sources('cheapest', 600)).toEqual([
      ['local-counter', 10],
      ['local-counter', 10],
      ['outside-port', 5],
    ]);
    expect(sources('cheapest', 300)).toEqual([['outside-port', 25]]);
    expect(sources('port-only', 600)).toEqual([['outside-port', 25]]);
  });
});
