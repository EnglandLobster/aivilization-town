/**
 * The `life-course-v2` application state: the population facts a town folds from its committed
 * life-course events. It is a pure event-sourced state — one fact in, one state out — so replay
 * rebuilds the same ages, stages, brains, pregnancies, guardianships, retirements and population
 * ledger byte for byte. It decides no birth, no retirement and no custody; those decisions arrive
 * as facts from the procedures.
 */
import {
  LIFE_TABLE_AGING_POLICY,
  ageDaysAt,
  assertAgingPolicy,
  brainProfileForAge,
  laborCapacityForStage,
  stageForAge,
  type AgingPolicy,
} from './aging';
import type { BirthRegistration, PregnancyRecord } from './birth';
import type { GuardianshipFact, GuardianshipRegister, WardCareKind } from './guardianship';
import { applyGuardianshipFact, emptyGuardianshipRegister } from './guardianship';
import {
  applyPopulationEntry,
  emptyPopulationLedger,
  type PopulationEntry,
  type PopulationLedger,
} from './population';
import type { RetirementRecord } from './retirement';
import type { LifeCourseTerms, LifeStage } from './contract';

export const LIFE_COURSE_STATE_VERSION = 'life-course-v2' as const;

export type BrainProfile = 'none' | 'light' | 'full';

export type ResidentAgeState = {
  readonly bornAtMs: number;
  readonly stage: LifeStage;
  readonly brain: BrainProfile;
  readonly stageSince: number;
  readonly brainSince: number;
  /**
   * An age measured at seeding when the birth instant cannot express it (a town founded with
   * elders, whose births precede simulation time 0). Absent on every resident whose age derives
   * from `bornAtMs`; `residentAgeDays` adds the elapsed time since seeding.
   */
  readonly measuredAgeDays?: number;
};

export type WardCareExperience = {
  readonly id: string;
  readonly wardId: string;
  readonly guardianId: string;
  readonly kind: WardCareKind;
  readonly at: number;
  readonly amount: number;
};

export type LifeCourseState = {
  readonly version: typeof LIFE_COURSE_STATE_VERSION;
  readonly terms: LifeCourseTerms;
  readonly aging: AgingPolicy;
  readonly residents: Readonly<Record<string, ResidentAgeState>>;
  readonly pregnancies: Readonly<Record<string, PregnancyRecord>>;
  readonly births: Readonly<Record<string, BirthRegistration>>;
  readonly guardianships: GuardianshipRegister;
  readonly retirements: Readonly<Record<string, RetirementRecord>>;
  readonly population: PopulationLedger;
  /** Care facts accumulated into each ward's biography; code adds no narrative. */
  readonly careExperiences: Readonly<Record<string, WardCareExperience>>;
};

export type LifeCourseFact =
  | {
      readonly type: 'seeded';
      readonly residentId: string;
      readonly bornAtMs: number;
      readonly stage: LifeStage;
      readonly brain: BrainProfile;
      readonly at: number;
      /** Opening population is an immigration fact; the event ID is stable per seed. */
      readonly populationEventId?: string;
      /** The age measured at `at` when `bornAtMs` cannot represent it (founded elders). */
      readonly measuredAgeDays?: number;
    }
  | { readonly type: 'pregnancy-started'; readonly pregnancy: PregnancyRecord }
  | { readonly type: 'born'; readonly registration: BirthRegistration }
  | {
      readonly type: 'life-stage-changed';
      readonly residentId: string;
      readonly stage: LifeStage;
      readonly at: number;
    }
  | {
      readonly type: 'brain-threshold';
      readonly residentId: string;
      readonly at: number;
      readonly profile: 'light';
    }
  | { readonly type: 'retired'; readonly record: RetirementRecord }
  | { readonly type: 'guardianship'; readonly fact: GuardianshipFact }
  | { readonly type: 'ward-care'; readonly experience: WardCareExperience }
  | { readonly type: 'population'; readonly entry: PopulationEntry };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

export function initialLifeCourseState(
  terms: LifeCourseTerms,
  aging: AgingPolicy = LIFE_TABLE_AGING_POLICY,
): LifeCourseState {
  assertAgingPolicy(aging);
  return {
    version: LIFE_COURSE_STATE_VERSION,
    terms: structuredClone(terms),
    aging: { ...aging },
    residents: {},
    pregnancies: {},
    births: {},
    guardianships: emptyGuardianshipRegister(),
    retirements: {},
    population: emptyPopulationLedger(),
    careExperiences: {},
  };
}

function requireResident(state: LifeCourseState, residentId: string): ResidentAgeState {
  const resident = state.residents[residentId];
  if (resident === undefined) throw Error(`life-course-unknown-resident:${residentId}`);
  return resident;
}

function ageOf(state: LifeCourseState, resident: ResidentAgeState, nowMs: number): number {
  if (resident.measuredAgeDays !== undefined)
    return (
      resident.measuredAgeDays + Math.max(0, nowMs - resident.stageSince) / state.aging.dayLengthMs
    );
  return ageDaysAt({
    bornAtMs: resident.bornAtMs,
    nowMs,
    dayLengthMs: state.aging.dayLengthMs,
  });
}

/** Age in days from the stored birth fact; the only age source for this context. */
export function residentAgeDays(state: LifeCourseState, residentId: string, nowMs: number): number {
  return ageOf(state, requireResident(state, residentId), nowMs);
}

export function residentStage(state: LifeCourseState, residentId: string): LifeStage {
  return requireResident(state, residentId).stage;
}

export function residentBrainProfile(state: LifeCourseState, residentId: string): BrainProfile {
  return requireResident(state, residentId).brain;
}

export function residentLaborCapacity(
  state: LifeCourseState,
  residentId: string,
  nowMs: number,
): number {
  const base = laborCapacityForStage(residentStage(state, residentId));
  const carrying = Object.values(state.pregnancies).find(
    (pregnancy) =>
      pregnancy.status === 'expecting' &&
      pregnancy.carryingPartnerId === residentId &&
      nowMs < pregnancy.dueAt,
  );
  return base * (carrying?.laborCapacityMultiplier ?? 1);
}

export function isRetired(state: LifeCourseState, residentId: string): boolean {
  return state.retirements[residentId] !== undefined;
}

/** Applies one life-course fact. Every branch validates, so a forged or duplicate fact throws. */
export function applyLifeCourseFact(state: LifeCourseState, fact: LifeCourseFact): LifeCourseState {
  if (fact.type === 'seeded') {
    if (!isName(fact.residentId)) throw Error('invalid-life-course-seed:resident');
    if (state.residents[fact.residentId] !== undefined)
      throw Error(`life-course-resident-duplicate:${fact.residentId}`);
    if (!Number.isSafeInteger(fact.bornAtMs) || fact.bornAtMs < 0)
      throw Error('invalid-life-course-seed:birth');
    if (!Number.isSafeInteger(fact.at) || fact.at < 0) throw Error('invalid-life-course-seed:at');
    if (!['none', 'light', 'full'].includes(fact.brain))
      throw Error('invalid-life-course-seed:brain');
    if (
      fact.measuredAgeDays !== undefined &&
      (!Number.isFinite(fact.measuredAgeDays) || fact.measuredAgeDays < 0)
    )
      throw Error('invalid-life-course-seed:age');
    const ageDays =
      fact.measuredAgeDays ??
      ageDaysAt({
        bornAtMs: fact.bornAtMs,
        nowMs: fact.at,
        dayLengthMs: state.aging.dayLengthMs,
      });
    if (stageForAge(state.terms, ageDays) !== fact.stage)
      throw Error(`life-course-seed-stage-mismatch:${fact.residentId}`);
    if (brainProfileForAge(state.terms, ageDays) !== fact.brain)
      throw Error(`life-course-seed-brain-mismatch:${fact.residentId}`);
    const population =
      fact.populationEventId === undefined
        ? state.population
        : applyPopulationEntry(state.population, {
            kind: 'immigration',
            residentId: fact.residentId,
            at: fact.at,
            eventId: fact.populationEventId,
          });
    return {
      ...state,
      residents: {
        ...state.residents,
        [fact.residentId]: {
          bornAtMs: fact.bornAtMs,
          stage: fact.stage,
          brain: fact.brain,
          stageSince: fact.at,
          brainSince: fact.at,
          ...(fact.measuredAgeDays === undefined ? {} : { measuredAgeDays: fact.measuredAgeDays }),
        },
      },
      population,
    };
  }

  if (fact.type === 'pregnancy-started') {
    const pregnancy = fact.pregnancy;
    if (state.pregnancies[pregnancy.pregnancyId] !== undefined)
      throw Error(`life-course-pregnancy-duplicate:${pregnancy.pregnancyId}`);
    if (pregnancy.status !== 'expecting') throw Error('life-course-pregnancy-status');
    if (pregnancy.partnerIds.length !== 2 || pregnancy.partnerIds[0] === pregnancy.partnerIds[1])
      throw Error('life-course-pregnancy-partners');
    if (!pregnancy.partnerIds.includes(pregnancy.carryingPartnerId))
      throw Error('life-course-pregnancy-carrying-partner');
    if (pregnancy.dueAt <= pregnancy.startedAt) throw Error('life-course-pregnancy-window');
    return {
      ...state,
      pregnancies: { ...state.pregnancies, [pregnancy.pregnancyId]: structuredClone(pregnancy) },
    };
  }

  if (fact.type === 'born') {
    const registration = fact.registration;
    const pregnancy = state.pregnancies[registration.pregnancyId];
    if (pregnancy === undefined)
      throw Error(`life-course-birth-without-pregnancy:${registration.pregnancyId}`);
    if (pregnancy.status !== 'expecting') throw Error('life-course-birth-pregnancy-completed');
    if (state.residents[registration.residentId] !== undefined)
      throw Error(`life-course-resident-duplicate:${registration.residentId}`);
    if (state.births[registration.birthId] !== undefined)
      throw Error(`life-course-birth-duplicate:${registration.birthId}`);
    if (
      registration.partnerIds[0] !== pregnancy.partnerIds[0] ||
      registration.partnerIds[1] !== pregnancy.partnerIds[1]
    )
      throw Error('life-course-birth-partner-mismatch');
    if (registration.bornAt !== pregnancy.dueAt) throw Error('life-course-birth-not-due');
    return {
      ...state,
      residents: {
        ...state.residents,
        [registration.residentId]: {
          bornAtMs: registration.bornAt,
          stage: registration.stage,
          brain: registration.brain,
          stageSince: registration.bornAt,
          brainSince: registration.bornAt,
        },
      },
      pregnancies: {
        ...state.pregnancies,
        [registration.pregnancyId]: { ...pregnancy, status: 'completed' },
      },
      births: { ...state.births, [registration.birthId]: structuredClone(registration) },
      population: applyPopulationEntry(state.population, {
        kind: 'birth',
        residentId: registration.residentId,
        at: registration.bornAt,
        eventId: `birth:${registration.birthId}`,
      }),
    };
  }

  if (fact.type === 'life-stage-changed') {
    const resident = requireResident(state, fact.residentId);
    if (resident.stage === fact.stage)
      throw Error(`life-course-stage-unchanged:${fact.residentId}`);
    if (!Number.isSafeInteger(fact.at) || fact.at < 0) throw Error('life-course-stage-time');
    const ageDays = ageOf(state, resident, fact.at);
    if (stageForAge(state.terms, ageDays) !== fact.stage)
      throw Error(`life-course-stage-not-due:${fact.residentId}`);
    const brain = brainProfileForAge(state.terms, ageDays);
    return {
      ...state,
      residents: {
        ...state.residents,
        [fact.residentId]: {
          ...resident,
          stage: fact.stage,
          stageSince: fact.at,
          brain,
          brainSince: brain === resident.brain ? resident.brainSince : fact.at,
        },
      },
    };
  }

  if (fact.type === 'brain-threshold') {
    const resident = requireResident(state, fact.residentId);
    if (fact.profile !== 'light') throw Error('life-course-brain-profile');
    if (resident.brain !== 'none')
      throw Error(`life-course-brain-already-active:${fact.residentId}`);
    const ageDays = ageOf(state, resident, fact.at);
    if (brainProfileForAge(state.terms, ageDays) !== 'light')
      throw Error(`life-course-brain-not-due:${fact.residentId}`);
    return {
      ...state,
      residents: {
        ...state.residents,
        [fact.residentId]: { ...resident, brain: 'light', brainSince: fact.at },
      },
    };
  }

  if (fact.type === 'retired') {
    const record = fact.record;
    const resident = requireResident(state, record.residentId);
    if (state.retirements[record.residentId] !== undefined)
      throw Error(`life-course-retirement-duplicate:${record.residentId}`);
    if (record.pensionScheduleId !== state.terms.retirement.pensionScheduleId)
      throw Error(`life-course-retirement-schedule:${record.residentId}`);
    if (resident.stage !== 'elder')
      throw Error(`life-course-retirement-stage:${record.residentId}`);
    if (record.retiredAt < resident.bornAtMs)
      throw Error(`life-course-retirement-before-birth:${record.residentId}`);
    return {
      ...state,
      retirements: { ...state.retirements, [record.residentId]: structuredClone(record) },
    };
  }

  if (fact.type === 'guardianship') {
    return { ...state, guardianships: applyGuardianshipFact(state.guardianships, fact.fact) };
  }

  if (fact.type === 'ward-care') {
    const experience = fact.experience;
    requireResident(state, experience.wardId);
    requireResident(state, experience.guardianId);
    if (!['eat', 'wear', 'care', 'schooling'].includes(experience.kind))
      throw Error('life-course-ward-care-kind');
    if (!Number.isFinite(experience.amount) || experience.amount < 0)
      throw Error('life-course-ward-care-amount');
    if (!Number.isSafeInteger(experience.at) || experience.at < 0)
      throw Error('life-course-ward-care-time');
    if (state.careExperiences[experience.id] !== undefined)
      throw Error(`life-course-ward-care-duplicate:${experience.id}`);
    return {
      ...state,
      careExperiences: {
        ...state.careExperiences,
        [experience.id]: structuredClone(experience),
      },
    };
  }

  return { ...state, population: applyPopulationEntry(state.population, fact.entry) };
}
