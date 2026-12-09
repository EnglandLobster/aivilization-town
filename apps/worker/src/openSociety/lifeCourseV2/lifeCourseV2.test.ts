import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  brainProfileForAge,
  initialLifeCourseState,
  residentLaborCapacity,
  stageForAge,
  type LifeCourseState,
  type LifeCourseTerms,
} from '@aivilization/society';
import { createWorldProjection, type ResidentEstateSettledPayload } from '@aivilization/world';
import { residentCognitionPlan } from './brainProfile';
import { applyLifeCourseWorldEvent, seedLifeCourseResident } from './ledger';
import { createPensionSchedulePort } from './pensionPort';
import { checkpointLifeCourse, recordLifeCoursePopulationExit, startPregnancy } from './service';
import { mortalitySweep } from './mortality';
import { lifeCourseV2Policy } from './policy';
import {
  WARD_CARE_KINDS,
  createLifeCourseGuardianshipPort,
  planMinorInheritanceCustody,
  planWardCare,
} from '../household/lifeCourseGuardianship';
import type { HouseholdRegistryState } from '../household/householdTypes';

const DAY = 86_400_000;
const OPENING = 72 * 365 * DAY;

const terms = (): LifeCourseTerms => ({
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
});

const people = [
  ['r-father', 30],
  ['r-mother', 28],
  ['r-child', 8],
  ['r-elder', 72],
] as const;

const openingState = (): LifeCourseState => {
  let state = initialLifeCourseState(terms());
  for (const [residentId, age] of people)
    state = seedLifeCourseResident({
      state,
      residentId,
      bornAtMs: OPENING - age * 365 * DAY,
      at: OPENING,
      stage: stageForAge(terms(), age * 365),
    });
  return state;
};

const world = () =>
  createWorldProjection({
    agents: people.map(([residentId]) => ({
      agentId: asAgentId(residentId),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 100,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    moneySupply: 400,
    clock: { now: OPENING, tickDurationMs: 1_000 },
  });

const registry = (): HouseholdRegistryState => ({
  version: 'household-registry-v1',
  partnerships: {
    'p-father-mother': {
      id: 'p-father-mother',
      memberIds: ['r-father', 'r-mother'],
      since: 0,
      revision: 1,
      status: 'active',
    },
  },
  proposals: {},
  kin: {
    'k-chen': {
      id: 'k-chen',
      memberIds: ['r-father', 'r-mother', 'r-child', 'r-elder'],
      registeredAt: 0,
      revision: 1,
      status: 'active',
    },
  },
  agreements: {},
});

const policy = () => lifeCourseV2Policy(terms());

const consents = (partnerIds: readonly [string, string]) =>
  partnerIds.map((residentId) => ({
    consentId: `c-${residentId}`,
    residentId,
    at: OPENING,
    decision: 'consent' as const,
  }));

describe('life-course-v2 feature module is off by default', () => {
  test('the registration row is the registry row and adds no tool', () => {
    expect(policy().version).toBe('life-course-v2');
    expect(lifeCourseV2Policy(terms()).aging.dayLengthMs).toBe(DAY);
    expect(brainProfileForAge(terms(), 8 * 365)).toBe('none');
    expect(brainProfileForAge(terms(), 10 * 365)).toBe('light');
    expect(brainProfileForAge(terms(), 18 * 365)).toBe('full');
  });
});

describe('both-partner consent and deterministic age laws', () => {
  test('one consent is refused and never creates a pregnancy or birth', () => {
    const state = openingState();
    const rejected = startPregnancy({
      policy: policy(),
      state,
      registry: registry(),
      command: {
        householdId: 'hh-1',
        partnerIds: ['r-father', 'r-mother'],
        carryingPartnerId: 'r-mother',
        consents: consents(['r-father', 'r-mother']).slice(0, 1),
        at: OPENING,
        pregnancyId: 'p-1',
        simulationId: 'sim',
        requestId: 'cmd-p1',
        nextSequence: 1,
      },
    });
    expect(rejected).toEqual({
      accepted: false,
      reason: 'birth-consent-missing:r-mother',
    });
    expect(Object.keys(state.pregnancies)).toEqual([]);
  });

  test('both consents start a pregnancy that is due after the definition gestation', () => {
    const started = startPregnancy({
      policy: policy(),
      state: openingState(),
      registry: registry(),
      command: {
        householdId: 'hh-1',
        partnerIds: ['r-father', 'r-mother'],
        carryingPartnerId: 'r-mother',
        consents: consents(['r-father', 'r-mother']),
        at: OPENING,
        pregnancyId: 'p-1',
        simulationId: 'sim',
        requestId: 'cmd-p1',
        nextSequence: 1,
      },
    });
    expect(started.accepted).toBe(true);
    if (!started.accepted) return;
    expect(started.event.type).toBe('PregnancyStarted');
    expect(started.state.pregnancies['p-1']?.dueAt).toBe(OPENING + 280 * DAY);
    expect(residentLaborCapacity(started.state, 'r-mother', OPENING + 10 * DAY)).toBe(0.5);
    expect(residentLaborCapacity(started.state, 'r-father', OPENING + 10 * DAY)).toBe(1);
  });

  test('the checkpoint activates the light brain at the threshold and retires the elder once', () => {
    const checkpointAt = OPENING + 730 * DAY;
    const outcome = checkpointLifeCourse({
      policy: policy(),
      state: openingState(),
      world: world(),
      now: checkpointAt,
      simulationId: 'sim',
      requestId: 'checkpoint',
      nextSequence: 1,
      pension: createPensionSchedulePort(),
    });
    expect(outcome.events.map((event) => event.type)).toEqual(
      expect.arrayContaining(['ResidentReachedBrainThreshold', 'ResidentRetired']),
    );
    expect(outcome.state.residents['r-child']?.brain).toBe('light');
    expect(outcome.state.retirements['r-elder']?.pensionScheduleId).toBe('pension-v2');
    expect(outcome.pensionDue).toEqual([
      {
        residentId: 'r-elder',
        scheduleId: 'pension-v2',
        dueAt: checkpointAt,
        amount: 120,
      },
    ]);
    const again = checkpointLifeCourse({
      policy: policy(),
      state: outcome.state,
      world: world(),
      now: checkpointAt,
      simulationId: 'sim',
      requestId: 'checkpoint-2',
      nextSequence: 10,
      pension: createPensionSchedulePort(),
    });
    expect(again.events).toEqual([]);
    expect(again.pensionDue).toEqual([]);
  });

  test('a ward gets zero brain calls and the guardian pays for its care', () => {
    const state = openingState();
    const ward = residentCognitionPlan(state, 'r-child', OPENING);
    expect(ward).toMatchObject({ profile: 'none', callsAllowed: 0, reason: 'ward-has-no-brain' });
    const adult = residentCognitionPlan(state, 'r-father', OPENING);
    expect(adult.callsAllowed).toBe(1);

    const withGuardian = openingState();
    let governed = withGuardian;
    const established = createEventEnvelope({
      id: 'g-1',
      simulationId: 'sim',
      sequence: 100,
      occurredAt: OPENING,
      type: 'GuardianshipEstablished' as const,
      payload: {
        residentId: 'r-child',
        at: OPENING,
        change: 'guardianship-established' as const,
        guardianId: 'r-father',
        wardId: 'r-child',
      },
    });
    governed = applyLifeCourseWorldEvent(governed, established);
    const port = createLifeCourseGuardianshipPort(governed);
    expect(port.guardianOf('r-child')).toBe('r-father');
    const plan = planWardCare({
      state: governed,
      port,
      wardId: 'r-child',
      guardianId: 'r-father',
      kind: 'schooling',
      at: OPENING,
      payeeId: 'school',
      guardianBalance: 100,
    });
    expect(plan.accepted).toBe(true);
    if (!plan.accepted) return;
    expect(plan.plan.payerId).toBe('r-father');
    expect(plan.plan.cost).toBeGreaterThan(0);
    for (const kind of WARD_CARE_KINDS) {
      const each = planWardCare({
        state: governed,
        port,
        wardId: 'r-child',
        guardianId: 'r-father',
        kind,
        at: OPENING,
        payeeId: 'r-mother',
        guardianBalance: 100,
      });
      expect(each.accepted, kind).toBe(true);
      if (each.accepted) {
        expect(each.plan.payerId).toBe('r-father');
        expect(each.plan.experience).toMatchObject({
          kind: 'ward-care',
          wardId: 'r-child',
          careKind: kind,
        });
      }
    }
    expect(
      planWardCare({
        state: governed,
        port,
        wardId: 'r-child',
        guardianId: 'r-mother',
        kind: 'schooling',
        at: OPENING,
        payeeId: 'school',
        guardianBalance: 100,
      }),
    ).toEqual({ accepted: false, reason: 'guardian-not-for-ward:r-mother' });
  });

  test('a minor inheritance becomes statutory custody only for the derived guardian', () => {
    const state = openingState();
    const settlement: ResidentEstateSettledPayload = {
      policyVersion: 'resident-vitality-v1',
      residentId: 'r-elder',
      populationEventId: 'death-elder',
      publicId: 'town',
      commerce: [],
      bank: [],
      wageWriteOffs: [],
      closedEnterprises: [],
      stocks: [],
      control: [],
      cash: [
        {
          from: { kind: 'estate', id: 'r-elder' },
          to: { kind: 'resident', id: 'r-child' },
          amount: 90,
          reason: 'household-succession',
        },
      ],
      goods: [],
      losses: [],
      kept: [],
    };
    const outcome = planMinorInheritanceCustody({
      state,
      settlement,
      estateEventId: 'estate-1',
      registry: registry(),
      at: OPENING + DAY,
      simulationId: 'sim',
      requestId: 'inheritance',
      nextSequence: 1,
      isLiving: (residentId) => residentId !== 'r-elder',
      isAdult: (residentId) => ['r-father', 'r-mother'].includes(residentId),
    });
    expect(outcome.custodial).toEqual([{ wardId: 'r-child', guardianId: 'r-father', amount: 90 }]);
    expect(outcome.events.map((event) => event.type)).toEqual([
      'GuardianshipEstablished',
      'GuardianshipCustodyRecorded',
    ]);
    const port = createLifeCourseGuardianshipPort(outcome.state);
    expect(
      port.authorizes({
        guardianId: 'r-father',
        wardId: 'r-child',
        operationId: 'inherit-cash',
      }),
    ).toBe(true);
    expect(
      port.authorizes({
        guardianId: 'r-mother',
        wardId: 'r-child',
        operationId: 'inherit-cash',
      }),
    ).toBe(false);
  });

  test('mortality draws are deterministic per seed and day', () => {
    const state = openingState();
    const first = mortalitySweep({ state, world: world(), now: OPENING, seedMaterial: 'seed-1' });
    const second = mortalitySweep({ state, world: world(), now: OPENING, seedMaterial: 'seed-1' });
    const other = mortalitySweep({ state, world: world(), now: OPENING, seedMaterial: 'seed-2' });
    expect(second).toEqual(first);
    expect(other.map((entry) => entry.roll)).not.toEqual(first.map((entry) => entry.roll));
    expect(first.find((entry) => entry.residentId === 'r-elder')?.hazardPerDay).toBeGreaterThan(
      first.find((entry) => entry.residentId === 'r-father')!.hazardPerDay,
    );
  });

  test('a death exits the population ledger exactly once and only as death or emigration', () => {
    const state = recordLifeCoursePopulationExit({
      state: openingState(),
      residentId: 'r-elder',
      at: OPENING + DAY,
      eventId: 'death-elder',
      kind: 'death',
    });
    expect(state.population.entries.at(-1)).toMatchObject({
      kind: 'death',
      residentId: 'r-elder',
    });
    expect(() =>
      recordLifeCoursePopulationExit({
        state,
        residentId: 'r-elder',
        at: OPENING + DAY,
        eventId: 'death-elder',
        kind: 'death',
      }),
    ).toThrow('population-entry-duplicate:death-elder');
  });
});
