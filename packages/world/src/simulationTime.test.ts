import type { WorldAgentStateInput } from './projection';
import { asAgentId, asLocationId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import type { TownCalendarPolicy } from '@aivilization/society';
import {
  applyWorldEvent,
  assertAdvanceSimulationTimePayload,
  createWorldProjection,
  dispatchWorldCommand,
  type WorldCommandPolicies,
  type WorldEvent,
  type WorldProjection,
} from './index';

/** A system `AdvanceSimulationTime` command in the test simulation `sim-1`. */
const advanceCommand = (id: string, deltaMs: number, issuedAt: number) =>
  createCommandEnvelope({
    id,
    simulationId: 'sim-1',
    source: 'system',
    type: 'AdvanceSimulationTime',
    payload: { deltaMs },
    issuedAt,
  });

/** A resident with the common defaults; each test states only what differs. */
const agentState = (
  id: string,
  overrides: Partial<WorldAgentStateInput> = {},
): WorldAgentStateInput => ({
  agentId: asAgentId(id),
  physiology: { energy: 100, satiety: 80, health: 100 },
  educationScore: 0,
  balance: 0,
  residentialTier: 1,
  job: null,
  inventory: {},
  ...overrides,
});

const policies: WorldCommandPolicies = {
  satietyRecoveryByCommodity: {},
  maxSatiety: 100,
  wageCalculator: () => 0,
  laborCost: { energyCostPerHour: 0, satietyCostPerHour: 0 },
  criticalThresholds: { energy: 0, health: 0 },
};

describe('world simulation time', () => {
  test('creates a server-authoritative default clock on the world projection', () => {
    const projection = createWorldProjection({ agents: [] });

    expect(projection.clock).toEqual({ now: 0, tickDurationMs: 1000 });
  });

  test('allows simulations to seed the world projection clock', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1000, tickDurationMs: 250 },
    });

    expect(projection.clock).toEqual({ now: 1000, tickDurationMs: 250 });
  });

  test('dispatches AdvanceSimulationTime into a replayable SimulationTimeAdvanced event', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 1000, tickDurationMs: 250 },
    });

    const events = dispatchWorldCommand({
      command: advanceCommand('command-time-1', 250, 1000),
      projection,
      policies,
      nextSequence: 7,
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'command-time-1:event:0',
      commandId: 'command-time-1',
      type: 'SimulationTimeAdvanced',
      payload: {
        previous: { now: 1000, tickDurationMs: 250 },
        next: { now: 1250, tickDurationMs: 250 },
        deltaMs: 250,
      },
      occurredAt: 1000,
      sequence: 7,
    });

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.clock).toEqual({ now: 1250, tickDurationMs: 250 });
    expect(updated.agents).toEqual(projection.agents);
    expect(updated.rejectedActions).toEqual([]);
  });

  test('rejects invalid AdvanceSimulationTime payloads before mutating projection time', () => {
    expect(() => assertAdvanceSimulationTimePayload({ deltaMs: -1 })).toThrow(
      /AdvanceSimulationTime deltaMs/,
    );

    const projection = createWorldProjection({ agents: [] });
    expect(() =>
      dispatchWorldCommand({
        command: advanceCommand('command-time-invalid', Number.POSITIVE_INFINITY, 0),
        projection,
        policies,
        nextSequence: 1,
      }),
    ).toThrow(/AdvanceSimulationTime deltaMs/);
    expect(projection.clock).toEqual({ now: 0, tickDurationMs: 1000 });
  });
});

describe('regional land value and upkeep pricing', () => {
  const DAY_MS = 86_400_000;
  const landValuePolicy = {
    policyVersion: 'land-value-v1',
    updateCadenceMs: DAY_MS,
    baseline: 0,
    populationWeight: 2,
    liquidityWeight: 1,
    smoothingFactor: 0.4,
    minIndex: 0,
    maxIndex: 100,
  };
  const upkeepPolicyV2 = {
    policyVersion: 'residential-upkeep-v2',
    costs: [{ residentialTier: 2, currencyCostPerHour: 20 }],
    landValueCoefficientPerHour: 1,
  };

  const makeAgent = (agentId: string, locationId: ReturnType<typeof asLocationId>) => ({
    agentId: asAgentId(agentId),
    locationId,
    physiology: { energy: 80, satiety: 80, health: 90 },
    educationScore: 0,
    balance: 100_000,
    residentialTier: 2,
    job: null,
    inventory: {},
  });

  const createTwoRegionProjection = () =>
    createWorldProjection({
      locations: [
        {
          locationId: asLocationId('loc-downtown'),
          name: 'Downtown Homes',
          kind: 'residence',
          activityAffinities: [],
          capacity: null,
          regionId: 'downtown',
        },
        {
          locationId: asLocationId('loc-harbor'),
          name: 'Harbor Homes',
          kind: 'residence',
          activityAffinities: [],
          capacity: null,
          regionId: 'harbor',
        },
      ],
      agents: [
        makeAgent('agent-dt-1', asLocationId('loc-downtown')),
        makeAgent('agent-dt-2', asLocationId('loc-downtown')),
        makeAgent('agent-dt-3', asLocationId('loc-downtown')),
        makeAgent('agent-hb-1', asLocationId('loc-harbor')),
      ],
      moneySupply: 1_000_000,
      clock: { now: 0, tickDurationMs: 1000 },
    });

  const advanceCommand = (id: string, deltaMs: number, issuedAt: number) =>
    createCommandEnvelope({
      id,
      simulationId: 'sim-1',
      source: 'system',
      type: 'AdvanceSimulationTime',
      payload: { deltaMs },
      issuedAt,
    });

  test('W3 soak P1-1: domestic-cash land value never reads an outside AMM pool and stays affordable', () => {
    // The soak's pools: 55 goods at depth 400 put 2.74M yuan of outside reserves in one region,
    // which priced housing at 15.7-25.2 yuan an hour. `domestic-cash` reads residents' own cash.
    const withPool = (currencyReserve: number) =>
      createWorldProjection({
        locations: [
          {
            locationId: asLocationId('loc-downtown'),
            name: 'Downtown Homes',
            kind: 'residence',
            activityAffinities: [],
            capacity: null,
            regionId: 'downtown',
          },
          {
            locationId: asLocationId('loc-harbor'),
            name: 'Harbor Homes',
            kind: 'residence',
            activityAffinities: [],
            capacity: null,
            regionId: 'harbor',
          },
        ],
        agents: [
          {
            ...makeAgent('agent-dt-1', asLocationId('loc-downtown')),
            residentialTier: 1,
            balance: 900,
          },
          {
            ...makeAgent('agent-dt-2', asLocationId('loc-downtown')),
            residentialTier: 1,
            balance: 600,
          },
          {
            ...makeAgent('agent-hb-1', asLocationId('loc-harbor')),
            residentialTier: 1,
            balance: 300,
          },
        ],
        marketPools: [
          { commodity: 'Food', commodityReserve: 400, currencyReserve, regionId: 'downtown' },
        ],
        moneySupply: 1_800 + currencyReserve,
        clock: { now: 0, tickDurationMs: 1000 },
      });
    const metroUpkeep = {
      policyVersion: 'residential-upkeep-v2',
      costs: [{ residentialTier: 1, currencyCostPerHour: 0 }],
      landValueCoefficientPerHour: 0.03,
    };
    const run = (currencyReserve: number, liquiditySource?: 'domestic-cash') =>
      dispatchWorldCommand({
        command: advanceCommand(`command-p1-${currencyReserve}`, 3 * DAY_MS, 0),
        projection: withPool(currencyReserve),
        policies: {
          ...policies,
          residentialUpkeep: metroUpkeep,
          landValue: {
            ...landValuePolicy,
            ...(liquiditySource === undefined ? {} : { liquiditySource }),
          },
        },
        nextSequence: 7,
      });
    const deep = run(2_742_855, 'domestic-cash');
    const shallow = run(1, 'domestic-cash');
    const downtown = deep.filter(
      (event) => event.type === 'RegionalLandValueUpdated' && event.payload.regionId === 'downtown',
    );
    // The recorded liquidity is the residents' cash in the region (900 + 600), not the pool.
    expect(downtown[0]?.payload).toMatchObject({ marketLiquidity: 1_500, agentCount: 2 });
    // The outside pool's depth moves nothing: the same land values and the same charges.
    const charges = (events: typeof deep) =>
      events
        .filter((event) => event.type === 'ResidentialUpkeepCharged')
        .map((event) => [event.payload.agentId, event.payload.amount]);
    expect(charges(deep)).toEqual(charges(shallow));
    // Affordable across midnight: at most 0.03 x 100 x 24 = 72 yuan a day, far below the soak's
    // 377-604 yuan a day; at this town's index it is a few yuan a day.
    for (const [, amount] of charges(deep)) expect(amount as number).toBeLessThan(15);
    // The legacy reading (absent source) still reads the pool, byte for byte as before.
    const legacy = run(2_742_855).filter(
      (event) => event.type === 'RegionalLandValueUpdated' && event.payload.regionId === 'downtown',
    );
    expect((legacy[0]?.payload as { marketLiquidity?: number } | undefined)?.marketLiquidity).toBe(
      2_742_855,
    );
  });

  test('updates per-region land value indices on cadence and prices upkeep segments with them', () => {
    const projection = createTwoRegionProjection();

    const events = dispatchWorldCommand({
      command: advanceCommand('command-lv-1', 2 * DAY_MS, 0),
      projection,
      policies: { ...policies, residentialUpkeep: upkeepPolicyV2, landValue: landValuePolicy },
      nextSequence: 7,
    });

    const landValueEvents = events.filter((event) => event.type === 'RegionalLandValueUpdated');
    // Two crossed daily boundaries x two regions, downtown before harbor, day 1 before day 2.
    expect(
      landValueEvents.map((event) => [event.payload.regionId, event.payload.settledAt]),
    ).toEqual([
      ['downtown', DAY_MS],
      ['harbor', DAY_MS],
      ['downtown', 2 * DAY_MS],
      ['harbor', 2 * DAY_MS],
    ]);
    // Day 1: raw = 2*sqrt(count); smoothed 0.4 from baseline 0.
    expect(landValueEvents[0]?.payload).toMatchObject({
      previousIndex: 0,
      agentCount: 3,
      marketLiquidity: 0,
      policyVersion: 'land-value-v1',
      reason: 'land-value-cadence',
    });
    expect(landValueEvents[0]?.payload.nextIndex).toBeCloseTo(0.4 * 2 * Math.sqrt(3), 8);
    expect(landValueEvents[1]?.payload.nextIndex).toBeCloseTo(0.8, 8);
    // Day 2 lerps from day 1 values.
    const downtownDay1 = landValueEvents[0]?.payload.nextIndex ?? 0;
    expect(landValueEvents[2]?.payload.previousIndex).toBeCloseTo(downtownDay1, 8);

    // Charges: segment 1 (before the first boundary) is flat v1 pricing;
    // segment 2 prices each region with its day-1 index.
    const charges = events.filter((event) => event.type === 'ResidentialUpkeepCharged');
    expect(charges).toHaveLength(8);
    // money-cents-v1: each span charges the floor of the cumulative upkeep at its end less that
    // at its start (day 1 is [0, 24 h), day 2 is [24 h, 48 h)).
    const downtownDayOneIndex = 0.8 * Math.sqrt(3);
    const spanCharge = (rate: number) => Math.floor(rate * 48) - Math.floor(rate * 24);
    const dt1Charges = charges.filter((event) => event.payload.agentId === 'agent-dt-1');
    expect(dt1Charges[0]?.payload.amount).toBe(20 * 24);
    expect(dt1Charges[1]?.payload.amount).toBe(spanCharge(20 + downtownDayOneIndex));
    const hb1Charges = charges.filter((event) => event.payload.agentId === 'agent-hb-1');
    expect(hb1Charges[1]?.payload.amount).toBe(spanCharge(20 + 0.8));
    expect(dt1Charges[1]?.payload.amount).toBeGreaterThan(hb1Charges[1]?.payload.amount ?? 0);

    // Replay derives the same slice and every charge stays a money-supply burn.
    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.regionalLandValues?.downtown).toBeCloseTo(
      landValueEvents[2]?.payload.nextIndex ?? Number.NaN,
      8,
    );
    expect(updated.regionalLandValues?.harbor).toBeCloseTo(
      landValueEvents[3]?.payload.nextIndex ?? Number.NaN,
      8,
    );
    const totalCharged = charges.reduce((sum, event) => sum + event.payload.amount, 0);
    expect(updated.moneySupply).toBe(1_000_000 - totalCharged);
  });

  test('prices upkeep by the region lived in: merged advance equals step-by-step across an in-advance move', () => {
    // Regression: the upkeep block used to price the WHOLE settlement
    // interval at the pre-advance region, so a merged multi-day advance
    // diverged from per-cadence settlement when a travel arrival relocated
    // the agent across regions mid-window.
    const build = () =>
      createWorldProjection({
        locations: [
          {
            locationId: asLocationId('loc-downtown'),
            name: 'Downtown Homes',
            kind: 'residence',
            activityAffinities: [],
            capacity: null,
            regionId: 'downtown',
          },
          {
            locationId: asLocationId('loc-harbor'),
            name: 'Harbor Homes',
            kind: 'residence',
            activityAffinities: [],
            capacity: null,
            regionId: 'harbor',
          },
        ],
        agents: [
          makeAgent('agent-mover', asLocationId('loc-downtown')),
          makeAgent('agent-stay', asLocationId('loc-harbor')),
          // A second harbor resident makes the regions' day-1 indices differ
          // (downtown 0.8 vs harbor 0.8*sqrt(2)), so pricing day 2 at the WRONG
          // region would numerically diverge and the test catches the bug.
          makeAgent('agent-stay-2', asLocationId('loc-harbor')),
        ],
        moneySupply: 1_000_000,
        clock: { now: 0, tickDurationMs: 1000 },
        transitByAgent: {
          'agent-mover': {
            agentId: asAgentId('agent-mover'),
            fromLocationId: asLocationId('loc-downtown'),
            toLocationId: asLocationId('loc-harbor'),
            routeLocationIds: [],
            spatialPolicyVersion: 'spatial-v1',
            baseTravelDurationSeconds: 1,
            congestionMultiplier: 1,
            travelDurationSeconds: 1,
            arrivesAt: DAY_MS,
            departedAt: 0,
            reason: 'travel',
          },
        },
      });
    const pol = { ...policies, residentialUpkeep: upkeepPolicyV2, landValue: landValuePolicy };
    const chargesOf = (events: readonly WorldEvent[], agentId: string) =>
      events
        .filter(
          (event) => event.type === 'ResidentialUpkeepCharged' && event.payload.agentId === agentId,
        )
        .map((event) =>
          event.type === 'ResidentialUpkeepCharged' ? event.payload.amount : Number.NaN,
        );

    // Step-by-step: two one-day advances with the fold between them.
    const stepped = build();
    const day1 = dispatchWorldCommand({
      command: advanceCommand('command-region-step-1', DAY_MS, 0),
      projection: stepped,
      policies: pol,
      nextSequence: 1,
    });
    const afterDay1 = day1.reduce(applyWorldEvent, stepped);
    const day2 = dispatchWorldCommand({
      command: advanceCommand('command-region-step-2', DAY_MS, DAY_MS),
      projection: afterDay1,
      policies: pol,
      nextSequence: 100,
    });

    // Merged: one two-day advance from the identical projection.
    const merged = dispatchWorldCommand({
      command: advanceCommand('command-region-merged', 2 * DAY_MS, 0),
      projection: build(),
      policies: pol,
      nextSequence: 1,
    });

    for (const agentId of ['agent-mover', 'agent-stay']) {
      const stepCharges = [...chargesOf(day1, agentId), ...chargesOf(day2, agentId)];
      const mergedCharges = chargesOf(merged, agentId);
      // Multi-cadence equivalence: identical charge sequences.
      expect(mergedCharges).toEqual(stepCharges);
      expect(stepCharges).toHaveLength(2);
    }
    // The two days genuinely price in different regions for the mover: day 1
    // is flat v1 pricing (no index snapshot exists yet), day 2 prices with
    // the harbor region's day-1 land value index — without the fix the merged
    // advance priced day 2 at downtown and diverged. So the equivalence above
    // is not vacuous.
    const moverCharges = chargesOf(merged, 'agent-mover');
    expect(moverCharges[0]).toBe(20 * 24);
    expect(moverCharges[1]).not.toBeCloseTo(moverCharges[0] ?? Number.NaN, 6);
    // Harbor day-1 index: population weight 2 x sqrt(2 residents — the move
    // is not yet visible to the day-1 boundary), smoothed 0.4 from baseline 0
    // = 0.8*sqrt(2). Priced at downtown (0.8) the same segment would yield
    // (20+0.8)*24 — a visible divergence.
    expect(moverCharges[1]).toBe(
      Math.floor((20 + 0.8 * Math.sqrt(2)) * 48) - Math.floor((20 + 0.8 * Math.sqrt(2)) * 24),
    );
  });

  test('keeps flat v1 pricing and emits no land value events without a land value policy', () => {
    const projection = createTwoRegionProjection();

    const events = dispatchWorldCommand({
      command: advanceCommand('command-lv-2', DAY_MS, 0),
      projection,
      policies: { ...policies, residentialUpkeep: upkeepPolicyV2 },
      nextSequence: 7,
    });

    expect(events.some((event) => event.type === 'RegionalLandValueUpdated')).toBe(false);
    const charges = events.filter((event) => event.type === 'ResidentialUpkeepCharged');
    expect(charges).toHaveLength(4);
    for (const charge of charges) {
      expect(charge.payload.amount).toBeCloseTo(20 * 24, 8);
    }
  });

  test('ignores the land value index when the upkeep policy has no coefficient', () => {
    const projection = createTwoRegionProjection();

    const events = dispatchWorldCommand({
      command: advanceCommand('command-lv-3', 2 * DAY_MS, 0),
      projection,
      policies: {
        ...policies,
        residentialUpkeep: { costs: [{ residentialTier: 2, currencyCostPerHour: 20 }] },
        landValue: landValuePolicy,
      },
      nextSequence: 7,
    });

    expect(events.filter((event) => event.type === 'RegionalLandValueUpdated')).toHaveLength(4);
    const charges = events.filter((event) => event.type === 'ResidentialUpkeepCharged');
    expect(charges).toHaveLength(8);
    for (const charge of charges) {
      expect(charge.payload.amount).toBeCloseTo(20 * 24, 8);
    }
  });

  test('a merged multi-cadence advance settles identically to step-by-step advances', () => {
    const runAndCollect = (steps: readonly number[]) => {
      let projection = createTwoRegionProjection();
      const collected: { type: string; payload: unknown }[] = [];
      let nextSequence = 7;
      for (const [index, deltaMs] of steps.entries()) {
        const events = dispatchWorldCommand({
          command: advanceCommand(`command-lv-equiv-${index}`, deltaMs, 0),
          projection,
          policies: { ...policies, residentialUpkeep: upkeepPolicyV2, landValue: landValuePolicy },
          nextSequence,
        });
        nextSequence += events.length;
        for (const event of events) {
          if (
            event.type === 'RegionalLandValueUpdated' ||
            event.type === 'ResidentialUpkeepCharged'
          ) {
            collected.push({ type: event.type, payload: event.payload });
          }
        }
        projection = events.reduce(applyWorldEvent, projection);
      }
      return { collected, projection };
    };

    const merged = runAndCollect([2 * DAY_MS]);
    const stepped = runAndCollect([DAY_MS, DAY_MS]);

    // Within one advance all land value events precede the settlement charges,
    // so cross-type ordering differs from stepped runs by construction; and a
    // merged advance settles each agent's segments contiguously while stepped
    // runs interleave agents across steps. The semantic equivalence is the
    // land value payload sequence plus per-agent charge sequence identity.
    const byType = (collected: typeof merged.collected, type: string) =>
      collected.filter((event) => event.type === type);
    // Each carried accounting transaction's id is its event's id; merged and stepped advances
    // issue different event envelopes by construction, so compare the charge facts and balanced
    // entries without requiring the carrying event's id to match.
    const withoutTransactionIds = (payload: unknown) => {
      const record = payload as { transactions?: unknown } & Record<string, unknown>;
      if (!Array.isArray(record.transactions)) return payload;
      return {
        ...record,
        transactions: record.transactions.map((transaction) => {
          const rest = { ...(transaction as Record<string, unknown>) };
          delete rest['transactionId'];
          return rest;
        }),
      };
    };
    const chargesByAgent = (collected: typeof merged.collected) => {
      const grouped = new Map<string, unknown[]>();
      for (const event of byType(collected, 'ResidentialUpkeepCharged')) {
        const agentId = (event.payload as { agentId: string }).agentId;
        grouped.set(agentId, [
          ...(grouped.get(agentId) ?? []),
          withoutTransactionIds(event.payload),
        ]);
      }
      return grouped;
    };
    expect(byType(merged.collected, 'RegionalLandValueUpdated')).toEqual(
      byType(stepped.collected, 'RegionalLandValueUpdated'),
    );
    expect(chargesByAgent(merged.collected)).toEqual(chargesByAgent(stepped.collected));
    expect(merged.projection.regionalLandValues).toEqual(stepped.projection.regionalLandValues);
    expect(merged.projection.moneySupply).toBe(stepped.projection.moneySupply);
    for (const agentId of ['agent-dt-1', 'agent-dt-2', 'agent-dt-3', 'agent-hb-1']) {
      expect(merged.projection.agents[agentId]?.balance).toBe(
        stepped.projection.agents[agentId]?.balance,
      );
    }
  });
});

describe('regional land value cadence regressions', () => {
  const DAY_MS = 86_400_000;

  const advance = (
    projection: ReturnType<typeof createWorldProjection>,
    id: string,
    deltaMs: number,
    policies: WorldCommandPolicies,
    nextSequence: number,
  ) =>
    dispatchWorldCommand({
      command: createCommandEnvelope({
        id,
        simulationId: 'sim-1',
        source: 'system',
        type: 'AdvanceSimulationTime',
        payload: { deltaMs },
        issuedAt: 0,
      }),
      projection,
      policies,
      nextSequence,
    });

  test('evolves regional inputs at each land value boundary (merged == stepped)', () => {
    const landValuePolicy = {
      policyVersion: 'land-value-v1',
      updateCadenceMs: DAY_MS,
      baseline: 0,
      populationWeight: 0,
      liquidityWeight: 1,
      smoothingFactor: 1,
      minIndex: 0,
      maxIndex: 100,
    };
    const externalMarketPolicy = {
      policyVersion: 'external-market-test-v1',
      cadenceMs: DAY_MS,
      commodityReserveFloor: 1,
      commodityReserveCeiling: 10_000,
      currencyReserveFloor: 1000,
      currencyReserveCeiling: 100_000,
      maxAdjustmentRatioPerCadence: 1,
    };
    const testPolicies: WorldCommandPolicies = {
      ...policies,
      landValue: landValuePolicy,
      externalMarket: externalMarketPolicy,
    };
    const makeProjection = () =>
      createWorldProjection({
        agents: [],
        marketPools: [{ commodity: 'Food', commodityReserve: 10, currencyReserve: 100 }],
        clock: { now: 0, tickDurationMs: 1000 },
      });

    // Merged: one advance crossing two land value and two rebalance boundaries.
    const mergedEvents = advance(
      makeProjection(),
      'command-lv-merged',
      2 * DAY_MS,
      testPolicies,
      1,
    );
    const mergedLiquidity = mergedEvents
      .filter((event) => event.type === 'RegionalLandValueUpdated')
      .map((event) => event.payload.marketLiquidity);

    // Stepped: two daily advances; the second observes the first rebalance.
    let steppedProjection = makeProjection();
    const steppedLiquidity: number[] = [];
    let nextSequence = 1;
    for (const [index] of [0, 1].entries()) {
      const events = advance(
        steppedProjection,
        `command-lv-stepped-${index}`,
        DAY_MS,
        testPolicies,
        nextSequence,
      );
      nextSequence += events.length;
      steppedLiquidity.push(
        ...events
          .filter((event) => event.type === 'RegionalLandValueUpdated')
          .map((event) => event.payload.marketLiquidity),
      );
      steppedProjection = events.reduce(applyWorldEvent, steppedProjection);
    }

    // The first boundary sees the pre-rebalance reserve (100); the second must
    // observe the rebalance that completed at the first boundary (100 -> 200).
    expect(mergedLiquidity).toEqual([100, 200]);
    expect(mergedLiquidity).toEqual(steppedLiquidity);
  });
});

describe('town calendar and passive decay', () => {
  const DAY = 86_400_000;
  const calendarPolicy: TownCalendarPolicy = {
    policyVersion: 'town-calendar-v1',
    dayLengthMs: DAY,
    phases: [
      { phase: 'night', startFraction: 0 },
      { phase: 'dawn', startFraction: 0.175 },
      { phase: 'day', startFraction: 0.3 },
      { phase: 'dusk', startFraction: 0.8 },
      { phase: 'evening', startFraction: 0.875 },
    ],
    physiologicalDecay: { energyPerHour: 6.25, satietyPerHour: 12.5 },
  };
  const calendarPolicies: WorldCommandPolicies = { ...policies, calendar: calendarPolicy };

  function advanceCalendar(
    projection: WorldProjection,
    commandId: string,
    deltaMs: number,
    issuedAt: number,
    overridePolicies: WorldCommandPolicies = calendarPolicies,
  ) {
    return dispatchWorldCommand({
      command: createCommandEnvelope({
        id: commandId,
        simulationId: 'sim-1',
        source: 'system',
        type: 'AdvanceSimulationTime',
        payload: { deltaMs },
        issuedAt,
      }),
      projection,
      policies: overridePolicies,
      nextSequence: 1,
    });
  }

  test('emits one TownDayPhaseChanged per crossed phase start, in order, with exact times', () => {
    const projection = createWorldProjection({
      agents: [],
      clock: { now: 0, tickDurationMs: DAY },
    });
    const events = advanceCalendar(projection, 'command-calendar-day', DAY, DAY);

    expect(events.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
      'TownDayPhaseChanged',
    ]);
    const transitions = events.slice(1).map((event) => event.payload);
    expect(transitions).toEqual([
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'night',
        phase: 'dawn',
        startedAtMs: 15_120_000,
        endsAtMs: 25_920_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'dawn',
        phase: 'day',
        startedAtMs: 25_920_000,
        endsAtMs: 69_120_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'day',
        phase: 'dusk',
        startedAtMs: 69_120_000,
        endsAtMs: 75_600_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 0,
        previousPhase: 'dusk',
        phase: 'evening',
        startedAtMs: 75_600_000,
        endsAtMs: 86_400_000,
      },
      {
        policyVersion: 'town-calendar-v1',
        dayIndex: 1,
        previousPhase: 'evening',
        phase: 'night',
        startedAtMs: 86_400_000,
        endsAtMs: 101_520_000,
      },
    ]);

    const updated = events.reduce(applyWorldEvent, projection);
    expect(updated.calendar).toEqual({ dayIndex: 1, phase: 'night', since: 86_400_000 });

    // Replaying the recorded stream reproduces the slice; redispatching the
    // same command regenerates the identical events (pure clock function).
    const replayed = events.reduce(
      applyWorldEvent,
      createWorldProjection({
        agents: [],
        clock: { now: 0, tickDurationMs: DAY },
      }),
    );
    expect(replayed.calendar).toEqual(updated.calendar);
    expect(
      advanceCalendar(
        createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: DAY } }),
        'command-calendar-day',
        DAY,
        DAY,
      ),
    ).toEqual(events);
  });

  test('treats phase boundaries as half-open: exact-at-to emits, exact-at-from does not', () => {
    const base = () =>
      createWorldProjection({ agents: [], clock: { now: 0, tickDurationMs: 1000 } });

    // Advance exactly onto the dawn boundary: the transition is reached.
    const onto = advanceCalendar(base(), 'command-calendar-boundary', 15_120_000, 15_120_000);
    expect(onto.map((event) => event.type)).toEqual([
      'SimulationTimeAdvanced',
      'TownDayPhaseChanged',
    ]);

    // Advance one millisecond short of it: nothing yet.
    const short = advanceCalendar(base(), 'command-calendar-short', 15_119_999, 15_119_999);
    expect(short.map((event) => event.type)).toEqual(['SimulationTimeAdvanced']);

    // A later advance starting exactly at the boundary does not re-emit it.
    const settled = onto.reduce(applyWorldEvent, base());
    const next = createWorldProjection({
      agents: [],
      clock: { now: 15_120_000, tickDurationMs: 1000 },
      ...(settled.calendar === undefined ? {} : { calendar: settled.calendar }),
    });
    const after = advanceCalendar(next, 'command-calendar-after', 1000, 15_121_000);
    expect(after.map((event) => event.type)).toEqual(['SimulationTimeAdvanced']);
  });
});
