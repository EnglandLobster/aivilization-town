import { createAmmPool } from '@aivilization/economy';
import type { EnterpriseState } from '@aivilization/enterprise';
import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  createWorldProjection,
  dispatchWorldCommand,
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
});
