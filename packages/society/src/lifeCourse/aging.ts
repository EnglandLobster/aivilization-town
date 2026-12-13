/**
 * Ages, life stages, bodies and death risk under `life-course-v2` (RFC §4 D8).
 *
 * These are pure laws. They read the definition's stage windows and an explicit aging policy, and
 * they take the random draw as an argument: the world layer derives the seeded roll from
 * `sim-core`, so a replay of the same seed reaches the same death. No wall clock, no randomness, no
 * I/O. The old planner's migration formula in `society/lifecycle.ts` is deliberately not imported
 * or mirrored here: an open resident leaves only through a committed death or out-migration fact.
 */
import type { LifeCourseTerms, LifeStage } from './contract';

export const LIFE_COURSE_AGING_VERSION = 'life-course-aging-v1' as const;
export type LifeCourseAgingVersion = typeof LIFE_COURSE_AGING_VERSION;

/**
 * The aging policy a town runs. `dayLengthMs` is the simulation day, `baselineHazardPerDay` is the
 * adult hazard at the adult threshold, and the hazard doubles every `hazardDoublingDays` after it
 * (a Gompertz shape). Infancy has its own bounded hazard, and nothing exceeds `maxHazardPerDay`.
 */
export type AgingPolicy = {
  readonly version: LifeCourseAgingVersion;
  readonly dayLengthMs: number;
  readonly baselineHazardPerDay: number;
  readonly hazardDoublingDays: number;
  readonly infantHazardPerDay: number;
  readonly maxHazardPerDay: number;
  /** Age-related health decline per day after the adult threshold (a rate, not a diagnosis). */
  readonly healthDeclineBasePerDay: number;
  readonly healthDeclineDoublingDays: number;
  readonly maxHealthDeclinePerDay: number;
};

/** The default county-v2 aging policy. Values are definition data, this shape is the mechanism. */
export const DEFAULT_AGING_POLICY: AgingPolicy = {
  version: LIFE_COURSE_AGING_VERSION,
  dayLengthMs: 86_400_000,
  baselineHazardPerDay: 1 / 36_500,
  hazardDoublingDays: 2_920,
  infantHazardPerDay: 1 / 18_250,
  maxHazardPerDay: 0.05,
  healthDeclineBasePerDay: 0.002,
  healthDeclineDoublingDays: 7_300,
  maxHealthDeclinePerDay: 0.05,
};

const isFinitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-aging-policy:<detail>`. */
export function assertAgingPolicy(policy: AgingPolicy): void {
  if (policy === null || typeof policy !== 'object') throw Error('invalid-aging-policy:shape');
  if (policy.version !== LIFE_COURSE_AGING_VERSION)
    throw Error(`invalid-aging-policy:version:${String(policy.version)}`);
  if (!isFinitePositive(policy.dayLengthMs)) throw Error('invalid-aging-policy:day');
  if (!isFinitePositive(policy.baselineHazardPerDay)) throw Error('invalid-aging-policy:baseline');
  if (!isFinitePositive(policy.hazardDoublingDays)) throw Error('invalid-aging-policy:doubling');
  if (!isFinitePositive(policy.infantHazardPerDay)) throw Error('invalid-aging-policy:infant');
  if (!isFinitePositive(policy.maxHazardPerDay)) throw Error('invalid-aging-policy:max');
  if (policy.infantHazardPerDay > policy.maxHazardPerDay)
    throw Error('invalid-aging-policy:infant-above-max');
  if (policy.baselineHazardPerDay > policy.maxHazardPerDay)
    throw Error('invalid-aging-policy:baseline-above-max');
  if (!isFinitePositive(policy.healthDeclineBasePerDay))
    throw Error('invalid-aging-policy:health-base');
  if (!isFinitePositive(policy.healthDeclineDoublingDays))
    throw Error('invalid-aging-policy:health-doubling');
  if (!isFinitePositive(policy.maxHealthDeclinePerDay))
    throw Error('invalid-aging-policy:health-max');
}

/** Age in simulation days at `nowMs`, counted from the birth fact. */
export function ageDaysAt(input: {
  readonly bornAtMs: number;
  readonly nowMs: number;
  readonly dayLengthMs: number;
}): number {
  if (
    !Number.isFinite(input.bornAtMs) ||
    !Number.isFinite(input.nowMs) ||
    !isFinitePositive(input.dayLengthMs)
  )
    throw Error('invalid-age-window');
  if (input.nowMs < input.bornAtMs) throw Error('age-before-birth');
  return (input.nowMs - input.bornAtMs) / input.dayLengthMs;
}

/**
 * The stage whose half-open window contains `ageDays`: `[minAgeDays, maxAgeDays)`. Windows are
 * validated at definition time, so exactly one stage matches; a bad table is a definition error.
 */
export function stageForAge(terms: LifeCourseTerms, ageDays: number): LifeStage {
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  const rule = terms.stages.find(
    (candidate) =>
      ageDays >= candidate.minAgeDays &&
      (candidate.maxAgeDays === undefined || ageDays < candidate.maxAgeDays),
  );
  if (rule === undefined) throw Error(`age-outside-life-stages:${ageDays}`);
  return rule.stage;
}

/** The stage's labor-capacity multiplier; it changes the price of work, never the choice. */
export const LABOR_CAPACITY_BY_STAGE: Readonly<Record<LifeStage, number>> = {
  infant: 0,
  child: 0,
  adolescent: 0.6,
  adult: 1,
  elder: 0.5,
};

export function laborCapacityForStage(stage: LifeStage): number {
  return LABOR_CAPACITY_BY_STAGE[stage];
}

/**
 * What a resident may do in their own name at a stage of life (as in life: 民法典 §17–22, a minor
 * acts only in what suits their age, and an adult acts fully; 劳动法 §15, no work below working
 * age). A body without a simulated mind (`brain: 'none'`) does nothing itself: its household cares
 * for it. A minor with a mind does everyday things (going about, eating, sleeping, school, talking,
 * small purchases, gifts, writing); from a stage whose labor capacity is above zero they may also
 * work for a firm. Contracts, public posts, offices, trade with the outside, firms, selling, credit
 * and lawsuits are an adult's. The stages and brain thresholds are the definition's.
 */
export type CivilCapacity = 'none' | 'everyday' | 'everyday-and-work' | 'full';

export function civilCapacityFor(stage: LifeStage, brain: BrainProfileLaw): CivilCapacity {
  if (brain === 'none') return 'none';
  if (stage === 'adult' || stage === 'elder') return 'full';
  return laborCapacityForStage(stage) > 0 ? 'everyday-and-work' : 'everyday';
}

/** The deterministic brain profile the age law grants; the definition sets both thresholds. */
export type BrainProfileLaw = 'none' | 'light' | 'full';

export function brainProfileForAge(terms: LifeCourseTerms, ageDays: number): BrainProfileLaw {
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  if (ageDays < terms.brainThreshold.ageDays) return 'none';
  const adult = terms.stages.find((stage) => stage.stage === 'adult');
  if (adult === undefined) throw Error('invalid-life-course:missing-adult-stage');
  return ageDays < adult.minAgeDays ? 'light' : 'full';
}

/** Retirement is an age law over the definition's retirement age; it is not a choice. */
export function retirementDue(terms: LifeCourseTerms, ageDays: number): boolean {
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  return ageDays >= terms.retirement.retirementAgeDays;
}

/** The annual adult hazard at an age, bounded by the policy. Exposed for tests and observation. */
export function mortalityHazardPerDay(ageDays: number, policy: AgingPolicy): number {
  assertAgingPolicy(policy);
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  const adultThreshold = 3_650;
  const adult =
    policy.baselineHazardPerDay *
    2 ** (Math.max(0, ageDays - adultThreshold) / policy.hazardDoublingDays);
  const infant = ageDays < 730 ? policy.infantHazardPerDay * (1 - ageDays / 730) : 0;
  return Math.min(policy.maxHazardPerDay, adult + infant);
}

/**
 * The age-related health decline per day: zero before the adult threshold, then doubling with age
 * and bounded. It is a published physical rate; the body's current health and care remain facts of
 * the existing physiology.
 */
export function healthDeclinePerDay(ageDays: number, policy: AgingPolicy): number {
  assertAgingPolicy(policy);
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  const adultThreshold = 6_570;
  if (ageDays < adultThreshold) return 0;
  return Math.min(
    policy.maxHealthDeclinePerDay,
    policy.healthDeclineBasePerDay *
      2 ** ((ageDays - adultThreshold) / policy.healthDeclineDoublingDays),
  );
}

/**
 * One deterministic draw against one day's hazard. `roll` is supplied by the caller (the world
 * layer derives it from `sim-core` with stable seed material), so this function is pure and a
 * replayed day makes the same decision.
 */
export function mortalityDrawKills(roll: number, hazardPerDay: number): boolean {
  if (!Number.isFinite(roll) || roll < 0 || roll >= 1) throw Error('invalid-mortality-roll');
  if (!Number.isFinite(hazardPerDay) || hazardPerDay < 0) throw Error('invalid-mortality-hazard');
  return roll < hazardPerDay;
}
