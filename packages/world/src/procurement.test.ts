import { describe, expect, test } from 'vitest';
import {
  OUTSIDE_PORT_VERSION,
  portDayOf,
  portReferencePriceAt,
  type OutsidePortTerms,
} from '@aivilization/economy';
import { ENTERPRISE_SELLERS_POLICY } from '@aivilization/commerce';
import {
  assertValidEnterpriseState,
  decideFoundEnterprise,
  ENTERPRISE_OPERATING_POLICY_VERSION,
  normalizeEnterpriseState,
  applyEnterpriseDomainEvent,
  type EnterpriseOperatingPolicy,
  type EnterpriseState,
} from '@aivilization/enterprise';
import { constructionLedgerConserves } from '@aivilization/materials';
import {
  emptyPremisesState,
  emptyPropertyRegistry,
  newPropertyRecord,
  propertyParcelKey,
  PUBLIC_LAND_USE_POLICY,
  type BuiltStockLaw,
  type DevelopmentPermitTerms,
} from '@aivilization/premises';
import { FIXTURE_PREMISES_POLICY } from './testFixtures/premisesPolicy';
import { asAgentId, createEventEnvelope, RefusedError } from '@aivilization/sim-core';
import './worldAppliers';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { enableResidentCommerceEvent } from './residentCommerce';
import {
  applyEnterprisePolicyEvent,
  enterpriseRestockAlertKey,
  handleSetEnterpriseOperatingPolicyCommand,
  readEnterpriseRestockAlerts,
} from './handlers/enterprise';
import { handleConstructionComplete, handleTurnkeyConstructionStart } from './handlers/permits';
import { planMarketProcurement } from './procurement';
import {
  createInitialStateOwnedState,
  defaultStateOwnedOperatingPolicy,
  withStateOwnedOperatingPolicies,
  writeStateOwnedState,
} from './stateOwned';
import { writeW3PropertyProjection } from './w3PropertyApplierState';

const DAY_MS = 86_400_000;
const SIM_ID = 'test-ainative-line1';
const OWNER = asAgentId('agent-owner');
const BUYER = asAgentId('agent-buyer');
const SELLER_A = asAgentId('agent-seller-a');
const SELLER_B = asAgentId('agent-seller-b');
const STRANGER = asAgentId('agent-stranger');

const BUILD_LAW: BuiltStockLaw = {
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'old-brick',
      materialCosts: {
        砖: 0.18,
        水泥: 0.28,
        砂石: 0.8,
        钢材: 35,
        板材: 0.1,
        五金件: 2.5,
        修缮耗材: 0.5,
      },
      maxFloors: 2,
      maxFloorAreaM2: 260,
      designLifeMs: 40 * 365 * DAY_MS,
    },
  ],
};

const PERMIT_TERMS: DevelopmentPermitTerms = {
  version: 'development-permit-v1',
  defaultUse: 'residential',
  industrialDistrictId: 'district-east',
  maximumFloorAreaRatio: 6,
  maximumHeightM: 40,
  changeOfUseFee: 5000,
  authorityOfficeIds: ['mayor'],
  permitValidityMs: 180 * DAY_MS,
  defaultFloorAreaSqm: 100,
};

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
  freightPerKgKm: 0,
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
      marketStreet: { version: 'market-street-v1', maxReviewChars: 500, maxReplyChars: 500 },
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

function makeWaterEnterprise(ownerId = OWNER): EnterpriseState {
  const founded = decideFoundEnterprise({
    existing: undefined,
    enterpriseId: 'water-works',
    name: '镇供水站',
    ownerAgentId: ownerId,
    occupationName: '水厂管事',
    initialCapital: 500_000,
    occurredAt: DAY_MS,
    policy: {
      policyVersion: 'enterprise-v1',
      minimumInitialCapital: 0,
      maximumInitialCapital: 100_000_000,
    },
    placeId: 'shop-1',
    ownership: 'state-owned',
  });
  if (founded.status !== 'accepted') throw new RefusedError(founded.reason);
  return applyEnterpriseDomainEvent(undefined, founded.events[0]!);
}

function withParcelAndPermit(
  world: WorldProjection,
  parcelId: string,
  permitId: string,
  floorAreaSqm: number,
): WorldProjection {
  let registry = emptyPropertyRegistry();
  const useRight = newPropertyRecord({
    parcelId,
    rightKind: 'use-right',
    holderId: BUYER,
    at: DAY_MS,
  });
  registry = {
    ...registry,
    records: {
      [useRight.propertyId]: useRight,
    },
    byParcel: {
      [propertyParcelKey(parcelId, 'use-right')]: useRight.propertyId,
    },
  };
  return writeW3PropertyProjection(
    {
      ...world,
      premises: emptyPremisesState(FIXTURE_PREMISES_POLICY, PUBLIC_LAND_USE_POLICY),
    },
    {
      property: registry,
      permits: {
        [permitId]: {
          version: 'development-permit-v1',
          permitId,
          parcelId,
          applicantId: BUYER,
          workKind: 'new-build',
          use: 'residential',
          floorAreaSqm,
          heightM: 8,
          status: 'granted',
          authorityId: OWNER,
          decidedAt: DAY_MS,
        },
      },
    },
  );
}

describe('planMarketProcurement', () => {
  test('orders local counters by (unitPrice ASC, offerId ASC), skips own offers, fills deficit from port', () => {
    const world = makeBaseWorld();
    const plan = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 25 },
      preferLocal: true,
      maxTotalCents: 100_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-1',
      at: DAY_MS,
    });
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(
      plan.allocations.map((a) => (a.source === 'local-counter' ? a.offerId : a.mode)),
    ).toEqual(['offer-a-tie', 'offer-b-cheap', 'port-v3']);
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
      preferLocal: true,
      maxUnitPriceByGood: { 大米: 400 },
      maxTotalCents: 100_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-1',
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
      preferLocal: true,
      maxTotalCents: 10_000_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-1',
      at: DAY_MS,
    });
    expect(overQuota.ok).toBe(false);
    if (!overQuota.ok) {
      expect(overQuota.reason).toBe('port-quota-exhausted');
      expect(overQuota.shortByCommodity['大米']).toBe(580);
    }

    const overBudget = planMarketProcurement({
      projection: world,
      buyerId: BUYER,
      buyerKind: 'agent',
      needs: { 大米: 5 },
      preferLocal: true,
      maxTotalCents: 1_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-1',
      at: DAY_MS,
    });
    expect(overBudget.ok).toBe(false);
    if (!overBudget.ok) {
      expect(overBudget.reason).toBe('budget-exceeded');
      expect(overBudget.requiredCents).toBe(2_500);
    }
  });
});

describe('Circuit A: EnterpriseOperatingPolicy', () => {
  test('legacy enterprise snapshots without operatingPolicy stay undefined and valid', () => {
    const legacy = makeWaterEnterprise();
    const normalized = normalizeEnterpriseState(legacy);
    expect(normalized.operatingPolicy).toBeUndefined();
    expect(() => assertValidEnterpriseState(normalized)).not.toThrow();
  });

  test('state-owned default policy helper, price clamping, authorization, and alert deduplication', () => {
    let world = makeBaseWorld();
    const firm = makeWaterEnterprise(OWNER);
    world = { ...world, enterprises: { ...world.enterprises, [firm.enterpriseId]: firm } };
    world = writeStateOwnedState(
      world,
      createInitialStateOwnedState({
        version: 'state-owned-v1',
        enterprises: [
          {
            enterpriseId: 'water-works',
            commodity: '水',
            minPrice: 250,
            maxPrice: 450,
            defaultPrice: 320,
            dailySubsidyCap: 50_000,
            cashFloor: 100_000,
            minShelfTarget: 40,
          },
        ],
      }),
    );

    world = withStateOwnedOperatingPolicies(world, DAY_MS);
    const installed = world.enterprises['water-works']!.operatingPolicy!;
    expect(installed.version).toBe(ENTERPRISE_OPERATING_POLICY_VERSION);
    expect(installed.autoRestock).toBe(true);
    expect(installed.skus['水']?.retailPriceCents).toBe(320);

    const badPolicy: EnterpriseOperatingPolicy = {
      ...installed,
      skus: {
        水: { commodity: '水', retailPriceCents: 999, targetShelf: 50, targetStock: 60 },
        柴油: { commodity: '柴油', targetStock: 20, maxBuyPriceCents: 800 },
      },
    };
    const unauthorized = handleSetEnterpriseOperatingPolicyCommand({
      projection: world,
      enterpriseId: 'water-works',
      actorId: STRANGER,
      policy: badPolicy,
      simulationId: SIM_ID,
      requestId: 'pol-unauth',
      nextSequence: 2,
      at: DAY_MS + 1000,
    });
    expect(unauthorized.accepted).toBe(false);

    const accepted = handleSetEnterpriseOperatingPolicyCommand({
      projection: world,
      enterpriseId: 'water-works',
      actorId: OWNER,
      policy: badPolicy,
      simulationId: SIM_ID,
      requestId: 'pol-ok',
      nextSequence: 2,
      at: DAY_MS + 1000,
    });
    expect(accepted.accepted).toBe(true);
    if (!accepted.accepted) return;
    expect(accepted.clampedSkus).toEqual(['水']);
    expect(accepted.policy.skus['水']?.retailPriceCents).toBe(450);

    const replayed = applyWorldEvent(world, accepted.event);
    expect(replayed.enterprises['water-works']!.operatingPolicy?.skus['水']?.retailPriceCents).toBe(
      450,
    );
    expect(
      replayed.enterprises['water-works']!.operatingPolicy?.skus['柴油']?.maxBuyPriceCents,
    ).toBe(800);

    const alertEvent = createEventEnvelope({
      id: 'alert-1',
      simulationId: SIM_ID,
      commandId: 'alert-cmd-1',
      type: 'EnterpriseAutoRestockAlerted',
      occurredAt: DAY_MS + 2000,
      sequence: 3,
      payload: {
        enterpriseId: 'water-works',
        commodity: '柴油',
        reason: 'price-above-cap' as const,
        neededQty: 20,
        observedUnitPriceCents: 900,
        maxBuyPriceCents: 800,
        availableCashCents: 500_000,
        cashReserveCents: 0,
        dayIndex: 1,
        at: DAY_MS + 2000,
      },
    });
    const afterAlert = applyEnterprisePolicyEvent(replayed, alertEvent as never)!;
    const key = enterpriseRestockAlertKey({
      dayIndex: 1,
      enterpriseId: 'water-works',
      commodity: '柴油',
      reason: 'price-above-cap',
    });
    expect(readEnterpriseRestockAlerts(afterAlert)[key]?.observedUnitPriceCents).toBe(900);

    const defaultHelper = defaultStateOwnedOperatingPolicy({
      record: {
        commodity: '水',
        minPrice: 250,
        maxPrice: 450,
        defaultPrice: 320,
        minShelfTarget: 40,
      },
      actorId: OWNER,
      at: DAY_MS,
    });
    expect(defaultHelper.skus['水']?.targetShelf).toBe(40);
  });
});

describe('Circuit B: handleTurnkeyConstructionStart', () => {
  test.each([40, 60, 100])(
    'builds %i㎡ with mixed local + outside-port procurement and preserves money/material conservation',
    (areaSqm) => {
      const world = withParcelAndPermit(
        makeBaseWorld(),
        `parcel-${areaSqm}`,
        `permit-${areaSqm}`,
        areaSqm,
      );
      const startBuyerBalance = world.agents[BUYER]!.balance;
      const startSellerBalance = world.agents[SELLER_A]!.balance;
      const startMoneySupply = world.moneySupply;

      const result = handleTurnkeyConstructionStart({
        projection: world,
        law: BUILD_LAW,
        permitTerms: PERMIT_TERMS,
        permitId: `permit-${areaSqm}`,
        processId: `proc-${areaSqm}`,
        parcelId: `parcel-${areaSqm}`,
        buildingId: `bld-${areaSqm}`,
        builderId: BUYER,
        specId: 'old-brick',
        floors: [{ level: 0, areaM2: areaSqm, use: 'residential' }],
        floorAreaCeilingSqm: 200,
        maxBudgetCents: 15_000_000,
        portTerms: PORT_TERMS,
        portSeed: 'seed-build',
        laborTier: 'general',
        laborMs: 8 * 3_600_000,
        durationMs: DAY_MS,
        at: DAY_MS,
        nextSequence: 10,
        simulationId: SIM_ID,
        requestId: `turnkey-${areaSqm}`,
      });
      expect(result.accepted).toBe(true);
      if (!result.accepted) return;

      expect(result.turnkey.localSpendCents).toBeGreaterThan(0);
      expect(result.turnkey.importSpendCents).toBeGreaterThan(0);
      expect(result.turnkey.ownUsedMaterials['砖']).toBe(2);

      // Apply all emitted events sequentially and verify replay invariants.
      let replayed = world;
      for (const event of result.events) {
        replayed = applyWorldEvent(replayed, event);
      }

      const endBuyerBalance = replayed.agents[BUYER]!.balance;
      const endSellerBalance = replayed.agents[SELLER_A]!.balance;
      expect(startBuyerBalance - endBuyerBalance).toBe(
        result.turnkey.localSpendCents + result.turnkey.importSpendCents,
      );
      expect(endSellerBalance - startSellerBalance).toBe(result.turnkey.localSpendCents);
      expect(replayed.moneySupply - startMoneySupply).toBe(-result.turnkey.importSpendCents);

      // Complete construction and verify material ledger conservation.
      const completed = handleConstructionComplete({
        projection: replayed,
        law: BUILD_LAW,
        wasteBps: 500,
        floorAreaCeilingSqm: areaSqm * 2,
        processId: `proc-${areaSqm}`,
        at: DAY_MS * 2,
      });
      expect(completed.accepted).toBe(true);
      if (!completed.accepted) return;
      const completedFact = completed.facts.find((fact) => fact.type === 'ConstructionCompleted');
      expect(completedFact).toBeDefined();
      const ledger = (
        completedFact!.payload as { ledger: Parameters<typeof constructionLedgerConserves>[0] }
      ).ledger;
      expect(constructionLedgerConserves(ledger)).toBe(true);

      // Port reference price remains deterministic.
      expect(portReferencePriceAt(PORT_TERMS.goods[0]!, 'seed-build', portDayOf(DAY_MS))).toBe(
        30_000,
      );
    },
  );

  test('refuses atomically on budget exceeded, insufficient cash, area below minimum, and missing permit', () => {
    const world = withParcelAndPermit(makeBaseWorld(), 'parcel-r', 'permit-r', 40);

    const overBudget = handleTurnkeyConstructionStart({
      projection: world,
      law: BUILD_LAW,
      permitTerms: PERMIT_TERMS,
      permitId: 'permit-r',
      processId: 'proc-over',
      parcelId: 'parcel-r',
      buildingId: 'bld-over',
      builderId: BUYER,
      specId: 'old-brick',
      floors: [{ level: 0, areaM2: 40, use: 'residential' }],
      floorAreaCeilingSqm: 200,
      maxBudgetCents: 100_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-build',
      laborTier: 'general',
      laborMs: 8 * 3_600_000,
      durationMs: DAY_MS,
      at: DAY_MS,
      nextSequence: 10,
      simulationId: SIM_ID,
      requestId: 'turnkey-over',
    });
    expect(overBudget.accepted).toBe(false);
    if (!overBudget.accepted) expect(overBudget.reason).toBe('construction:turnkey-over-budget');

    const poorWorld: WorldProjection = {
      ...world,
      agents: {
        ...world.agents,
        [BUYER]: { ...world.agents[BUYER]!, balance: 50_000 },
      },
    };
    const noCash = handleTurnkeyConstructionStart({
      projection: poorWorld,
      law: BUILD_LAW,
      permitTerms: PERMIT_TERMS,
      permitId: 'permit-r',
      processId: 'proc-cash',
      parcelId: 'parcel-r',
      buildingId: 'bld-cash',
      builderId: BUYER,
      specId: 'old-brick',
      floors: [{ level: 0, areaM2: 40, use: 'residential' }],
      floorAreaCeilingSqm: 200,
      maxBudgetCents: 10_000_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-build',
      laborTier: 'general',
      laborMs: 8 * 3_600_000,
      durationMs: DAY_MS,
      at: DAY_MS,
      nextSequence: 10,
      simulationId: SIM_ID,
      requestId: 'turnkey-cash',
    });
    expect(noCash.accepted).toBe(false);
    if (!noCash.accepted) expect(noCash.reason).toBe('construction:turnkey-insufficient-cash');

    const tooSmall = handleTurnkeyConstructionStart({
      projection: world,
      law: BUILD_LAW,
      permitTerms: PERMIT_TERMS,
      permitId: 'permit-r',
      processId: 'proc-small',
      parcelId: 'parcel-r',
      buildingId: 'bld-small',
      builderId: BUYER,
      specId: 'old-brick',
      floors: [{ level: 0, areaM2: 20, use: 'residential' }],
      floorAreaCeilingSqm: 200,
      maxBudgetCents: 10_000_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-build',
      laborTier: 'general',
      laborMs: 8 * 3_600_000,
      durationMs: DAY_MS,
      at: DAY_MS,
      nextSequence: 10,
      simulationId: SIM_ID,
      requestId: 'turnkey-small',
    });
    expect(tooSmall.accepted).toBe(false);
    if (!tooSmall.accepted) expect(tooSmall.reason).toBe('construction:area-below-minimum');

    const noPermit = handleTurnkeyConstructionStart({
      projection: world,
      law: BUILD_LAW,
      permitTerms: PERMIT_TERMS,
      processId: 'proc-nopermit',
      parcelId: 'parcel-r',
      buildingId: 'bld-nopermit',
      builderId: BUYER,
      specId: 'old-brick',
      floors: [{ level: 0, areaM2: 40, use: 'residential' }],
      floorAreaCeilingSqm: 200,
      maxBudgetCents: 10_000_000,
      portTerms: PORT_TERMS,
      portSeed: 'seed-build',
      laborTier: 'general',
      laborMs: 8 * 3_600_000,
      durationMs: DAY_MS,
      at: DAY_MS,
      nextSequence: 10,
      simulationId: SIM_ID,
      requestId: 'turnkey-nopermit',
    });
    expect(noPermit.accepted).toBe(false);
    if (!noPermit.accepted) expect(noPermit.reason).toBe('construction:permit-required');
  });
});
