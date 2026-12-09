/**
 * Golden-town v2 end-to-end replay for `life-course-v2` (Track P, RFC §10).
 *
 * The 24-person scripted county fixture is turned into a real world projection (21 living
 * residents, one in-utero child and two non-residents), then the script runs the track's facts in
 * order: both-partner consent (one consent refused), birth, ward with zero cognitive calls, the
 * light-brain threshold, retirement and the pension trigger, the elder's death, estate settlement
 * and statutory custody of a minor's inheritance. The returned `live` snapshot is replayed from
 * the same opening snapshot and the same journal and compared byte for byte.
 *
 * Evidence level: script. It starts no model and claims nothing about a mature run.
 */
import { createEventEnvelope, type SimulationClock } from '@aivilization/sim-core';
import {
  RESIDENT_VITALITY_POLICY,
  completeBirth,
  initialLifeCourseState,
  livingResidentIds,
  populationCounts,
  stageForAge,
  type LifeCourseState,
  type LifeCourseTerms,
} from '@aivilization/society';
import {
  applyWorldEvent,
  createWorldProjection,
  emptyResidentExitState,
  prepareResidentDeath,
  prepareResidentEstateSettlement,
  type ResidentEstateSettledPayload,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { stableJson } from '../jsonCommitments';
import {
  w2aCountyFixture,
  type W2aCountyFixture,
  type W2aPerson,
} from '../goldenTown/w2aCountyFixture';
import { householdEstateSuccession } from '../household/householdSettlement';
import type { HouseholdRegistryState } from '../household/householdTypes';
import {
  createLifeCourseGuardianshipPort,
  planMinorInheritanceCustody,
  planWardCare,
  wardCarePaymentEvent,
} from '../household/lifeCourseGuardianship';
import { mayCallResidentBrain, residentCognitionPlan } from './brainProfile';
import { applyLifeCourseWorldEvent, seedLifeCourseResident } from './ledger';
import { createPensionSchedulePort, type PensionTransfer } from './pensionPort';
import { lifeCourseV2Policy, type LifeCourseV2Policy } from './policy';
import { checkpointLifeCourse, startPregnancy } from './service';

const DAY = 86_400_000;
const SIMULATION_ID = 'w2a-track-p-golden';

export type GoldenReplayResult = {
  readonly fixture: W2aCountyFixture;
  readonly opening: number;
  readonly journal: readonly WorldEvent[];
  readonly openingWorld: WorldProjection;
  readonly openingState: LifeCourseState;
  readonly live: { readonly world: WorldProjection; readonly state: LifeCourseState };
  readonly replayed: { readonly world: WorldProjection; readonly state: LifeCourseState };
  readonly birth: {
    readonly pregnancyAccepted: boolean;
    readonly singleConsentReason?: string;
    readonly residentId: string;
  };
  readonly cognition: {
    readonly childProfile: string;
    readonly childCalls: number;
    readonly newbornProfile: string;
    readonly newbornCalls: number;
    readonly thresholdProfile: string;
    readonly thresholdCalls: number;
  };
  readonly retirement: {
    readonly residentIds: readonly string[];
    readonly pensionDue: readonly PensionTransfer[];
  };
  readonly estate: {
    readonly deceasedId: string;
    readonly minorShares: readonly {
      readonly wardId: string;
      readonly guardianId: string;
      readonly amount: number;
    }[];
    readonly custodyEvents: number;
    readonly settlement: ResidentEstateSettledPayload;
  };
  readonly wardCare: {
    readonly wardId: string;
    readonly guardianId: string;
    readonly payeeId: string;
    readonly amount: number;
    readonly guardianBefore: number;
    readonly guardianAfter: number;
    readonly payeeAfter: number;
    readonly careFacts: number;
  };
  readonly population: ReturnType<typeof populationCounts>;
  readonly moneySupplyBefore: number;
  readonly moneySupplyAfter: number;
  readonly bytesEqual: boolean;
};

export function terms(): LifeCourseTerms {
  return {
    version: 'life-course-v2',
    stages: [
      { stage: 'infant', minAgeDays: 0, maxAgeDays: 730 },
      { stage: 'child', minAgeDays: 730, maxAgeDays: 3_650 },
      { stage: 'adolescent', minAgeDays: 3_650, maxAgeDays: 6_570 },
      { stage: 'adult', minAgeDays: 6_570, maxAgeDays: 21_900 },
      { stage: 'elder', minAgeDays: 21_900 },
    ],
    birth: {
      version: 'birth-procedure-v1',
      gestationDays: 280,
      requiresBothPartners: true,
      registersNewResident: true,
    },
    brainThreshold: { ageDays: 3_650, profile: 'light' },
    retirement: { retirementAgeDays: 21_900, pensionScheduleId: 'pension-v2' },
  };
}

const OPENING = 72 * 365 * DAY;

const homeOf = (householdId: string): string => {
  const home = `home-${householdId.replace('hh-', '')}`;
  return home === 'home-chen' || home === 'home-li' || home === 'home-zhao' || home === 'home-wang'
    ? home
    : 'home-chen';
};

function locations(fixture: W2aCountyFixture): {
  locationId: string;
  name: string;
  kind: 'residence' | 'education' | 'market' | 'social' | 'production' | 'food';
  activityAffinities: readonly string[];
  capacity: number | null;
}[] {
  return [...new Set(fixture.nameTables.places)].sort().map((locationId) => ({
    locationId,
    name: locationId,
    kind: locationId.startsWith('home-')
      ? 'residence'
      : locationId === 'school'
        ? 'education'
        : locationId === 'town-hall'
          ? 'social'
          : locationId === 'noodle-shop'
            ? 'food'
            : locationId === 'field-north' || locationId === 'kiln'
              ? 'production'
              : 'market',
    activityAffinities: [],
    capacity: null,
  }));
}

function openingAgents(fixture: W2aCountyFixture): {
  person: W2aPerson;
  bornAtMs: number;
}[] {
  return fixture.people
    .filter((person) => !person.visitor && person.lifeStage !== 'unborn')
    .map((person) => ({
      person,
      bornAtMs: OPENING - person.ageDays * DAY,
    }));
}

function openingWorld(fixture: W2aCountyFixture): WorldProjection {
  const agents = openingAgents(fixture);
  const base = createWorldProjection({
    agents: agents.map(({ person }) => ({
      agentId: person.id as never,
      locationId: null,
      residenceLocationId: homeOf(person.householdId) as never,
      physiology: {
        energy: 100,
        satiety: 100,
        // The scripted death probe: the elder's body is due; the death itself is committed later.
        health: person.id === 'r-chen-gusheng' ? 0 : 100,
      },
      educationScore: 0,
      balance: 500,
      residentialTier: 1,
      job: null,
      inventory: {},
      lifeStage:
        person.lifeStage === 'infant' || person.lifeStage === 'child'
          ? ('child' as const)
          : person.lifeStage === 'adolescent'
            ? ('teen' as const)
            : person.lifeStage === 'elder'
              ? ('elderly' as const)
              : ('adult' as const),
      registeredAtMs: OPENING - person.ageDays * DAY,
      registration: {
        registrationId: `opening:${person.id}`,
        policyVersion: 'life-course-v2',
        creatorId: person.householdId,
        source: 'system' as const,
        displayName: person.displayName,
        registeredAt: OPENING - person.ageDays * DAY,
        provenance: 'post-bootstrap-command' as const,
      },
    })),
    locations: locations(fixture) as never,
    moneySupply: agents.length * 500,
    clock: { now: OPENING, tickDurationMs: 1_000 },
  });
  return { ...base, residentExits: emptyResidentExitState() };
}

function openingLedger(fixture: W2aCountyFixture, policy: LifeCourseV2Policy): LifeCourseState {
  let state = initialLifeCourseState(policy.terms, policy.aging);
  for (const { person, bornAtMs } of openingAgents(fixture))
    state = seedLifeCourseResident({
      state,
      residentId: person.id,
      bornAtMs,
      at: OPENING,
      stage: stageForAge(policy.terms, person.ageDays),
    });
  return state;
}

function householdRegistry(fixture: W2aCountyFixture): HouseholdRegistryState {
  const partnerships: Record<string, HouseholdRegistryState['partnerships'][string]> = {};
  const kin: Record<string, HouseholdRegistryState['kin'][string]> = {};
  const partnershipPairs: readonly (readonly [string, string])[] = [
    ['r-chen-dashan', 'r-lin-xiu'],
    ['r-zhou-mianxiang', 'r-wu-tang'],
    ['r-li-qi', 'r-wang-yao'],
    ['r-zhao-gongzhi', 'r-sun-jiaoli'],
  ];
  for (const [a, b] of partnershipPairs) {
    const [first, second] = a < b ? [a, b] : [b, a];
    const id = `p-${first}-${second}`;
    partnerships[id] = {
      id,
      memberIds: [first, second],
      since: 0,
      revision: 1,
      status: 'active',
    };
  }
  for (const household of fixture.households) {
    const id = `k-${household.householdId}`;
    kin[id] = {
      id,
      memberIds: [...household.memberIds],
      registeredAt: 0,
      revision: 1,
      status: 'active',
    };
  }
  return { version: 'household-registry-v1', partnerships, proposals: {}, kin, agreements: {} };
}

function timeAdvance(from: SimulationClock, to: SimulationClock, sequence: number): WorldEvent {
  return createEventEnvelope({
    id: `time-${to.now}`,
    simulationId: SIMULATION_ID,
    sequence,
    occurredAt: to.now,
    type: 'SimulationTimeAdvanced' as const,
    payload: { previous: from, next: to, deltaMs: to.now - from.now },
  });
}

function run(): GoldenReplayResult {
  const fixture = w2aCountyFixture();
  const policy = lifeCourseV2Policy(terms());
  const pension = createPensionSchedulePort();
  const registry = householdRegistry(fixture);
  const openingWorldState = openingWorld(fixture);
  let world = openingWorldState;
  let state = openingLedger(fixture, policy);
  const journal: WorldEvent[] = [];
  const commit = (event: WorldEvent) => {
    world = applyWorldEvent(world, event);
    state = applyLifeCourseWorldEvent(state, event);
    journal.push(event);
  };
  const openingClock: SimulationClock = { now: OPENING, tickDurationMs: 1_000 };
  let sequence = 1;
  const clock = (now: number): SimulationClock => ({ now, tickDurationMs: 1_000 });

  // 1. Enable resident-vitality-v1 (the death path the law reuses) and record existing wardships.
  commit(
    createEventEnvelope({
      id: 'vitality-enabled',
      simulationId: SIMULATION_ID,
      sequence: sequence++,
      occurredAt: OPENING,
      type: 'ResidentVitalityEnabled' as const,
      payload: { policy: RESIDENT_VITALITY_POLICY },
    }),
  );
  const existingWardships: readonly [string, string][] = [
    ['r-chen-xiaoman', 'r-chen-dashan'],
    ['r-li-guo', 'r-li-qi'],
    ['r-zhao-miao', 'r-zhao-gongzhi'],
  ];
  for (const [wardId, guardianId] of existingWardships)
    commit(
      createEventEnvelope({
        id: `guardianship-${wardId}`,
        simulationId: SIMULATION_ID,
        sequence: sequence++,
        occurredAt: OPENING,
        type: 'GuardianshipEstablished' as const,
        payload: {
          residentId: wardId,
          at: OPENING,
          change: 'guardianship-established' as const,
          guardianId,
          wardId,
        },
      }),
    );

  // 2. One consent is refused; both consents start the pregnancy.
  const single = startPregnancy({
    policy,
    state,
    registry,
    command: {
      householdId: 'hh-chen',
      partnerIds: ['r-chen-dashan', 'r-lin-xiu'],
      carryingPartnerId: 'r-lin-xiu',
      consents: [
        { consentId: 'c-dashan', residentId: 'r-chen-dashan', at: OPENING, decision: 'consent' },
      ],
      at: OPENING,
      pregnancyId: 'p-chen-ya',
      simulationId: SIMULATION_ID,
      requestId: 'pregnancy-single',
      nextSequence: sequence,
    },
  });
  if (single.accepted) throw Error('single-consent-must-be-refused');
  const both = startPregnancy({
    policy,
    state,
    registry,
    command: {
      householdId: 'hh-chen',
      partnerIds: ['r-chen-dashan', 'r-lin-xiu'],
      carryingPartnerId: 'r-lin-xiu',
      consents: [
        { consentId: 'c-dashan', residentId: 'r-chen-dashan', at: OPENING, decision: 'consent' },
        { consentId: 'c-lin', residentId: 'r-lin-xiu', at: OPENING, decision: 'consent' },
      ],
      at: OPENING,
      pregnancyId: 'p-chen-ya',
      simulationId: SIMULATION_ID,
      requestId: 'pregnancy-both',
      nextSequence: sequence,
    },
  });
  if (!both.accepted) throw Error(both.reason);
  commit(both.event);
  sequence += 1;

  // 3. Opening checkpoint: retirement is an age law; pensions are Track V's trigger.
  const openingCheckpoint = checkpointLifeCourse({
    policy,
    state,
    world,
    now: OPENING,
    simulationId: SIMULATION_ID,
    requestId: 'checkpoint-opening',
    nextSequence: sequence,
    pension,
  });
  for (const event of openingCheckpoint.events) commit(event);
  sequence += openingCheckpoint.events.length;

  // 4. Gestation completes at +280 days; the birth is registered with a statutory guardian.
  const birthAt = OPENING + 280 * DAY;
  commit(timeAdvance(openingClock, clock(birthAt), sequence++));
  const atBirth = checkpointLifeCourse({
    policy,
    state,
    world,
    now: birthAt,
    simulationId: SIMULATION_ID,
    requestId: 'checkpoint-birth',
    nextSequence: sequence,
    pension,
  });
  for (const event of atBirth.events) commit(event);
  sequence += atBirth.events.length;
  const pregnancy = state.pregnancies['p-chen-ya'];
  if (pregnancy === undefined) throw Error('pregnancy-missing');
  const newbornId = 'r-chen-ya';
  const birth = completeBirth({
    pregnancy,
    nowMs: birthAt,
    newbornId,
    guardianId: 'r-chen-dashan',
    birthId: 'b-chen-ya',
  });
  if (!birth.accepted) throw Error(birth.reason);
  commit(
    createEventEnvelope({
      id: 'birth-chen-ya',
      simulationId: SIMULATION_ID,
      sequence: sequence++,
      occurredAt: birthAt,
      type: 'ResidentBorn' as const,
      payload: {
        residentId: birth.registration.residentId,
        at: birthAt,
        change: 'born' as const,
        stage: 'infant' as const,
        partnerIds: birth.registration.partnerIds,
        pregnancyId: birth.registration.pregnancyId,
        birthId: birth.registration.birthId,
        guardianId: birth.registration.guardianId,
        newResident: {
          residentId: birth.registration.residentId,
          displayName: '陈芽',
          householdId: birth.registration.householdId,
          residenceLocationId: 'home-chen',
        },
      },
    }),
  );
  commit(
    createEventEnvelope({
      id: 'guardianship-born-chen-ya',
      simulationId: SIMULATION_ID,
      sequence: sequence++,
      occurredAt: birthAt,
      type: 'GuardianshipEstablished' as const,
      payload: {
        residentId: newbornId,
        at: birthAt,
        change: 'guardianship-established' as const,
        guardianId: 'r-chen-dashan',
        wardId: newbornId,
      },
    }),
  );

  // 5. The child reaches the definition's brain threshold; a newborn still has no brain.
  const thresholdAt = OPENING + 750 * DAY;
  commit(timeAdvance(clock(birthAt), clock(thresholdAt), sequence++));
  const atThreshold = checkpointLifeCourse({
    policy,
    state,
    world,
    now: thresholdAt,
    simulationId: SIMULATION_ID,
    requestId: 'checkpoint-threshold',
    nextSequence: sequence,
    pension,
  });
  for (const event of atThreshold.events) commit(event);
  sequence += atThreshold.events.length;

  // 5b. Household inertia: the guardian pays the school fee from the guardian's balance.
  const guardianBefore = world.agents['r-chen-dashan']!.balance;
  const payeeBefore = world.agents['r-lin-xiu']!.balance;
  const carePlan = planWardCare({
    state,
    port: createLifeCourseGuardianshipPort(state),
    wardId: newbornId,
    guardianId: 'r-chen-dashan',
    kind: 'schooling',
    at: thresholdAt,
    payeeId: 'r-lin-xiu',
    guardianBalance: guardianBefore,
  });
  if (!carePlan.accepted) throw Error(carePlan.reason);
  commit(
    wardCarePaymentEvent({
      plan: carePlan.plan,
      world,
      simulationId: SIMULATION_ID,
      requestId: 'ward-care-chen-ya',
      nextSequence: sequence++,
    }),
  );
  const guardianAfter = world.agents['r-chen-dashan']!.balance;
  const payeeAfter = world.agents['r-lin-xiu']!.balance;
  if (guardianAfter !== guardianBefore - carePlan.plan.cost)
    throw Error('ward-care-not-paid-by-guardian');
  if (payeeAfter !== payeeBefore + carePlan.plan.cost) throw Error('ward-care-not-received');

  // 6. The elder dies through resident-vitality; the estate passes to kin, then custody is recorded.
  const deathAt = OPENING + 800 * DAY;
  commit(timeAdvance(clock(thresholdAt), clock(deathAt), sequence++));
  const death = prepareResidentDeath({
    projection: world,
    agentId: 'r-chen-gusheng',
    exhaustionEnergyThreshold: 0,
    simulationId: SIMULATION_ID,
    requestId: 'death-chen-gusheng',
    nextSequence: sequence,
  });
  for (const event of death.events) commit(event);
  sequence += death.events.length;
  const succession = householdEstateSuccession(registry, 'r-chen-gusheng');
  const estateEvents = prepareResidentEstateSettlement({
    projection: world,
    residentId: 'r-chen-gusheng',
    simulationId: SIMULATION_ID,
    requestId: 'estate-chen-gusheng',
    nextSequence: sequence,
    householdSuccession: {
      order: ['kin-equal'],
      partnerIds: succession.partnerIds,
      kinIds: succession.kinIds,
    },
  });
  for (const event of estateEvents) commit(event);
  sequence += estateEvents.length;
  const estateEvent = estateEvents.find((event) => event.type === 'ResidentEstateSettled');
  if (estateEvent === undefined || estateEvent.type !== 'ResidentEstateSettled')
    throw Error('estate-settlement-missing');
  const custody = planMinorInheritanceCustody({
    state,
    settlement: estateEvent.payload,
    estateEventId: estateEvent.id,
    registry,
    at: deathAt,
    simulationId: SIMULATION_ID,
    requestId: 'custody-chen-gusheng',
    nextSequence: sequence,
    isLiving: (residentId) => world.agents[residentId] !== undefined,
    isAdult: (residentId) => {
      const resident = state.residents[residentId];
      return resident !== undefined && (resident.stage === 'adult' || resident.stage === 'elder');
    },
  });
  for (const event of custody.events) commit(event);
  state = custody.state;
  sequence += custody.events.length;

  if (sequence < 1) throw Error('unreachable');

  const live = { world, state };
  const replayed = replay(openingWorldState, openingLedger(fixture, policy), journal);
  const population = populationCounts(state.population);
  const livingIds = Object.keys(world.agents).sort();
  if (stableJson(livingResidentIds(state.population)) !== stableJson(livingIds))
    throw Error('golden-population-not-conserved');
  const cognition = {
    childProfile: residentCognitionPlan(state, 'r-chen-xiaoman', thresholdAt).profile,
    childCalls: residentCognitionPlan(state, 'r-chen-xiaoman', thresholdAt).callsAllowed,
    newbornProfile: residentCognitionPlan(state, newbornId, thresholdAt).profile,
    newbornCalls: residentCognitionPlan(state, newbornId, thresholdAt).callsAllowed,
    thresholdProfile: residentCognitionPlan(state, 'r-chen-xiaoman', thresholdAt).profile,
    thresholdCalls: residentCognitionPlan(state, 'r-chen-xiaoman', thresholdAt).callsAllowed,
  };
  if (mayCallResidentBrain(state, newbornId, thresholdAt))
    throw Error('newborn-must-not-be-called');
  const retiredIds = Object.keys(state.retirements).sort();
  return {
    fixture,
    opening: OPENING,
    journal,
    openingWorld: openingWorldState,
    openingState: openingLedger(fixture, policy),
    live,
    replayed,
    birth: {
      pregnancyAccepted: both.accepted,
      singleConsentReason: single.accepted ? 'accepted' : single.reason,
      residentId: newbornId,
    },
    cognition,
    retirement: { residentIds: retiredIds, pensionDue: openingCheckpoint.pensionDue },
    estate: {
      deceasedId: 'r-chen-gusheng',
      minorShares: custody.custodial,
      custodyEvents: custody.events.length,
      settlement: estateEvent.payload,
    },
    wardCare: {
      wardId: newbornId,
      guardianId: 'r-chen-dashan',
      payeeId: 'r-lin-xiu',
      amount: carePlan.plan.cost,
      guardianBefore,
      guardianAfter,
      payeeAfter,
      careFacts: Object.keys(state.careExperiences).length,
    },
    population,
    moneySupplyBefore: openingWorldState.moneySupply,
    moneySupplyAfter: world.moneySupply,
    bytesEqual: stableJson(live) === stableJson(replayed),
  };
}

function replay(
  openingWorld: WorldProjection,
  openingState: LifeCourseState,
  journal: readonly WorldEvent[],
): { world: WorldProjection; state: LifeCourseState } {
  let world = structuredClone(openingWorld);
  let state = structuredClone(openingState);
  for (const event of journal) {
    world = applyWorldEvent(world, event);
    state = applyLifeCourseWorldEvent(state, event);
  }
  return { world, state };
}

/** The one entry point tests use; each call is pure from the opening snapshot. */
export function runLifeCourseGoldenReplay(): GoldenReplayResult {
  return run();
}

/** The real guardianship port over a final replay state, for the household-boundary assertions. */
export function finalGuardianshipPort(result: GoldenReplayResult) {
  return createLifeCourseGuardianshipPort(result.live.state);
}
