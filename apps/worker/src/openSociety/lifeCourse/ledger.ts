/**
 * The `life-course-v2` ledger fold (Track P).
 *
 * The world projection writes only the fields it owns (a newborn body, a stage, a retirement).
 * Pregnancies, brain profiles, guardianships, custody and the population ledger are this context's
 * aggregate, so the worker folds the same committed events into `LifeCourseState`. The fold is
 * pure and validates every fact: replay from the same journal rebuilds the same bytes.
 */
import {
  GUARDIANSHIP_OPERATIONS,
  applyLifeCourseFact,
  brainProfileForAge,
  stageForAge,
  type BirthRegistration,
  type GuardianshipOperation,
  type LifeCourseState,
  type PregnancyRecord,
  type RetirementRecord,
} from '@aivilization/society';
import type { WorldEvent } from '@aivilization/world';

const STATUTORY_OPERATIONS: readonly GuardianshipOperation[] = GUARDIANSHIP_OPERATIONS.filter(
  (operation) => operation !== 'inherit-cash',
);

/** Fold one committed world event into the life-course ledger; unrelated facts change nothing. */
export function applyLifeCourseWorldEvent(
  state: LifeCourseState,
  event: WorldEvent,
): LifeCourseState {
  switch (event.type) {
    case 'PregnancyStarted': {
      const payload = event.payload;
      const pregnancy: PregnancyRecord = {
        version: 'birth-policy-v1',
        pregnancyId: payload.pregnancyId,
        householdId: payload.householdId,
        partnerIds: [payload.partnerIds[0]!, payload.partnerIds[1]!],
        carryingPartnerId: payload.carryingPartnerId,
        startedAt: payload.at,
        dueAt: payload.dueAt,
        gestationDays: payload.gestationDays,
        dailyCost: payload.dailyCost,
        laborCapacityMultiplier: payload.laborCapacityMultiplier,
        status: 'expecting',
      };
      return applyLifeCourseFact(state, { type: 'pregnancy-started', pregnancy });
    }
    case 'ResidentBorn': {
      const payload = event.payload;
      const newborn = payload.newResident;
      if (newborn === undefined) throw Error('life-course-born-without-body');
      const birthId = payload.birthId ?? `birth:${event.id}`;
      const partnerIds = payload.partnerIds;
      if (partnerIds?.length !== 2) throw Error('life-course-born-without-partners');
      const pregnancyId = payload.pregnancyId ?? `pregnancy:${birthId}`;
      // A child is born on its due date. The checkpoint that registers the birth may run later
      // (a time step that does not end exactly on the due instant), and the fact carries that
      // registration instant; the registered birth instant is still the due date.
      const dueAt = state.pregnancies[pregnancyId]?.dueAt;
      if (dueAt !== undefined && payload.at < dueAt) throw Error('life-course-birth-before-due');
      const registration: BirthRegistration = {
        version: 'birth-policy-v1',
        birthId,
        pregnancyId,
        residentId: payload.residentId,
        householdId: newborn.householdId,
        partnerIds: [partnerIds[0]!, partnerIds[1]!],
        bornAt: dueAt ?? payload.at,
        stage: 'infant',
        brain: 'none',
        guardianId: payload.guardianId ?? partnerIds[0]!,
        source: 'birth-registration',
      };
      return applyLifeCourseFact(state, { type: 'born', registration });
    }
    case 'ResidentLifeStageChanged': {
      const payload = event.payload;
      if (payload.stage === undefined) throw Error('life-course-stage-without-stage');
      return applyLifeCourseFact(state, {
        type: 'life-stage-changed',
        residentId: payload.residentId,
        stage: payload.stage,
        at: payload.at,
      });
    }
    case 'ResidentReachedBrainThreshold':
      return applyLifeCourseFact(state, {
        type: 'brain-threshold',
        residentId: event.payload.residentId,
        at: event.payload.at,
        profile: 'light',
      });
    case 'ResidentRetired': {
      const payload = event.payload;
      if (payload.pensionScheduleId === undefined)
        throw Error('life-course-retirement-without-schedule');
      const resident = state.residents[payload.residentId];
      if (resident === undefined) throw Error(`life-course-unknown-resident:${payload.residentId}`);
      const record: RetirementRecord = {
        version: 'retirement-v1',
        residentId: payload.residentId,
        retiredAt: payload.at,
        ageDays: payload.ageDays ?? (payload.at - resident.bornAtMs) / state.aging.dayLengthMs,
        pensionScheduleId: payload.pensionScheduleId,
        status: 'retired',
      };
      return applyLifeCourseFact(state, { type: 'retired', record });
    }
    case 'GuardianshipEstablished': {
      const payload = event.payload;
      const guardianId = payload.guardianId;
      const wardId = payload.wardId ?? payload.residentId;
      if (guardianId === undefined) throw Error('life-course-guardianship-without-guardian');
      // A guardian who died hands the ward over: their guardianship ends, the next one begins.
      if (
        payload.succeeds !== undefined &&
        state.guardianships.records[wardId]?.guardianId !== payload.succeeds
      )
        throw Error(`life-course-guardianship-succeeds-mismatch:${wardId}`);
      const handedOver =
        payload.succeeds === undefined
          ? state
          : applyLifeCourseFact(state, {
              type: 'guardianship',
              fact: { type: 'ended', wardId, at: payload.at, reason: 'guardian-died' },
            });
      return applyLifeCourseFact(handedOver, {
        type: 'guardianship',
        fact: {
          type: 'established',
          record: {
            version: 'guardianship-v1',
            recordId: `guardianship:${wardId}`,
            guardianId,
            wardId,
            source: 'statutory',
            from: payload.at,
            operations: STATUTORY_OPERATIONS,
            status: 'active',
          },
        },
      });
    }
    case 'ResidentMovedIn': {
      const { residentId, ageDays, at } = event.payload;
      return applyLifeCourseFact(state, {
        type: 'seeded',
        residentId,
        bornAtMs: 0,
        measuredAgeDays: ageDays,
        at,
        stage: stageForAge(state.terms, ageDays),
        brain: brainProfileForAge(state.terms, ageDays),
        populationEventId: event.id,
      });
    }
    case 'ResidentArrivedFromTown': {
      // Their age came with them; somebody this town already keeps goes on ageing by its own record.
      const { journey, at } = event.payload;
      const { actorId: residentId } = journey;
      const { ageDays, retired } = journey.person ?? {};
      if (ageDays === undefined) return state;
      const known =
        state.residents[residentId] !== undefined
          ? state
          : applyLifeCourseFact(state, {
              type: 'seeded',
              residentId,
              bornAtMs: 0,
              measuredAgeDays: ageDays,
              at,
              stage: stageForAge(state.terms, ageDays),
              brain: brainProfileForAge(state.terms, ageDays),
              populationEventId: event.id,
            });
      // Whoever retired in another town is retired here too, and has their pension from there.
      if (
        retired !== true ||
        known.retirements[residentId] !== undefined ||
        known.residents[residentId]?.stage !== 'elder'
      )
        return known;
      const record: RetirementRecord = {
        version: 'retirement-v1',
        residentId,
        retiredAt: at,
        ageDays,
        pensionScheduleId: state.terms.retirement.pensionScheduleId,
        status: 'retired',
        pensionElsewhere: true,
      };
      return applyLifeCourseFact(known, { type: 'retired', record });
    }
    case 'AgentDied':
      return state.residents[event.payload.agentId] === undefined
        ? state
        : applyLifeCourseFact(state, {
            type: 'population',
            entry: {
              kind: 'death',
              residentId: event.payload.agentId,
              at: event.payload.diedAt,
              eventId: event.id,
            },
          });
    case 'AgentEmigrated':
      return state.residents[event.payload.agentId] === undefined
        ? state
        : applyLifeCourseFact(state, {
            type: 'population',
            entry: {
              kind: 'emigration',
              residentId: event.payload.agentId,
              at: event.payload.emigratedAt,
              eventId: event.id,
            },
          });
    default:
      return state;
  }
}

/**
 * Seeds an opening resident from the town's birth anchor. The caller supplies the stage and, when
 * omitted, the brain profile the age law grants; the seed validates both so a scripted town cannot
 * start a child with a full brain or an adult with none.
 */
export function seedLifeCourseResident(input: {
  readonly state: LifeCourseState;
  readonly residentId: string;
  readonly bornAtMs: number;
  readonly at: number;
  readonly stage: LifeCourseState['residents'][string]['stage'];
  /** The age measured at `at`, when the birth instant cannot express it (a founded elder). */
  readonly measuredAgeDays?: number;
}): LifeCourseState {
  const ageDays =
    input.measuredAgeDays ?? (input.at - input.bornAtMs) / input.state.aging.dayLengthMs;
  return applyLifeCourseFact(input.state, {
    type: 'seeded',
    residentId: input.residentId,
    bornAtMs: input.bornAtMs,
    at: input.at,
    stage: input.stage,
    brain: brainProfileForAge(input.state.terms, ageDays),
    populationEventId: `opening:${input.residentId}`,
    ...(input.measuredAgeDays === undefined ? {} : { measuredAgeDays: input.measuredAgeDays }),
  });
}
