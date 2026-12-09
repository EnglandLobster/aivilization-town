import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { applyW1ProjectionEvent } from '../w1Applier';
import { registeredWorldEventAppliers } from '../worldAppliers';
import { createWorldProjection, type WorldProjection } from '../projection';
import { applyLifeCourseProjectionEvent } from './lifeCourse';

const projection = (): WorldProjection =>
  createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r-father'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: asAgentId('r-mother'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    locations: [
      {
        locationId: 'home-1' as never,
        name: 'home',
        kind: 'residence',
        activityAffinities: [],
        capacity: 4,
      },
    ],
    moneySupply: 200,
    clock: { now: 1_000, tickDurationMs: 1_000 },
  });

const birth = (overrides: Record<string, unknown> = {}) =>
  createEventEnvelope({
    id: 'birth-event',
    simulationId: 'sim',
    sequence: 1,
    occurredAt: 1_000,
    type: 'ResidentBorn' as const,
    payload: {
      residentId: 'born-1',
      at: 1_000,
      change: 'born' as const,
      stage: 'infant' as const,
      partnerIds: ['r-father', 'r-mother'],
      pregnancyId: 'p-1',
      birthId: 'b-1',
      newResident: {
        residentId: 'born-1',
        displayName: 'Newborn',
        householdId: 'hh-1',
        residenceLocationId: 'home-1',
      },
      ...overrides,
    },
  });

describe('life-course world applier', () => {
  test('is registered after W1 and never replaces it', () => {
    const registered = registeredWorldEventAppliers();
    expect(registered[0]).toBe(applyW1ProjectionEvent);
    expect(registered).toContain(applyLifeCourseProjectionEvent);
  });

  test('a birth adds one body with no money or goods and changes no supply', () => {
    const before = projection();
    const next = applyLifeCourseProjectionEvent(before, birth())!;
    expect(next.agents['born-1']).toMatchObject({
      balance: 0,
      job: null,
      lifeStage: 'child',
      registeredAtMs: 1_000,
      inventory: {},
      registration: { displayName: 'Newborn', creatorId: 'hh-1' },
    });
    expect(next.moneySupply).toBe(before.moneySupply);
    expect(before.agents['born-1']).toBeUndefined();
    expect(() => applyLifeCourseProjectionEvent(next, birth())).toThrow(
      'life-course-birth-resident-exists:born-1',
    );
  });

  test('a birth cannot mint money, carry goods or name a missing guardian-side partner', () => {
    expect(() =>
      applyLifeCourseProjectionEvent(
        projection(),
        birth({
          newResident: {
            residentId: 'born-1',
            displayName: 'Newborn',
            householdId: 'hh-1',
            inventory: { grain: 1 },
          },
        }),
      ),
    ).toThrow('life-course-birth-inventory-must-be-empty');
    expect(() =>
      applyLifeCourseProjectionEvent(
        projection(),
        birth({ partnerIds: ['r-father', 'r-stranger'] }),
      ),
    ).toThrow('life-course-unknown-resident:r-stranger');
    expect(() =>
      applyLifeCourseProjectionEvent(projection(), birth({ change: 'stage-changed' })),
    ).toThrow('life-course-birth-change');
    expect(() =>
      applyLifeCourseProjectionEvent(
        projection(),
        birth({
          newResident: {
            residentId: 'born-1',
            displayName: 'Newborn',
            householdId: 'hh-1',
            physiology: { energy: 150, satiety: 100, health: 100 },
          },
        }),
      ),
    ).toThrow('life-course-birth-physiology');
  });

  test('stage changes and retirement update only the fields the projection owns', () => {
    const afterBirth = applyLifeCourseProjectionEvent(projection(), birth())!;
    const staged = applyLifeCourseProjectionEvent(
      afterBirth,
      createEventEnvelope({
        id: 'stage',
        simulationId: 'sim',
        sequence: 2,
        occurredAt: 2_000,
        type: 'ResidentLifeStageChanged' as const,
        payload: {
          residentId: 'born-1',
          at: 2_000,
          change: 'stage-changed' as const,
          stage: 'child' as const,
        },
      }),
    )!;
    expect(staged.agents['born-1']?.lifeStage).toBe('child');
    const retired = applyLifeCourseProjectionEvent(
      staged,
      createEventEnvelope({
        id: 'retire',
        simulationId: 'sim',
        sequence: 3,
        occurredAt: 3_000,
        type: 'ResidentRetired' as const,
        payload: {
          residentId: 'r-father',
          at: 3_000,
          change: 'retired' as const,
          pensionScheduleId: 'pension-v2',
        },
      }),
    )!;
    expect(retired.agents['r-father']).toMatchObject({
      job: null,
      retiredAtMs: 3_000,
      lifeStage: 'elderly',
    });
    expect(() =>
      applyLifeCourseProjectionEvent(
        retired,
        createEventEnvelope({
          id: 'retire-again',
          simulationId: 'sim',
          sequence: 4,
          occurredAt: 3_000,
          type: 'ResidentRetired' as const,
          payload: {
            residentId: 'r-father',
            at: 3_000,
            change: 'retired' as const,
            pensionScheduleId: 'pension-v2',
          },
        }),
      ),
    ).toThrow('life-course-retirement-duplicate:r-father');
  });

  test('pregnancies, brain thresholds, guardianships and custody are validated facts only', () => {
    const before = projection();
    const events = [
      createEventEnvelope({
        id: 'pregnancy',
        simulationId: 'sim',
        sequence: 1,
        occurredAt: 1_000,
        type: 'PregnancyStarted' as const,
        payload: {
          pregnancyId: 'p-1',
          householdId: 'hh-1',
          partnerIds: ['r-father', 'r-mother'],
          carryingPartnerId: 'r-mother',
          at: 1_000,
          dueAt: 281_000,
          gestationDays: 280,
          dailyCost: 4,
          laborCapacityMultiplier: 0.5,
        },
      }),
      createEventEnvelope({
        id: 'brain',
        simulationId: 'sim',
        sequence: 2,
        occurredAt: 1_000,
        type: 'ResidentReachedBrainThreshold' as const,
        payload: {
          residentId: 'r-father',
          at: 1_000,
          change: 'brain-threshold' as const,
          profile: 'light' as const,
        },
      }),
      createEventEnvelope({
        id: 'guardianship',
        simulationId: 'sim',
        sequence: 3,
        occurredAt: 1_000,
        type: 'GuardianshipEstablished' as const,
        payload: {
          residentId: 'r-mother',
          at: 1_000,
          change: 'guardianship-established' as const,
          guardianId: 'r-father',
          wardId: 'r-mother',
        },
      }),
      createEventEnvelope({
        id: 'custody',
        simulationId: 'sim',
        sequence: 4,
        occurredAt: 1_000,
        type: 'GuardianshipCustodyRecorded' as const,
        payload: {
          wardId: 'r-mother',
          guardianId: 'r-father',
          at: 1_000,
          amount: 40,
          sourceEventId: 'estate-1',
          source: 'statutory' as const,
        },
      }),
    ];
    for (const event of events) expect(applyLifeCourseProjectionEvent(before, event)).toBe(before);
    expect(() =>
      applyLifeCourseProjectionEvent(
        before,
        createEventEnvelope({
          id: 'bad-pregnancy',
          simulationId: 'sim',
          sequence: 1,
          occurredAt: 1_000,
          type: 'PregnancyStarted' as const,
          payload: {
            pregnancyId: 'p-1',
            householdId: 'hh-1',
            partnerIds: ['r-father', 'r-father'],
            carryingPartnerId: 'r-mother',
            at: 1_000,
            dueAt: 281_000,
            gestationDays: 280,
            dailyCost: 4,
            laborCapacityMultiplier: 0.5,
          },
        }),
      ),
    ).toThrow('life-course-pregnancy-partners');
  });
});
