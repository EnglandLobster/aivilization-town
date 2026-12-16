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
export const LIFE_COURSE_AGING_V2_VERSION = 'life-course-aging-v2' as const;
export type LifeCourseAgingVersion =
  | typeof LIFE_COURSE_AGING_VERSION
  | typeof LIFE_COURSE_AGING_V2_VERSION;

type AgingPolicyCommon = {
  readonly dayLengthMs: number;
  readonly maxHazardPerDay: number;
  /** Age-related health decline per day after the adult threshold (a rate, not a diagnosis). */
  readonly healthDeclineBasePerDay: number;
  readonly healthDeclineDoublingDays: number;
  readonly maxHealthDeclinePerDay: number;
};

/**
 * `life-course-aging-v1`: the original Gompertz approximation. `baselineHazardPerDay` is the adult
 * hazard at age 10 and the hazard doubles every `hazardDoublingDays`; infancy has its own bounded
 * hazard. Kept unchanged so old towns and archives replay byte for byte.
 */
export type AgingPolicyV1 = AgingPolicyCommon & {
  readonly version: typeof LIFE_COURSE_AGING_VERSION;
  readonly baselineHazardPerDay: number;
  readonly hazardDoublingDays: number;
  readonly infantHazardPerDay: number;
};

/**
 * `life-course-aging-v2`: annual mortality probabilities from China's current life table, by
 * completed year of age (unisex; index x is qx, the chance of dying before age x + 1), converted
 * to a daily probability by `1 - (1 - qx)^(1/365)`. It replaces v1's Gompertz fit, whose hazard
 * at 84 was 1.75% a day (about 99.8% a year) instead of the life table's roughly one in ten.
 */
export type AgingPolicyV2 = AgingPolicyCommon & {
  readonly version: typeof LIFE_COURSE_AGING_V2_VERSION;
  /** Annual probability of dying, indexed by completed age (0..max); clamped to the last entry. */
  readonly annualMortalityByAge: readonly number[];
};

export type AgingPolicy = AgingPolicyV1 | AgingPolicyV2;

/** The original county-v2 aging policy (v1, Gompertz approximation). */
export const DEFAULT_AGING_POLICY: AgingPolicyV1 = {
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

/**
 * China life-table annual mortality probabilities by age (unisex, completed years): a smooth
 * single-year table (about 5 per 1,000 at birth, 78.1 years life expectancy at birth, 21.7 at 60,
 * about 10% at 84 and 11% at 85), following the recent Chinese national life table. A town that
 * enables `life-course-aging-v2` runs this policy; older towns keep the v1 policy in their
 * state and replay unchanged.
 */
const CHINA_LIFE_TABLE_MORTALITY_BY_AGE: readonly number[] = [
  0.005, 0.0004, 0.000344, 0.000297, 0.000255, 0.00022, 0.000211, 0.000203, 0.000195, 0.000187,
  0.00018, 0.000199, 0.000221, 0.000245, 0.000271, 0.0003, 0.00033, 0.000362, 0.000398, 0.000437,
  0.00048, 0.000491, 0.000503, 0.000515, 0.000527, 0.00054, 0.000569, 0.000599, 0.000631, 0.000665,
  0.0007, 0.000752, 0.000807, 0.000867, 0.000931, 0.001, 0.001077, 0.00116, 0.00125, 0.001346,
  0.00145, 0.001569, 0.001697, 0.001837, 0.001987, 0.00215, 0.002363, 0.002598, 0.002855, 0.003139,
  0.00345, 0.003787, 0.004158, 0.004564, 0.00501, 0.0055, 0.006069, 0.006698, 0.007391, 0.008156,
  0.009, 0.009941, 0.010981, 0.01213, 0.013399, 0.0148, 0.016329, 0.018017, 0.019879, 0.021933,
  0.0242, 0.026759, 0.029588, 0.032716, 0.036175, 0.04, 0.044347, 0.049166, 0.054509, 0.060433,
  0.067, 0.074251, 0.082287, 0.091193, 0.101062, 0.112, 0.123148, 0.135407, 0.148885, 0.163705,
  0.18, 0.195923, 0.213254, 0.232118, 0.252651, 0.275, 0.294903, 0.316246, 0.339134, 0.363679, 0.39,
];

/** The life-table aging policy for new towns that enable `life-course-aging-v2`. */
export const LIFE_TABLE_AGING_POLICY: AgingPolicyV2 = {
  version: LIFE_COURSE_AGING_V2_VERSION,
  dayLengthMs: 86_400_000,
  maxHazardPerDay: 0.05,
  annualMortalityByAge: CHINA_LIFE_TABLE_MORTALITY_BY_AGE,
  healthDeclineBasePerDay: 0.002,
  healthDeclineDoublingDays: 7_300,
  maxHealthDeclinePerDay: 0.05,
};

const isFinitePositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-aging-policy:<detail>`. */
export function assertAgingPolicy(policy: AgingPolicy): void {
  if (policy === null || typeof policy !== 'object') throw Error('invalid-aging-policy:shape');
  const version = (policy as { readonly version?: unknown }).version;
  if (version !== LIFE_COURSE_AGING_VERSION && version !== LIFE_COURSE_AGING_V2_VERSION)
    throw Error(`invalid-aging-policy:version:${String(version)}`);
  if (!isFinitePositive(policy.dayLengthMs)) throw Error('invalid-aging-policy:day');
  if (!isFinitePositive(policy.maxHazardPerDay)) throw Error('invalid-aging-policy:max');
  if (policy.version === LIFE_COURSE_AGING_VERSION) {
    if (!isFinitePositive(policy.baselineHazardPerDay))
      throw Error('invalid-aging-policy:baseline');
    if (!isFinitePositive(policy.hazardDoublingDays)) throw Error('invalid-aging-policy:doubling');
    if (!isFinitePositive(policy.infantHazardPerDay)) throw Error('invalid-aging-policy:infant');
    if (policy.infantHazardPerDay > policy.maxHazardPerDay)
      throw Error('invalid-aging-policy:infant-above-max');
    if (policy.baselineHazardPerDay > policy.maxHazardPerDay)
      throw Error('invalid-aging-policy:baseline-above-max');
  } else {
    const table = policy.annualMortalityByAge;
    if (
      !Array.isArray(table) ||
      table.length === 0 ||
      table.some(
        (value) => typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1,
      )
    )
      throw Error('invalid-aging-policy:mortality-table');
  }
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

/** The daily mortality hazard at an age, bounded by the policy. Exposed for tests and observation. */
export function mortalityHazardPerDay(ageDays: number, policy: AgingPolicy): number {
  assertAgingPolicy(policy);
  if (!Number.isFinite(ageDays) || ageDays < 0) throw Error('invalid-age-days');
  if (policy.version === LIFE_COURSE_AGING_V2_VERSION) {
    const table = policy.annualMortalityByAge;
    const ageYears = Math.floor(ageDays / 365);
    const annual = table[Math.min(ageYears, table.length - 1)]!;
    const daily = 1 - (1 - annual) ** (1 / 365);
    return Math.min(policy.maxHazardPerDay, daily);
  }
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
