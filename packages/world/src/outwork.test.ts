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
  isAgentOnOutwork,
  OUTWORK_VERSION,
  outworkCadenceFacts,
  readOutworkByAgent,
  type OutworkTerms,
} from './outwork';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function makeTerms(): OutworkTerms {
  return {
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
      },
    ],
  };
}

const V2_TERMS = makeTerms();

function makePolicies(terms: OutworkTerms): WorldCommandPolicies {
  return {
    satietyRecoveryByCommodity: {},
    maxSatiety: 100,
    wageCalculator: () => 15_000,
    laborCost: { energyCostPerHour: 5, satietyCostPerHour: 3 },
    criticalThresholds: { energy: 0, health: 0 },
    outwork: terms,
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
  terms: OutworkTerms = V2_TERMS,
): { readonly events: readonly WorldEvent[]; readonly next: WorldProjection } {
  const events = dispatchWorldCommand({
    projection,
    policies: makePolicies(terms),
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

describe('outwork-v2 (new gen2 towns)', () => {
  test('single-step and 1-hour segmented cadence advances produce identical facts and state', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    expect(departed.agents['worker']!.balance).toBe(46_500);
    expect(departed.moneySupply).toBe(146_500);
    const record = readOutworkByAgent(departed)?.['worker'];
    expect(record?.version).toBe(OUTWORK_VERSION);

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

    // 5d * 170 net = 850 paid into own account, minus 35 outbound and 35 return fares = +780.
    expect(single.facts.filter((fact) => fact.type === 'ResidentOutworkWageSettled')).toHaveLength(
      5,
    );
    for (const fact of single.facts)
      if (fact.type === 'ResidentOutworkWageSettled') {
        expect(fact.payload.netCents).toBe(17_000);
        expect(fact.payload.transaction?.reason).toBe('outwork-wage');
        expect(fact.payload.transaction?.entries.some((e) => e.account.sector === 'external')).toBe(
          true,
        );
        expect(fact.payload.transaction?.entries.some((e) => e.account.sector === 'agent')).toBe(
          true,
        );
      }
    expect(readOutworkByAgent(single.next)?.['worker']).toBeUndefined();
    expect(single.next.agents['worker']!.balance).toBe(50_000 + 78_000);
    expect(single.next.moneySupply).toBe(150_000 + 78_000);
    expect(single.next.agents['family']!.balance).toBe(100_000);
  });

  test('outwork-v2 early return allows pro-rata wages to cover return fare and keeps exact money conservation', () => {
    const base = makeWorld();
    const start: WorldProjection = {
      ...base,
      moneySupply: 3_500,
      agents: {
        ...base.agents,
        worker: { ...base.agents['worker']!, balance: 3_500 },
        family: { ...base.agents['family']!, balance: 0 },
      },
    };
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    expect(departed.agents['worker']!.balance).toBe(0);

    // Advance 16h: arrived at 4h, worked 12h (half a day = 11_000 wage - 2_500 living = 8_500 net).
    const { next: working } = settleCadence(departed, 0, 16 * HOUR_MS);
    expect(working.agents['worker']!.balance).toBe(0);

    const ret = dispatch(
      { ...working, clock: { ...working.clock, now: 16 * HOUR_MS } },
      'worker',
      'AgentOutwork',
      { action: 'return' },
      2,
      V2_TERMS,
    );
    expect(ret.events.map((e) => e.type)).toEqual([
      'ResidentOutworkWageSettled',
      'ResidentOutworkReturnStarted',
    ]);
    // 0 + 8_500 pro-rata - 3_500 return fare = 5_000.
    expect(ret.next.agents['worker']!.balance).toBe(5_000);
    // moneySupply: 3_500 - 3_500 (out fare) + 8_500 (pro-rata wage) - 3_500 (return fare) = 5_000.
    expect(ret.next.moneySupply).toBe(5_000);
    const totalBalances = Object.values(ret.next.agents).reduce((s, a) => s + a.balance, 0);
    expect(totalBalances).toBe(ret.next.moneySupply);
  });

  test('temporary home leave keeps the outside job, pauses wages, pays real fares, and can return to work', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    const { next: atLeaveTime } = settleCadence(departed, 0, 3 * DAY_MS);
    const beforeLeave = readOutworkByAgent(atLeaveTime)?.['worker'];
    expect(beforeLeave?.settledDays).toBe(2);
    expect(atLeaveTime.agents['worker']!.balance).toBe(50_000 - 3_500 + 2 * 17_000);

    const leaveAt = 3 * DAY_MS;
    const leave = dispatch(
      { ...atLeaveTime, clock: { ...atLeaveTime.clock, now: leaveAt } },
      'worker',
      'AgentOutwork',
      { action: 'leave' },
      2,
      V2_TERMS,
    );
    expect(leave.events[0]?.type).toBe('ResidentOutworkHomeLeaveStarted');
    const leaving = readOutworkByAgent(leave.next)?.['worker'];
    expect(leaving?.phase).toBe('homeward');
    expect(leaving?.arrivesHomeAt).toBe(leaveAt + 4 * HOUR_MS);
    expect(leave.next.agents['worker']!.balance).toBe(80_500 - 3_500);
    expect(leave.next.moneySupply).toBe(150_000 - 3_500 + 34_000 - 3_500);

    // Homeward travel has no wages; arrival puts the resident physically back in town with the
    // outside job record still open, and wages stay paused while on leave.
    const homeSingle = settleCadence(leave.next, leaveAt, leaveAt + 2 * DAY_MS);
    expect(homeSingle.facts.map((fact) => fact.type)).toEqual(['ResidentOutworkArrivedHome']);
    expect(homeSingle.next.agents['worker']!.locationId).toBe('county-gate');
    const onLeave = readOutworkByAgent(homeSingle.next)?.['worker'];
    expect(onLeave?.phase).toBe('on-leave');
    expect(onLeave?.settledDays).toBe(2);
    expect(isAgentOnOutwork(homeSingle.next, 'worker')).toBe(false);
    expect(homeSingle.next.agents['worker']!.balance).toBe(77_000);

    let segmentedWorld = leave.next;
    const segmentedFacts: ReturnType<typeof outworkCadenceFacts>[number][] = [];
    for (let t = leaveAt; t < leaveAt + 2 * DAY_MS; t += HOUR_MS) {
      const step = settleCadence(segmentedWorld, t, Math.min(t + HOUR_MS, leaveAt + 2 * DAY_MS));
      segmentedFacts.push(...step.facts);
      segmentedWorld = step.next;
    }
    expect(segmentedFacts).toEqual(homeSingle.facts);
    expect(segmentedWorld).toEqual(homeSingle.next);

    // Return to work pays the outbound fare again and resumes exactly the remaining days on a new
    // work segment starting at arrival.
    const returnAt = leaveAt + 2 * DAY_MS;
    const back = dispatch(
      { ...homeSingle.next, clock: { ...homeSingle.next.clock, now: returnAt } },
      'worker',
      'AgentOutwork',
      { action: 'return-to-work' },
      3,
      V2_TERMS,
    );
    expect(back.events[0]?.type).toBe('ResidentOutworkReturnToWorkStarted');
    expect(readOutworkByAgent(back.next)?.['worker']?.phase).toBe('returning-to-work');
    expect(back.next.agents['worker']!.balance).toBe(77_000 - 3_500);

    const arrivedWork = settleCadence(back.next, returnAt, returnAt + 5 * HOUR_MS);
    expect(arrivedWork.facts.map((fact) => fact.type)).toEqual(['ResidentOutworkReturnedToWork']);
    const resumed = readOutworkByAgent(arrivedWork.next)?.['worker'];
    expect(resumed?.phase).toBe('working');
    expect(resumed?.workSegmentStartedAt).toBe(returnAt + 4 * HOUR_MS);
    expect(resumed?.settledDaysBeforeSegment).toBe(2);
    expect(resumed?.plannedReturnDepartAt).toBe(returnAt + 4 * HOUR_MS + 3 * DAY_MS);

    // From resumed arrival to full return: compare one jump with hourly segmentation; 3 remaining
    // wages accrue, then the planned return fare is charged and the record closes in town.
    const resumeAt = returnAt + 5 * HOUR_MS;
    const endAt = resumeAt + 3 * DAY_MS + 5 * HOUR_MS;
    const single = settleCadence(arrivedWork.next, resumeAt, endAt);
    let hourlyWorld = arrivedWork.next;
    const hourlyFacts: ReturnType<typeof outworkCadenceFacts>[number][] = [];
    for (let t = resumeAt; t < endAt; t += HOUR_MS) {
      const step = settleCadence(hourlyWorld, t, Math.min(t + HOUR_MS, endAt));
      hourlyFacts.push(...step.facts);
      hourlyWorld = step.next;
    }
    expect(hourlyFacts).toEqual(single.facts);
    expect(hourlyWorld).toEqual(single.next);
    expect(single.facts.filter((fact) => fact.type === 'ResidentOutworkWageSettled')).toHaveLength(
      3,
    );
    expect(readOutworkByAgent(single.next)?.['worker']).toBeUndefined();
    expect(single.next.agents['worker']!.locationId).toBe('county-gate');
    // 5 wages * 17_000 - 4 fares * 3_500 = 85_000 - 14_000 = 71_000.
    expect(single.next.agents['worker']!.balance).toBe(50_000 + 71_000);
    expect(single.next.moneySupply).toBe(150_000 + 71_000);
  });

  test('staying in town after home leave ends the outside job record without a fare', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    const { next: working } = settleCadence(departed, 0, 3 * DAY_MS);
    const { next: leaving } = dispatch(
      { ...working, clock: { ...working.clock, now: 3 * DAY_MS } },
      'worker',
      'AgentOutwork',
      { action: 'leave' },
      2,
      V2_TERMS,
    );
    const { next: home } = settleCadence(leaving, 3 * DAY_MS, 3 * DAY_MS + 4 * HOUR_MS);
    const balanceBeforeStay = home.agents['worker']!.balance;
    const supplyBeforeStay = home.moneySupply;
    const stay = dispatch(
      { ...home, clock: { ...home.clock, now: 3 * DAY_MS + 5 * HOUR_MS } },
      'worker',
      'AgentOutwork',
      { action: 'stay' },
      3,
      V2_TERMS,
    );
    expect(stay.events[0]?.type).toBe('ResidentOutworkStayedHome');
    expect(readOutworkByAgent(stay.next)?.['worker']).toBeUndefined();
    expect(isAgentOnOutwork(stay.next, 'worker')).toBe(false);
    expect(stay.next.agents['worker']!.balance).toBe(balanceBeforeStay);
    expect(stay.next.moneySupply).toBe(supplyBeforeStay);
    expect(stay.next.agents['worker']!.locationId).toBe('county-gate');

    // No further wages or fares accrue after staying.
    const later = settleCadence(stay.next, 3 * DAY_MS + 5 * HOUR_MS, 12 * DAY_MS);
    expect(later.facts).toEqual([]);
    expect(later.next.agents['worker']!.balance).toBe(balanceBeforeStay);
  });
});
