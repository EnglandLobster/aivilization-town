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
  assertOutworkTerms,
  isAgentOnOutwork,
  OUTWORK_V1_VERSION,
  OUTWORK_VERSION,
  outworkCadenceFacts,
  outworkNextMilestone,
  outworkPhaseEtaAt,
  readOutworkByAgent,
  writeOutworkByAgent,
  type OutworkTerms,
} from './outwork';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function makeTerms(version: 'outwork-v1' | 'outwork-v2'): OutworkTerms {
  return {
    version,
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
        ...(version === OUTWORK_V1_VERSION ? { remitFeeCents: 500 } : {}),
      },
    ],
  };
}

const V1_TERMS = makeTerms(OUTWORK_V1_VERSION);
const V2_TERMS = makeTerms(OUTWORK_VERSION);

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
  terms: OutworkTerms = V1_TERMS,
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

describe('outwork-v1 (old archive replay)', () => {
  test('single-step and 1-hour segmented cadence advances produce identical facts and state', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V1_TERMS,
    );
    expect(departed.agents['worker']!.balance).toBe(46_500);
    expect(departed.moneySupply).toBe(146_500);
    // Old v1 records carry no version marker, so archives replay under v1.
    expect(readOutworkByAgent(departed)?.['worker']?.version).toBeUndefined();
    expect(readOutworkByAgent(departed)?.['worker']?.outsideBalanceCents).toBe(0);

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
      V1_TERMS,
    );

    // In-town command rejected while away
    const moved = dispatch(
      departed,
      'worker',
      'AgentMoveTo',
      { targetLocationId: 'county-square' },
      2,
      V1_TERMS,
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
      V1_TERMS,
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
      V1_TERMS,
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
    expect(record?.outsideBalanceCents).toBeUndefined();
    expect(record?.remitFeeCents).toBeUndefined();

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

  test('daily net wages enter the resident account and transfers home are ordinary domestic money', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );

    // 3 days later: arrived after 4h and settled 2 daily net wages directly into worker account.
    const { next: working } = settleCadence(departed, 0, 3 * DAY_MS);
    expect(readOutworkByAgent(working)?.['worker']?.settledDays).toBe(2);
    expect(working.agents['worker']!.balance).toBe(50_000 - 3_500 + 2 * 17_000);
    expect(working.moneySupply).toBe(150_000 - 3_500 + 2 * 17_000);

    // outwork-v2 has no dedicated remittance action.
    const remit = dispatch(
      { ...working, clock: { ...working.clock, now: 3 * DAY_MS } },
      'worker',
      'AgentOutwork',
      { action: 'remit', recipientId: 'family', amount: 10_000 },
      2,
      V2_TERMS,
    );
    expect(remit.events[0]?.type).toBe('ActionRejected');
    expect(remit.next.agents['family']!.balance).toBe(100_000);

    // Early return settles accrued pro-rata wages for the 20 elapsed hours since day 2 settlement
    // (20/24 of 22000 - 20/24 of 5000 = 18333 - 4166 = 14167 cents) via external:outwork-employer,
    // then charges the full return fare from the worker's own account.
    const ret = dispatch(
      { ...working, clock: { ...working.clock, now: 3 * DAY_MS } },
      'worker',
      'AgentOutwork',
      { action: 'return' },
      3,
      V2_TERMS,
    );
    expect(ret.events.map((e) => e.type)).toEqual([
      'ResidentOutworkWageSettled',
      'ResidentOutworkReturnStarted',
    ]);
    const proRataEvent = ret.events[0]!;
    if (proRataEvent.type === 'ResidentOutworkWageSettled') {
      expect(proRataEvent.payload.proRata).toBe(true);
      expect(proRataEvent.payload.elapsedMs).toBe(20 * HOUR_MS);
      expect(proRataEvent.payload.wageCents).toBe(18_333);
      expect(proRataEvent.payload.livingCostCents).toBe(4_166);
      expect(proRataEvent.payload.netCents).toBe(14_167);
      expect(proRataEvent.payload.transaction?.reason).toBe('outwork-wage');
    }
    const returning = ret.next;
    expect(readOutworkByAgent(returning)?.['worker']?.phase).toBe('returning');
    expect(returning.agents['worker']!.balance).toBe(50_000 - 3_500 + 2 * 17_000 + 14_167 - 3_500);
    expect(returning.moneySupply).toBe(150_000 - 3_500 + 2 * 17_000 + 14_167 - 3_500);

    const { next: returned } = settleCadence(returning, 3 * DAY_MS, 3 * DAY_MS + 5 * HOUR_MS);
    expect(readOutworkByAgent(returned)?.['worker']).toBeUndefined();
    expect(returned.agents['worker']!.balance).toBe(50_000 - 3_500 + 2 * 17_000 + 14_167 - 3_500);
    expect(returned.agents['worker']!.locationId).toBe('county-gate');
    expect(returned.moneySupply).toBe(150_000 - 3_500 + 2 * 17_000 + 14_167 - 3_500);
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

  test('v1 and non-working phases reject temporary home leave actions', () => {
    const v1 = makeWorld();
    const v1Leave = dispatch(v1, 'worker', 'AgentOutwork', { action: 'leave' }, 1, V1_TERMS);
    expect(v1Leave.events[0]?.type).toBe('ActionRejected');
    const v1Stay = dispatch(v1, 'worker', 'AgentOutwork', { action: 'stay' }, 1, V1_TERMS);
    expect(v1Stay.events[0]?.type).toBe('ActionRejected');

    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    const leaveWhileDeparting = dispatch(
      departed,
      'worker',
      'AgentOutwork',
      { action: 'leave' },
      2,
      V2_TERMS,
    );
    expect(leaveWhileDeparting.events[0]?.type).toBe('ActionRejected');
    const returnToWorkWhileWorking = dispatch(
      departed,
      'worker',
      'AgentOutwork',
      { action: 'return-to-work' },
      2,
      V2_TERMS,
    );
    expect(returnToWorkWhileWorking.events[0]?.type).toBe('ActionRejected');

    // A worker who cannot afford the homebound fare is refused.
    const broke = writeOutworkByAgent(
      {
        ...departed,
        agents: {
          ...departed.agents,
          worker: { ...departed.agents['worker']!, balance: 100 },
        },
      },
      {
        ...(readOutworkByAgent(departed) ?? {}),
        worker: { ...readOutworkByAgent(departed)!['worker']!, phase: 'working' },
      },
    );
    const noFare = dispatch(
      { ...broke, clock: { ...broke.clock, now: DAY_MS } },
      'worker',
      'AgentOutwork',
      { action: 'leave' },
      3,
      V2_TERMS,
    );
    expect(noFare.events[0]?.type).toBe('ActionRejected');
  });

  test('terms validation distinguishes v1 remittance fee from v2 without it', () => {
    expect(() => assertOutworkTerms(V1_TERMS)).not.toThrow();
    expect(() => assertOutworkTerms(V2_TERMS)).not.toThrow();
    expect(() =>
      assertOutworkTerms({
        ...V2_TERMS,
        destinations: [{ ...V2_TERMS.destinations[0]!, remitFeeCents: 500 }],
      }),
    ).toThrow(/must not carry remitFeeCents/u);
    expect(() =>
      assertOutworkTerms({
        ...V1_TERMS,
        destinations: V1_TERMS.destinations.map((dest) => {
          const copy: Record<string, unknown> = { ...dest };
          delete copy.remitFeeCents;
          return copy as typeof dest;
        }),
      }),
    ).toThrow(/remitFeeCents must be non-negative cents/u);
  });

  test('outworkNextMilestone and outworkCadenceFacts self-heal missing or malformed phase timestamps without limbo', () => {
    const start = makeWorld();
    const { next: departed } = dispatch(
      start,
      'worker',
      'AgentOutwork',
      { action: 'depart', destinationId: 'prefecture-factory', days: 5 },
      1,
      V2_TERMS,
    );
    const baseRec = readOutworkByAgent(departed)!['worker']!;

    // Replicate a malformed returning record missing returnsAt: must still advance to returned!
    const returningNoEta = writeOutworkByAgent(departed, {
      worker: {
        ...baseRec,
        phase: 'returning',
        returningAt: 10 * 3_600_000,
        returnsAt: undefined,
      } as unknown as typeof baseRec,
    });
    const expectedReturnAt = 10 * 3_600_000 + baseRec.oneWayTravelMs;
    expect(outworkPhaseEtaAt(readOutworkByAgent(returningNoEta)!['worker']!)).toBe(
      expectedReturnAt,
    );
    expect(outworkNextMilestone(readOutworkByAgent(returningNoEta)!['worker']!)).toEqual({
      at: expectedReturnAt,
      kind: 'returned',
    });
    const healedReturn = settleCadence(returningNoEta, 0, expectedReturnAt);
    expect(healedReturn.facts.map((fact) => fact.type)).toEqual(['ResidentOutworkReturned']);
    expect(readOutworkByAgent(healedReturn.next)?.['worker']).toBeUndefined();
    expect(isAgentOnOutwork(healedReturn.next, 'worker')).toBe(false);
    expect(healedReturn.next.agents['worker']?.locationId).toBe('county-gate');
    expect(healedReturn.next.moneySupply).toBe(returningNoEta.moneySupply);

    // Replicate a malformed v2 homeward record missing arrivesHomeAt: advances cleanly to on-leave.
    const homewardNoEta = writeOutworkByAgent(departed, {
      worker: {
        ...baseRec,
        phase: 'homeward',
        homeLeaveStartedAt: 20 * 3_600_000,
        arrivesHomeAt: undefined,
      } as unknown as typeof baseRec,
    });
    const expectedHomeAt = 20 * 3_600_000 + baseRec.oneWayTravelMs;
    const healedHome = settleCadence(homewardNoEta, 0, expectedHomeAt);
    expect(healedHome.facts.map((fact) => fact.type)).toEqual(['ResidentOutworkArrivedHome']);
    expect(readOutworkByAgent(healedHome.next)?.['worker']?.phase).toBe('on-leave');
    expect(isAgentOnOutwork(healedHome.next, 'worker')).toBe(false);

    // Replicate a malformed v2 returning-to-work record missing returnsToWorkAt: advances to working.
    const rtwNoEta = writeOutworkByAgent(departed, {
      worker: {
        ...baseRec,
        phase: 'returning-to-work',
        returnToWorkStartedAt: 30 * 3_600_000,
        returnsToWorkAt: undefined,
      } as unknown as typeof baseRec,
    });
    const expectedRtwAt = 30 * 3_600_000 + baseRec.oneWayTravelMs;
    const healedRtw = settleCadence(rtwNoEta, 0, expectedRtwAt);
    expect(healedRtw.facts.map((fact) => fact.type)).toEqual(['ResidentOutworkReturnedToWork']);
    expect(readOutworkByAgent(healedRtw.next)?.['worker']?.phase).toBe('working');
  });
});
