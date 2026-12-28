import { createAmmPool } from '@aivilization/economy';
import type { EnterpriseState } from '@aivilization/enterprise';
import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  createInitialTownRules,
  createWorldProjection,
  dispatchWorldCommand,
  resolveEnterpriseTradingPlaceId,
  withOpeningEnterpriseOperatingPolicies,
  writeTownRulesState,
  type WorldCommandPolicies,
  type WorldProjection,
} from './index';

const basePolicies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
  externalTrade: {
    priceImpactBps: 0,
    feeBps: 0,
    dailyBalanceDecayBps: 0,
    minReserve: 1,
  } as unknown as NonNullable<WorldCommandPolicies['externalTrade']>,
};

const makeFirm = (input: {
  enterpriseId: string;
  name: string;
  ownerAgentId: string;
  placeId: string;
  productionRecipeId?: string;
}): EnterpriseState => ({
  enterpriseId: input.enterpriseId,
  name: input.name,
  ownerAgentId: asAgentId(input.ownerAgentId),
  managingIds: [asAgentId(input.ownerAgentId)],
  status: 'active',
  balance: 50_000,
  inventory: { Flour: 10 },
  employeeAgentIds: [],
  occupationName: 'miller',
  foundedAt: 0,
  cumulativeSales: 0,
  cumulativePurchases: 0,
  cumulativeWages: 0,
  placeId: input.placeId,
  ...(input.productionRecipeId === undefined
    ? {}
    : { productionRecipeId: input.productionRecipeId }),
});

describe('Item 158 Track R1 domain root-cause fixes', () => {
  test('resolveEnterpriseTradingPlaceId uses town rules / un-premised market instead of hardcoded county-market', () => {
    const alice = asAgentId('alice');
    const home = asLocationId('home-1');
    const shopPlace = asLocationId('aaa-shop');
    const marketPlace = asLocationId('east-bazaar');
    const unplacedFirm = {
      enterpriseId: 'stall-1',
      ownerAgentId: alice,
    };

    const base = createWorldProjection({
      clock: { now: 0, tickDurationMs: 60_000 },
      locations: [
        { locationId: home, name: 'Home', kind: 'residence', activityAffinities: [], capacity: 10 },
        {
          locationId: shopPlace,
          name: 'Appliance Shop',
          kind: 'market',
          activityAffinities: ['trade'],
          capacity: 20,
        },
        {
          locationId: marketPlace,
          name: 'East Bazaar',
          kind: 'market',
          activityAffinities: ['trade'],
          capacity: 100,
        },
      ],
      agents: [
        {
          agentId: alice,
          locationId: home,
          residenceLocationId: home,
          physiology: { energy: 80, satiety: 80, health: 100 },
          educationScore: 0,
          balance: 10_000,
          residentialTier: 1,
          job: null,
          inventory: {},
        },
      ],
    });

    // Without town rule or premises overlay, picks the first sorted market location (no county-market assumption).
    expect(resolveEnterpriseTradingPlaceId(base, unplacedFirm)).toBe('aaa-shop');

    // With town rule `market.places`, follows town data directly.
    const withRule = writeTownRulesState(
      base,
      createInitialTownRules([{ ruleId: 'market.places', value: ['east-bazaar'] }], 0),
    );
    expect(resolveEnterpriseTradingPlaceId(withRule, unplacedFirm)).toBe('east-bazaar');

    // Falls back to owner residence when no market exists in the town.
    const noMarket = createWorldProjection({
      clock: { now: 0, tickDurationMs: 60_000 },
      locations: [
        { locationId: home, name: 'Home', kind: 'residence', activityAffinities: [], capacity: 10 },
      ],
      agents: [
        {
          agentId: alice,
          locationId: home,
          residenceLocationId: home,
          physiology: { energy: 80, satiety: 80, health: 100 },
          educationScore: 0,
          balance: 10_000,
          residentialTier: 1,
          job: null,
          inventory: {},
        },
      ],
      enterprises: [
        {
          enterpriseId: 'stall-1',
          name: 'Home Stall',
          ownerAgentId: alice,
          managingIds: [alice],
          status: 'active',
          balance: 10_000,
          inventory: {},
          employeeAgentIds: [],
          occupationName: 'vendor',
          foundedAt: 0,
          cumulativeSales: 0,
          cumulativePurchases: 0,
          cumulativeWages: 0,
        },
      ],
    });
    expect(resolveEnterpriseTradingPlaceId(noMarket, unplacedFirm)).toBe('home-1');
  });

  test('on-shift external trade rejects personal and side-business moonlighting, allows own active workplace firm', () => {
    const worker = asAgentId('worker');
    const boss = asAgentId('boss');
    const market = asLocationId('east-bazaar');
    const firmA = makeFirm({
      enterpriseId: 'firm-a',
      name: 'Side Shop A',
      ownerAgentId: worker,
      placeId: market,
    });
    const firmB = makeFirm({
      enterpriseId: 'firm-b',
      name: 'Employer B',
      ownerAgentId: boss,
      placeId: market,
    });
    const firmC = makeFirm({
      enterpriseId: 'firm-c',
      name: 'Own Shop C',
      ownerAgentId: worker,
      placeId: market,
    });

    const makeWorld = (activeSessionEnterpriseId: string | null, publicLabor = false) => {
      const w = createWorldProjection({
        clock: { now: 1_000, tickDurationMs: 60_000 },
        locations: [
          {
            locationId: market,
            name: 'East Bazaar',
            kind: 'market',
            activityAffinities: ['trade'],
            capacity: 100,
          },
        ],
        marketPools: [
          createAmmPool({ commodity: 'Flour', commodityReserve: 100, currencyReserve: 10_000 }),
        ],
        agents: [
          {
            agentId: worker,
            locationId: market,
            physiology: { energy: 80, satiety: 80, health: 100 },
            educationScore: 0,
            balance: 50_000,
            residentialTier: 1,
            job: 'miller',
            inventory: { Flour: 5 },
          },
          {
            agentId: boss,
            locationId: market,
            physiology: { energy: 80, satiety: 80, health: 100 },
            educationScore: 0,
            balance: 50_000,
            residentialTier: 1,
            job: 'miller',
            inventory: {},
          },
        ],
        enterprises: [firmA, firmB, firmC],
      });
      return {
        ...w,
        productiveEmployment: { enabled: true },
        activityTimeByAgent: {
          [worker]: {
            agentId: worker,
            activity: 'labor' as const,
            commandType: 'AgentWork' as const,
            policyVersion: 'activity-time-v1' as const,
            settlementTiming: 'effects-at-commit' as const,
            startedAt: 0,
            durationSeconds: 3600,
            availableAt: 3_600_000,
            committedAt: 0,
          },
        },
        ...(activeSessionEnterpriseId !== null
          ? {
              residentLabor: {
                process: {
                  activeByActor: { [worker]: 'sess-1' },
                  sessions: {
                    'sess-1': {
                      id: 'sess-1',
                      actorId: worker,
                      enterpriseId: activeSessionEnterpriseId,
                      status: 'active',
                    },
                  },
                },
              },
            }
          : {}),
        ...(publicLabor
          ? {
              publicLabor: {
                process: {
                  activeByActor: { [worker]: 'pub-1' },
                  sessions: {},
                },
              },
            }
          : {}),
      } as unknown as WorldProjection;
    };

    const runImport = (world: WorldProjection, id: string, asEnterpriseId?: string) =>
      dispatchWorldCommand({
        command: createCommandEnvelope({
          id,
          simulationId: 'sim-item158',
          source: 'agent-runtime',
          actorId: worker,
          type: 'AgentImportCommodity',
          payload: {
            commodityName: 'Flour',
            quantity: 1,
            ...(asEnterpriseId === undefined ? {} : { asEnterpriseId }),
          },
          issuedAt: world.clock.now,
        }),
        projection: world,
        policies: basePolicies,
        nextSequence: 1,
      });

    const isBusyRejection = (events: ReturnType<typeof runImport>) =>
      events.some(
        (e) =>
          e.type === 'ActionRejected' &&
          e.payload.refusal?.code === 'agent-busy' &&
          e.payload.refusal.facts.activity === 'labor',
      );

    // Working at firm-b (someone else's firm):
    const atFirmB = makeWorld('firm-b');
    expect(isBusyRejection(runImport(atFirmB, 'c-personal'))).toBe(true);
    expect(isBusyRejection(runImport(atFirmB, 'c-side', 'firm-a'))).toBe(true);
    expect(isBusyRejection(runImport(atFirmB, 'c-emp-b', 'firm-b'))).toBe(true);

    // Working at own firm-c: trading for firm-c passes busy guard; personal & side firm-a still blocked.
    const atFirmC = makeWorld('firm-c');
    expect(isBusyRejection(runImport(atFirmC, 'c-own-c', 'firm-c'))).toBe(false);
    expect(isBusyRejection(runImport(atFirmC, 'c-own-personal'))).toBe(true);
    expect(isBusyRejection(runImport(atFirmC, 'c-own-side', 'firm-a'))).toBe(true);

    // Working a public shift: personal and side firm-a both blocked.
    const atPublic = makeWorld(null, true);
    expect(isBusyRejection(runImport(atPublic, 'c-pub-personal'))).toBe(true);
    expect(isBusyRejection(runImport(atPublic, 'c-pub-side', 'firm-a'))).toBe(true);
  });

  test('withOpeningEnterpriseOperatingPolicies derives fallback price from recipe inputs instead of skipping', () => {
    const owner = asAgentId('chef');
    const market = asLocationId('east-bazaar');
    const noodleShop = makeFirm({
      enterpriseId: 'noodle-shop',
      name: 'Noodle Shop',
      ownerAgentId: owner,
      placeId: market,
      productionRecipeId: 'cook-bowl-noodles',
    });
    const world = createWorldProjection({
      clock: { now: 0, tickDurationMs: 60_000 },
      locations: [
        {
          locationId: market,
          name: 'East Bazaar',
          kind: 'market',
          activityAffinities: ['trade'],
          capacity: 100,
        },
      ],
      agents: [
        {
          agentId: owner,
          locationId: market,
          physiology: { energy: 80, satiety: 80, health: 100 },
          educationScore: 0,
          balance: 10_000,
          residentialTier: 1,
          job: 'cook',
          inventory: {},
        },
      ],
      enterprises: [noodleShop],
    });

    const updated = withOpeningEnterpriseOperatingPolicies(world, 0, {
      recipes: [
        { id: 'make-noodles', inputs: { 挂面原料: 1 }, outputs: { 挂面: 1 } },
        { id: 'cook-bowl-noodles', inputs: { 挂面: 1, 蔬菜: 1 }, outputs: { 牛肉面: 1 } },
      ],
      referencePricesCents: { 挂面原料: 400, 蔬菜: 200 },
      fallbackMarkup: 0.25,
    });

    const sku = updated.enterprises['noodle-shop']?.operatingPolicy?.skus['牛肉面'];
    expect(sku).toBeDefined();
    // 挂面 = round(400 * 1.25) = 500; 牛肉面 = round((500 + 200) * 1.25) = 875.
    expect(sku?.retailPriceCents).toBe(875);
    // It opens with none, so it keeps what its counter holds.
    expect(sku?.targetStock).toBeUndefined();
    expect(sku?.targetShelf).toBeGreaterThan(0);
  });
});
