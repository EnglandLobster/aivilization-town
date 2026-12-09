/**
 * Golden-town v2 end-to-end scenario for Track V (RFC §10).
 *
 * The 24-person scripted county fixture is turned into a real world projection (21 living residents
 * as agents; two visitors run outside the population on boundary wallets). The script then runs:
 * a deterministic seasonal arrival of two visitors, in-town purchases at the tea house and the
 * noodle shop (boundary exports), departure with the leftover kept outside, a Track P retirement
 * followed by a definition pension transfer, and a classified subsidy that succeeds while its
 * budget lasts and is refused when it does not. The live snapshot is replayed from the same opening
 * snapshot and journal and compared byte for byte.
 *
 * Evidence level: script. It starts no model and claims nothing about a mature run.
 */
import { createEventEnvelope, type SimulationClock } from '@aivilization/sim-core';
import {
  DEFAULT_PENSION_SCHEDULE,
  addBopV2Line,
  assertBopV2Identity,
  bopV2Totals,
  emptyBopV2Fold,
  type BopV2Fold,
  type PensionSchedule,
  type SectorTaxScheduleV2,
} from '@aivilization/economy';
import {
  DEFAULT_VISITOR_SESSION_POLICY,
  decideRetirement,
  planSeasonVisits,
  statisticalResidents,
  type LifeCourseTerms,
  type SeasonalVisitorCalendar,
  type VisitorIdentity,
} from '@aivilization/society';
import {
  applyWorldEvent,
  createWorldProjection,
  planPensionTransfer,
  planSectorSubsidy,
  planVisitorArrival,
  planVisitorDeparture,
  planVisitorSpend,
  type WorldEnterpriseState,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { stableJson } from '../jsonCommitments';
import {
  w2aCountyFixture,
  type W2aCountyFixture,
  type W2aPerson,
} from '../goldenTown/w2aCountyFixture';
import { createDefinitionPensionPort } from './pensionPort';

const DAY = 86_400_000;
const OPENING = 72 * 365 * DAY;
const SIMULATION_ID = 'w2a-track-v-golden';
const BUDGET_ACCOUNT = 'budget-affairs';

export type VisitorScenarioResult = {
  readonly fixture: W2aCountyFixture;
  readonly opening: number;
  readonly journal: readonly WorldEvent[];
  readonly openingWorld: WorldProjection;
  readonly live: WorldProjection;
  readonly replayed: WorldProjection;
  readonly visitors: {
    readonly identities: readonly VisitorIdentity[];
    readonly plannedArrivals: readonly { readonly visitorId: string; readonly arrivesAt: number }[];
    readonly spentTotal: number;
    readonly leftoverTotal: number;
    readonly departed: readonly string[];
  };
  readonly pension: {
    readonly residentId: string;
    readonly retiredAt: number;
    readonly amount: number;
    readonly scheduleId: string;
  };
  readonly subsidy: {
    readonly paid: number;
    readonly refused: number;
    readonly budgetBefore: number;
    readonly budgetAfter: number;
    readonly refusalReason: string;
  };
  readonly bop: {
    readonly fold: BopV2Fold;
    readonly visitorSpending: number;
    readonly transferSchedule: number;
    readonly unclassified: number;
    readonly moneySupplyChange: number;
    readonly identityHolds: boolean;
  };
  readonly population: {
    readonly countedResidents: readonly string[];
    readonly visitorIds: readonly string[];
  };
  readonly bytesEqual: boolean;
};

function lifeCourseTerms(): LifeCourseTerms {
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

/** A small deterministic seasonal calendar that yields the fixture's two opening visitors. */
function visitorCalendar(): SeasonalVisitorCalendar {
  return {
    version: 'visitor-calendar-v1',
    dayLengthMs: DAY,
    rules: [
      {
        seasonId: 'spring-market',
        firstDay: 1,
        lastDay: 1,
        dailyArrivals: 2,
        stayDays: 3,
        arrivalMinuteOfDay: 8 * 60,
      },
    ],
  };
}

function visitorIdentities(fixture: W2aCountyFixture): readonly VisitorIdentity[] {
  const planned = planSeasonVisits({
    calendar: visitorCalendar(),
    seed: fixture.seed,
    fromDay: 0,
    toDay: 2,
    idPrefix: 'visitor',
  });
  const walletByPerson = new Map(
    fixture.visitors.map((visitor) => [visitor.visitorId, visitor.walletId]),
  );
  return fixture.people
    .filter((person) => person.visitor === true)
    .map((person, index) => {
      const visit = planned[index]!;
      return {
        version: 'visitors-v1' as const,
        visitorId: person.id,
        reason: 'passerby' as const,
        arrivesAt: OPENING + visit.arrivesAt,
        leavesAt: OPENING + visit.leavesAt,
        walletId: walletByPerson.get(person.id) ?? `wallet-${person.id}`,
        brainProfile: 'light' as const,
      };
    });
}

const homeOf = (householdId: string): string =>
  householdId === 'hh-chen'
    ? 'home-chen'
    : householdId === 'hh-li'
      ? 'home-li'
      : householdId === 'hh-zhao'
        ? 'home-zhao'
        : householdId === 'hh-wang'
          ? 'home-wang'
          : 'home-chen';

function locations(): {
  locationId: string;
  name: string;
  kind: 'residence' | 'education' | 'market' | 'social' | 'production' | 'food';
  activityAffinities: readonly string[];
  capacity: number | null;
}[] {
  return [...new Set(w2aCountyFixture().nameTables.places)].sort().map((locationId) => ({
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

function enterprise(
  enterpriseId: string,
  name: string,
  ownerAgentId: string,
  balance: number,
): WorldEnterpriseState {
  return {
    enterpriseId,
    name,
    ownerAgentId: ownerAgentId as never,
    occupationName: name,
    balance,
    inventory: {},
    maxEmployees: 2,
    employeeAgentIds: [],
    status: 'active',
    foundedAt: OPENING,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
  };
}

function buildOpeningWorld(fixture: W2aCountyFixture): WorldProjection {
  const people = fixture.people.filter(
    (person) => person.visitor !== true && person.lifeStage !== 'unborn',
  );
  const agents = people.map((person) => ({
    agentId: person.id as never,
    locationId: null,
    residenceLocationId: homeOf(person.householdId) as never,
    physiology: { energy: 100, satiety: 100, health: 100 },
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
  }));
  const enterprises = [
    enterprise('e-tea', 'tea-house', 'r-qian-zhanggui', 200),
    enterprise('e-noodle', 'noodle-shop', 'r-zhou-mianxiang', 300),
    enterprise('e-repair', 'repair-shop', 'r-wang-xiu', 100),
  ];
  const budgetBefore = 200;
  const moneySupply =
    agents.reduce((sum, agent) => sum + agent.balance, 0) +
    enterprises.reduce((sum, entry) => sum + entry.balance, 0) +
    budgetBefore;
  const base = createWorldProjection({
    agents,
    enterprises,
    locations: locations() as never,
    moneySupply,
    clock: { now: OPENING, tickDurationMs: 1_000 },
  });
  return {
    ...base,
    publicBudget: {
      cumulativeSpendingByService: {},
      serviceBalances: { [BUDGET_ACCOUNT]: budgetBefore },
      lastSettledAt: OPENING,
    },
  };
}

function clock(now: number): SimulationClock {
  return { now, tickDurationMs: 1_000 };
}

function timeAdvance(from: number, to: number, sequence: number): WorldEvent {
  return createEventEnvelope({
    id: `time-${to}`,
    simulationId: SIMULATION_ID,
    sequence,
    occurredAt: to,
    type: 'SimulationTimeAdvanced' as const,
    payload: { previous: clock(from), next: clock(to), deltaMs: to - from },
  });
}

const personById = (fixture: W2aCountyFixture, id: string): W2aPerson => {
  const person = fixture.people.find((entry) => entry.id === id);
  if (person === undefined) throw new Error(`missing-person:${id}`);
  return person;
};

function run(): VisitorScenarioResult {
  const fixture = w2aCountyFixture();
  const identities = visitorIdentities(fixture);
  const pensionSchedule: PensionSchedule = DEFAULT_PENSION_SCHEDULE;
  const pensionPort = createDefinitionPensionPort({ schedule: pensionSchedule });
  const subsidySchedule: SectorTaxScheduleV2 = {
    version: 'sector-tax-v2',
    items: [{ industryTag: 'retail', rate: -0.6, threshold: 0, budgetAccountId: BUDGET_ACCOUNT }],
  };

  const openingWorld = buildOpeningWorld(fixture);
  let world = openingWorld;
  const journal: WorldEvent[] = [];
  let sequence = 1;
  const commit = (event: WorldEvent): WorldEvent => {
    world = applyWorldEvent(world, event);
    journal.push(event);
    return event;
  };

  // 1. Track P retirement fact: the elder is already past the definition's retirement age.
  const elder = personById(fixture, 'r-chen-gusheng');
  const retirementDecision = decideRetirement({
    terms: lifeCourseTerms(),
    residentId: elder.id,
    ageDays: elder.ageDays,
    at: OPENING,
    alreadyRetired: false,
  });
  if (!retirementDecision.accepted) throw new Error(retirementDecision.reason);
  commit(
    createEventEnvelope({
      id: 'retirement-chen-gusheng',
      simulationId: SIMULATION_ID,
      sequence: sequence++,
      occurredAt: OPENING,
      type: 'ResidentRetired' as const,
      payload: {
        residentId: elder.id,
        at: OPENING,
        change: 'retired' as const,
        pensionScheduleId: retirementDecision.record.pensionScheduleId,
      },
    }),
  );

  // 2. The definition's pension port is triggered at the retirement instant and paid externally.
  const duePensions = pensionPort.dueTransfers(retirementDecision.record, OPENING);
  if (duePensions.length !== 1) throw new Error('pension-not-due');
  const pensionPlan = planPensionTransfer({
    schedule: pensionSchedule,
    scheduleId: retirementDecision.record.pensionScheduleId,
    residentId: elder.id,
    insuranceClass: 'standard',
    ageDays: elder.ageDays,
    retiredAt: retirementDecision.record.retiredAt,
    at: OPENING,
    projection: world,
    simulationId: SIMULATION_ID,
    requestId: 'pension-chen-gusheng',
    nextSequence: sequence++,
  });
  if (!pensionPlan.accepted) throw new Error(pensionPlan.reason);
  commit(pensionPlan.event);

  // 3. Deterministic seasonal arrivals; the boundary wallet starts outside the town.
  const initialBalances = [100, 90];
  for (const [index, visitor] of identities.entries()) {
    commit(
      planVisitorArrival({
        visitor,
        initialBalance: initialBalances[index] ?? 0,
        simulationId: SIMULATION_ID,
        requestId: `arrival-${visitor.visitorId}`,
        nextSequence: sequence++,
      }),
    );
  }

  // 4. The visitors choose where to spend: tea house and noodle shop, both real enterprises.
  const spendPlanA = planVisitorSpend({
    visitor: identities[0]!,
    walletBalance: initialBalances[0]!,
    amount: 30,
    sellerId: 'e-tea',
    sellerKind: 'enterprise',
    at: OPENING + DAY + 2 * 3_600_000,
    period: 'visitor:day-1',
    simulationId: SIMULATION_ID,
    requestId: 'spend-a',
    nextSequence: sequence++,
  });
  if (!spendPlanA.accepted) throw new Error(spendPlanA.reason);
  commit(spendPlanA.event);

  const spendPlanB = planVisitorSpend({
    visitor: identities[1]!,
    walletBalance: initialBalances[1]!,
    amount: 20,
    sellerId: 'e-noodle',
    sellerKind: 'enterprise',
    at: OPENING + DAY + 3 * 3_600_000,
    period: 'visitor:day-1',
    simulationId: SIMULATION_ID,
    requestId: 'spend-b',
    nextSequence: sequence++,
  });
  if (!spendPlanB.accepted) throw new Error(spendPlanB.reason);
  commit(spendPlanB.event);
  const spentTotal = 30 + 20;

  // 5. Departure: the leftover never entered the town.
  commit(timeAdvance(OPENING, OPENING + 3 * DAY, sequence++));
  commit(
    planVisitorDeparture({
      visitor: identities[0]!,
      walletBalance: spendPlanA.remaining,
      at: OPENING + 3 * DAY,
      simulationId: SIMULATION_ID,
      requestId: 'departure-a',
      nextSequence: sequence++,
    }),
  );
  commit(timeAdvance(OPENING + 3 * DAY, OPENING + 4 * DAY, sequence++));
  commit(
    planVisitorDeparture({
      visitor: identities[1]!,
      walletBalance: spendPlanB.remaining,
      at: OPENING + 4 * DAY,
      simulationId: SIMULATION_ID,
      requestId: 'departure-b',
      nextSequence: sequence++,
    }),
  );

  // 6. Subsidy from a funded budget account: first pays, second is refused for lack of funds.
  const subsidyAt = OPENING + 8 * DAY;
  const budgetBefore = world.publicBudget?.serviceBalances[BUDGET_ACCOUNT] ?? 0;
  const firstSubsidy = planSectorSubsidy({
    schedule: subsidySchedule,
    industryTag: 'retail',
    base: 200,
    budgetAccountId: BUDGET_ACCOUNT,
    recipientId: 'e-repair',
    recipientKind: 'enterprise',
    period: 'subsidy:day-8',
    at: subsidyAt,
    projection: world,
    simulationId: SIMULATION_ID,
    requestId: 'subsidy-first',
    nextSequence: sequence++,
  });
  if (firstSubsidy.status !== 'paid') throw new Error(`subsidy-first-${firstSubsidy.status}`);
  commit(firstSubsidy.event);
  const secondSubsidy = planSectorSubsidy({
    schedule: subsidySchedule,
    industryTag: 'retail',
    base: 200,
    budgetAccountId: BUDGET_ACCOUNT,
    recipientId: 'e-repair',
    recipientKind: 'enterprise',
    period: 'subsidy:day-8b',
    at: subsidyAt + 1,
    projection: world,
    simulationId: SIMULATION_ID,
    requestId: 'subsidy-second',
    nextSequence: sequence++,
  });
  if (secondSubsidy.status !== 'refused') throw new Error(`subsidy-second-${secondSubsidy.status}`);
  commit(secondSubsidy.event);
  const budgetAfter = world.publicBudget?.serviceBalances[BUDGET_ACCOUNT] ?? 0;

  // 7. BoP identity over the two new classes.
  let fold = emptyBopV2Fold();
  for (const event of journal) {
    if (event.type === 'VisitorSpent')
      fold = addBopV2Line(fold, {
        class: 'visitor-spending',
        direction: 'in',
        amount: event.payload.amount,
        counterpartyId: event.payload.sellerId,
        period: event.payload.period,
      });
    if (event.type === 'TransferSchedulePosted')
      fold = addBopV2Line(fold, {
        class: 'transfer-schedule',
        direction: 'in',
        amount: event.payload.amount,
        counterpartyId: event.payload.beneficiaryId,
        period: event.payload.period,
      });
  }
  const moneySupplyChange = world.moneySupply - openingWorld.moneySupply;
  let identityHolds = false;
  try {
    assertBopV2Identity({ fold, moneySupplyChange });
    identityHolds = true;
  } catch {
    identityHolds = false;
  }

  const populationCandidates = fixture.people
    .filter((person) => person.lifeStage !== 'unborn')
    .map((person) => ({
      residentId: person.id,
      ...(person.visitor === true ? { visitor: true } : {}),
      ageDays: person.ageDays,
    }));
  const countedResidents = statisticalResidents(populationCandidates);
  const visitorIds = fixture.people
    .filter((person) => person.visitor === true)
    .map((person) => person.id)
    .sort();

  const replayed = replay(openingWorld, journal);
  return {
    fixture,
    opening: OPENING,
    journal,
    openingWorld,
    live: world,
    replayed,
    visitors: {
      identities,
      plannedArrivals: identities.map((visitor) => ({
        visitorId: visitor.visitorId,
        arrivesAt: visitor.arrivesAt,
      })),
      spentTotal,
      leftoverTotal: spendPlanA.remaining + spendPlanB.remaining,
      departed: journal
        .filter((event) => event.type === 'VisitorDeparted')
        .map((event) => event.payload.visitorId),
    },
    pension: {
      residentId: elder.id,
      retiredAt: retirementDecision.record.retiredAt,
      amount: duePensions[0]!.amount,
      scheduleId: retirementDecision.record.pensionScheduleId,
    },
    subsidy: {
      paid: firstSubsidy.event.payload.amount,
      refused: 1,
      budgetBefore,
      budgetAfter,
      refusalReason: secondSubsidy.reason,
    },
    bop: {
      fold,
      visitorSpending: bopV2Totals(fold).visitorSpending,
      transferSchedule: bopV2Totals(fold).transferSchedule,
      unclassified: bopV2Totals(fold).unclassified,
      moneySupplyChange,
      identityHolds,
    },
    population: { countedResidents, visitorIds },
    bytesEqual: stableJson(world) === stableJson(replayed),
  };
}

function replay(opening: WorldProjection, journal: readonly WorldEvent[]): WorldProjection {
  let world = structuredClone(opening);
  for (const event of journal) world = applyWorldEvent(world, event);
  return world;
}

/** The one entry point tests use; each call is pure from the opening snapshot. */
export function runVisitorGoldenScenario(): VisitorScenarioResult {
  return run();
}

/** The session policy a real runtime would bind; exported for the catalog assertions. */
export const VISITOR_SESSION_POLICY = DEFAULT_VISITOR_SESSION_POLICY;
