/**
 * `presence-service-v2` golden-town v2 scenario (Track C script evidence).
 *
 * On the 24-person fixture it sells a tea-house seat for a period, refuses the same seat/period
 * twice, sells an inn bed for a night, refuses an overlapping bed-night, and runs a served meal
 * whose kitchen lane fails: the seat is released atomically, leaving no dangling occupancy. It
 * then replays the committed facts into a fresh projection and compares the bytes.
 *
 * Script evidence only: no model, no resident turn, no claim about a mature run.
 */
import {
  emptyPresenceLedger,
  presenceCoPresentCustomers,
  presenceReservationOf,
  presenceSlotIsFree,
  type PresenceCapacityPort,
  type PresenceLedger,
  type PresenceServiceOrder,
  type PresenceServiceTerms,
} from '@aivilization/commerce';
import { createPresenceCapacityPort } from '@aivilization/commerce';
import {
  applyWorldEvent,
  createWorldProjection,
  handlePresenceServiceReleaseCommand,
  handlePresenceServiceReserveCommand,
  type CProjection,
  type WorldEvent,
} from '@aivilization/world';
import { asAgentId, asLocationId, canonicalJsonDigest } from '@aivilization/sim-core';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';

const HOUR = 3_600_000;
const SIMULATION_ID = 'golden-town-v2-presence-sim';

export const PRESENCE_SCENARIO_VERSION = 'presence-service-v2-scenario' as const;

export type PresenceScenarioStep = {
  readonly step: string;
  readonly at: number;
  readonly outcome: 'accepted' | 'refused';
  readonly detail: string;
};

export type PresenceScenario = {
  readonly version: typeof PRESENCE_SCENARIO_VERSION;
  readonly evidence: 'scripted-fixture';
  readonly people: number;
  readonly live: CProjection;
  readonly replayed: CProjection;
  readonly events: readonly WorldEvent[];
  readonly steps: readonly PresenceScenarioStep[];
  readonly liveDigest: string;
  readonly replayDigest: string;
  readonly teaCoPresent: readonly string[];
  readonly releasedSessions: readonly string[];
  readonly releasedLanesFree: boolean;
};

const tea: PresenceServiceTerms = {
  version: 'presence-service-v2',
  serviceId: 'tea-seat',
  processId: 'serve-tea',
  slotKind: 'seat-slot',
  slotDurationMs: 2 * HOUR,
  capacity: 2,
  price: 12,
};

const inn: PresenceServiceTerms = {
  version: 'presence-service-v2',
  serviceId: 'inn-bed',
  processId: 'make-bed',
  slotKind: 'bed-night',
  slotDurationMs: 8 * HOUR,
  capacity: 2,
  price: 80,
};

const meal: PresenceServiceTerms = {
  version: 'presence-service-v2',
  serviceId: 'served-meal',
  processId: 'cook-meal',
  slotKind: 'seat-slot',
  slotDurationMs: HOUR,
  capacity: 4,
  price: 20,
};

function createStart(): CProjection {
  const fixture = w2aCountyFixture();
  const places = [
    ...new Set([...fixture.nameTables.places, ...fixture.people.map((p) => p.placeId)]),
  ]
    .sort()
    .map((locationId) => ({
      locationId: asLocationId(locationId),
      name: locationId,
      kind: 'production' as const,
      activityAffinities: [],
      capacity: null,
    }));
  const projection = createWorldProjection({
    agents: fixture.people.map((person) => ({
      agentId: asAgentId(person.id),
      locationId: asLocationId(person.placeId),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 100,
      residentialTier: 1,
      job: person.role,
      inventory: {},
    })),
    locations: places,
    moneySupply: 100 * fixture.people.length,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
  return { ...projection, w2aPresence: emptyPresenceLedger() };
}

const order = (input: {
  reservationId: string;
  service: PresenceServiceTerms;
  customerId: string;
  slotIndex: number;
  seatStationId: string;
  from: number;
  companionLanes?: PresenceServiceOrder['companionLanes'];
}): PresenceServiceOrder => ({
  reservationId: input.reservationId,
  service: input.service,
  customerId: input.customerId,
  slotIndex: input.slotIndex,
  seatStationId: input.seatStationId,
  from: input.from,
  to: input.from + input.service.slotDurationMs,
  companionLanes: input.companionLanes ?? [],
});

/** Run the scenario once and replay it from the same start; return both projections. */
export function runPresenceScenario(): PresenceScenario {
  const start = createStart();
  let live = start;
  const events: WorldEvent[] = [];
  const steps: PresenceScenarioStep[] = [];
  let sequence = 1;
  const basePort = createPresenceCapacityPort();
  let kitchenFailedOnce = false;
  const port: PresenceCapacityPort = {
    request: (request) => {
      if (!kitchenFailedOnce && request.sessionId.endsWith(':kitchen')) {
        kitchenFailedOnce = true;
        return { accepted: false, reason: 'tool-busy' };
      }
      return basePort.request(request);
    },
    release: (sessionId) => basePort.release(sessionId),
    held: (sessionIds) => basePort.held?.(sessionIds) ?? false,
  };
  const record = (event: WorldEvent): void => {
    events.push(event);
    live = applyWorldEvent(live, event);
    sequence += 1;
  };
  const reserve = (
    step: string,
    at: number,
    input: Omit<Parameters<typeof order>[0], 'from'>,
    commandId: string,
  ) => {
    const result = handlePresenceServiceReserveCommand({
      command: {
        id: commandId,
        simulationId: SIMULATION_ID,
        issuedAt: at,
        actorId: input.customerId,
        order: order({ ...input, from: at }),
      },
      projection: live,
      port,
      nextSequence: sequence,
    });
    if (result.status !== 'accepted') {
      steps.push({ step, at, outcome: 'refused', detail: result.reason });
      return result;
    }
    record(result.event);
    steps.push({
      step,
      at,
      outcome: 'accepted',
      detail: `${result.fact.serviceId}:${result.fact.slotIndex}`,
    });
    return result;
  };

  reserve(
    'tea-seat-1',
    9 * HOUR,
    {
      reservationId: 'res-tea-a',
      service: tea,
      customerId: 'r-qian-zhanggui',
      slotIndex: 0,
      seatStationId: 'tea-seat',
    },
    'tea-1',
  );
  reserve(
    'tea-seat-taken',
    9 * HOUR + 1_000,
    {
      reservationId: 'res-tea-b',
      service: tea,
      customerId: 'r-sun-lv',
      slotIndex: 0,
      seatStationId: 'tea-seat',
    },
    'tea-2',
  );
  reserve(
    'tea-seat-2',
    9 * HOUR + 2_000,
    {
      reservationId: 'res-tea-c',
      service: tea,
      customerId: 'r-sun-chengyi',
      slotIndex: 1,
      seatStationId: 'tea-seat',
    },
    'tea-3',
  );
  reserve(
    'tea-seat-next-period',
    11 * HOUR,
    {
      reservationId: 'res-tea-d',
      service: tea,
      customerId: 'r-zheng-xiaopu',
      slotIndex: 0,
      seatStationId: 'tea-seat',
    },
    'tea-4',
  );
  reserve(
    'inn-bed-1',
    20 * HOUR,
    {
      reservationId: 'res-inn-a',
      service: inn,
      customerId: 'v-traveler-a',
      slotIndex: 0,
      seatStationId: 'inn-bed',
    },
    'inn-1',
  );
  reserve(
    'inn-bed-taken',
    21 * HOUR,
    {
      reservationId: 'res-inn-b',
      service: inn,
      customerId: 'v-traveler-b',
      slotIndex: 0,
      seatStationId: 'inn-bed',
    },
    'inn-2',
  );
  reserve(
    'inn-bed-next-night',
    32 * HOUR,
    {
      reservationId: 'res-inn-c',
      service: inn,
      customerId: 'v-traveler-b',
      slotIndex: 0,
      seatStationId: 'inn-bed',
    },
    'inn-3',
  );
  reserve(
    'meal-kitchen-fails',
    12 * HOUR,
    {
      reservationId: 'res-meal-a',
      service: meal,
      customerId: 'r-zhou-xiaoman',
      slotIndex: 0,
      seatStationId: 'meal-seat',
      companionLanes: [
        { laneId: 'kitchen', stationId: 'meal-kitchen', actorId: 'r-wu-tang', slot: 0 },
      ],
    },
    'meal-1',
  );
  const served = reserve(
    'meal-kitchen-ok',
    13 * HOUR,
    {
      reservationId: 'res-meal-b',
      service: meal,
      customerId: 'r-chen-dashan',
      slotIndex: 0,
      seatStationId: 'meal-seat',
      companionLanes: [
        { laneId: 'kitchen', stationId: 'meal-kitchen', actorId: 'r-wu-tang', slot: 0 },
      ],
    },
    'meal-2',
  );

  const releaseAt = 13 * HOUR + 30 * 60_000;
  const release = handlePresenceServiceReleaseCommand({
    command: {
      id: 'meal-release',
      simulationId: SIMULATION_ID,
      issuedAt: releaseAt,
      actorId: 'r-chen-dashan',
      reservationId: 'res-meal-b',
      reason: 'kitchen-step-failed',
    },
    projection: live,
    port,
    nextSequence: sequence,
  });
  if (release.status === 'accepted') record(release.event);
  steps.push({
    step: 'meal-release',
    at: releaseAt,
    outcome: release.status === 'accepted' ? 'accepted' : 'refused',
    detail: release.status === 'accepted' ? 'released' : release.reason,
  });

  const ledger = live.w2aPresence;
  const teaCoPresent = ledger === undefined ? [] : presenceCoPresentCustomers(ledger, 'res-tea-a');
  const releasedSessions =
    served.status === 'accepted' && ledger !== undefined
      ? [`${served.fact.reservationId}:slot`, ...served.fact.companionSessionIds]
      : [];
  const replayStart = createStart();
  let replayed = replayStart;
  for (const event of events) replayed = applyWorldEvent(replayed, event);
  return {
    version: PRESENCE_SCENARIO_VERSION,
    evidence: 'scripted-fixture',
    people: w2aCountyFixture().people.length,
    live,
    replayed,
    events,
    steps,
    liveDigest: canonicalJsonDigest(live),
    replayDigest: canonicalJsonDigest(replayed),
    teaCoPresent,
    releasedSessions,
    releasedLanesFree: port.held?.(releasedSessions) === false,
  };
}

/** Exposed for the test: the slot-free predicate the handler relies on. */
export function presenceLedgerSlotFree(
  ledger: PresenceLedger,
  serviceId: string,
  slotIndex: number,
  from: number,
  to: number,
): boolean {
  return presenceSlotIsFree(ledger, { serviceId, slotIndex, from, to });
}

/** Exposed for the test: a released record stays in the ledger as history. */
export function presenceLedgerRecord(ledger: PresenceLedger, reservationId: string) {
  return presenceReservationOf(ledger, reservationId);
}
