import { describe, expect, test } from 'vitest';
import {
  asAgentId,
  asCommandId,
  asCommandIdempotencyKey,
  asLocationId,
  asSimulationId,
  createEventEnvelope,
  type CommandEnvelope,
} from '@aivilization/sim-core';
import { dispatchWorldCommand, type WorldCommandPolicies } from './agentActions';
import type { WorldEvent } from './events';
import {
  applyOutworkEvent,
  OUTWORK_VERSION,
  outworkCadenceFacts,
  readOutworkByAgent,
  type OutworkTerms,
} from './outwork';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

const TERMS: OutworkTerms = {
  version: OUTWORK_VERSION,
  gatewayLocationId: 'county-gate',
  destinations: [
    {
      id: 'prefecture-factory',
      name: '地级市电子厂',
      distanceKm: 80,
      oneWayTravelMs: 4 * HOUR_MS,
      oneWayFareCents: 3_500,
      dailyWageCents: 22_000,
      dailyLivingCostCents: 5_000,
      minStayDays: 3,
      maxStayDays: 90,
      remitFeeCents: 500,
    },
  ],
};

function makePolicies(): WorldCommandPolicies {
  return {
    satietyRecoveryByCommodity: {},
    maxSatiety: 100,
    wageCalculator: () => 15_000,
    laborCost: { energyCostPerHour: 5, satietyCostPerHour: 3 },
    criticalThresholds: { energy: 0, health: 0 },
    outwork: TERMS,
  };
}

function makeWorld(): WorldProjection {
  return createWorldProjection({
    moneySupply: 150_000,
    locations: [
      {
        locationId: asLocationId('county-gate'),
        name: '镇口',
        kind: 'social',
        capacity: null,
        activityAffinities: [],
      },
      {
        locationId: asLocationId('county-square'),
        name: '广场',
        kind: 'social',
        capacity: null,
        activityAffinities: [],
      },
    ],
    agents: [
      {
        agentId: asAgentId('worker'),
        balance: 50_000,
        locationId: asLocationId('county-gate'),
        residenceLocationId: null,
        inventory: {},
        job: null,
        physiology: { satiety: 100, energy: 100, health: 100 },
        educationScore: 0,
        residentialTier: 1,
      },
      {
        agentId: asAgentId('family'),
        balance: 100_000,
        locationId: asLocationId('county-gate'),
        residenceLocationId: null,
        inventory: {},
        job: null,
        physiology: { satiety: 100, energy: 100, health: 100 },
        educationScore: 0,
        residentialTier: 1,
      },
    ],
  });
}

function dispatch(
  projection: WorldProjection,
  actorId: string,
  type: CommandEnvelope['type'],
  payload: unknown,
  seq = 1,
): { readonly events: readonly WorldEvent[]; readonly next: WorldProjection } {
  const events = dispatchWorldCommand({
    projection,
    policies: makePolicies(),
    nextSequence: seq,
    command: {
      id: asCommandId(`cmd-${seq}`),
      simulationId: asSimulationId('outwork-test'),
      idempotencyKey: asCommandIdempotencyKey(`idem-${seq}`),
      actorId: asAgentId(actorId),
      source: 'agent-runtime',
      type,
      payload,
      issuedAt: projection.clock.now,
    },
  });
  let next = projection;
  for (const event of events) next = applyWorldEvent(next, event);
  return { events, next };
}

function settleCadence(
  world: WorldProjection,
  from: number,
  to: number,
): {
  readonly facts: ReturnType<typeof outworkCadenceFacts>;
  readonly next: WorldProjection;
} {
  const facts = outworkCadenceFacts(world, from, to);
  let next = world;
  let seq = 100;
  for (const fact of facts) {
    const ev = createEventEnvelope({
      id: `cadence:${fact.key}:${fact.type}`,
      simulationId: asSimulationId('outwork-test'),
      commandId: asCommandId(`cadence:${fact.key}`),
      type: fact.type,
      occurredAt: fact.at,
      sequence: seq++,
      payload: fact.payload,
    }) as unknown as WorldEvent;
    next = applyOutworkEvent(next, ev) ?? next;
  }
  return { facts, next };
}

describe('outwork-v1', () => {
  test('single-step and 1-hour segmented cadence advances produce identical facts and state', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(start, 'worker', 'AgentOutwork', {
      action: 'depart',
      destinationId: 'prefecture-factory',
      days: 5,
    });
    expect(departed.agents['worker']!.balance).toBe(46_500);
    expect(departed.moneySupply).toBe(146_500);

    // Whole 7-day jump at once
    const single = settleCadence(departed, 0, 7 * DAY_MS);

    // 1-hour segmented jumps
    let segmentedWorld = departed;
    const segmentedFacts: ReturnType<typeof outworkCadenceFacts>[number][] = [];
    for (let t = 0; t < 7 * DAY_MS; t += HOUR_MS) {
      const step = settleCadence(segmentedWorld, t, t + HOUR_MS);
      segmentedFacts.push(...step.facts);
      segmentedWorld = step.next;
    }

    expect(segmentedFacts).toEqual(single.facts);
    expect(segmentedWorld).toEqual(single.next);

    // Conservation: 5d * 170 net = 850 - 35 outbound - 35 return = +780 net (78_000 cents)
    expect(readOutworkByAgent(single.next)?.['worker']).toBeUndefined();
    expect(single.next.agents['worker']!.balance).toBe(50_000 + 78_000);
    expect(single.next.moneySupply).toBe(150_000 + 78_000);
  });

  test('remit with fee, early return, and away-from-town command guard conserve moneySupply', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 10 },
      1,
    );

    // In-town command rejected while away
    const moved = dispatch(
      departed,
      'worker',
      'AgentMoveTo',
      { targetLocationId: 'county-square' },
      2,
    );
    expect(moved.events[0]?.type).toBe('ActionRejected');

    // Settle 3 days -> arrived + 2 days worked (34_000 outside balance)
    const { next: working } = settleCadence(departed, 0, 3 * DAY_MS);
    expect(readOutworkByAgent(working)?.['worker']?.outsideBalanceCents).toBe(34_000);
    expect(working.moneySupply).toBe(146_500); // unchanged while money sits outside

    // Remit 20_000 (200 元) with 500 (5 元) outside fee -> family +20_000, moneySupply +20_000, outside -20_500
    const { next: remitted } = dispatch(
      { ...working, clock: { ...working.clock, now: 3 * DAY_MS } },
      'worker',
      'AgentOutwork',
      { action: 'remit', recipientId: 'family', amount: 20_000 },
      3,
    );
    expect(remitted.agents['family']!.balance).toBe(120_000);
    expect(remitted.moneySupply).toBe(166_500);
    expect(readOutworkByAgent(remitted)?.['worker']?.outsideBalanceCents).toBe(13_500);

    // Early return: pays 3_500 return fare from outside balance (10_000 left), arrives +4h later
    const { next: returning } = dispatch(
      remitted,
      'worker',
      'AgentOutwork',
      { action: 'return' },
      4,
    );
    expect(readOutworkByAgent(returning)?.['worker']?.phase).toBe('returning');
    expect(readOutworkByAgent(returning)?.['worker']?.outsideBalanceCents).toBe(10_000);
    expect(returning.moneySupply).toBe(166_500);

    const { next: returned } = settleCadence(returning, 3 * DAY_MS, 3 * DAY_MS + 5 * HOUR_MS);
    expect(readOutworkByAgent(returned)?.['worker']).toBeUndefined();
    expect(returned.agents['worker']!.balance).toBe(46_500 + 10_000);
    expect(returned.moneySupply).toBe(166_500 + 10_000);
    // Total domestic moneySupply delta: -3_500 (out) + 20_000 (remit) + 10_000 (home) = +26_500
    // = 2d * 17_000 (34_000) - 3_500 (out) - 3_500 (back) - 500 (remit fee) = 26_500!
    expect(returned.moneySupply - start.moneySupply).toBe(26_500);
  });
});
