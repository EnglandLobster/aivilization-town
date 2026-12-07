/**
 * resident-mood-v1: two private dimensions of the resident's own state (mood and stress; energy
 * stays the body's axis), the efficiency multiplier they produce, and the deterministic illness
 * risk that overwork and stress raise. This module is deliberately NOT a single happiness scalar:
 * mood and stress are separate values with their own targets and factors, so nothing downstream can
 * rank people by "happiness".
 *
 * The updater follows the same "previous + factor snapshot + policy -> next" shape as
 * `wellbeing.ts`, but returns both dimensions and never a composite. The policy version pins the
 * settlement rates (how fast each dimension moves, how much each factor contributes, the risk
 * curve); a manifest records the policy's user-facing terms (efficiency window, illness multiplier,
 * overwork definition). A new version is a new object in this module, never an in-place edit.
 *
 * Evidence level: `脚本`.
 */

export const MOOD_DIMENSIONS = ['mood', 'stress'] as const;
export type MoodDimension = (typeof MOOD_DIMENSIONS)[number];

export const RESIDENT_MOOD_POLICY_VERSION = 'resident-mood-v1';

/**
 * The recorded, manifest-facing terms of `resident-mood-v1`. Structurally identical to
 * `OpenAgentMoodPolicy` in `@aivilization/agent-runtime` (this package must not depend on it): the
 * worker passes the manifest policy straight through.
 */
export type ResidentMoodPolicy = {
  readonly version: string;
  readonly dimensions: readonly MoodDimension[];
  readonly minEfficiency: number;
  readonly maxEfficiency: number;
  readonly illnessEfficiency: number;
  readonly overworkLaborMs: number;
  readonly overworkWindowMs: number;
};

/** The two private axes. Values are on [0, 100]; neither is a ranking score. */
export type ResidentMoodState = {
  readonly mood: number;
  readonly stress: number;
};

export type MoodState = ResidentMoodState;

/**
 * The settlement rates pinned by `resident-mood-v1`. They are not per-town knobs (the town records
 * the policy it was founded with); changing any of them is a new policy version.
 */
export const RESIDENT_MOOD_V1_TERMS = {
  version: RESIDENT_MOOD_POLICY_VERSION,
  /** A resident who has never been settled starts here (neutral efficiency). */
  initial: { mood: 50, stress: 50 },
  /** Neutral point before factor contributions (a settled neutral agent is ~1.0 efficiency). */
  baseline: { mood: 50, stress: 50 },
  /** Largest move toward the target per simulated hour. */
  convergencePerHour: { mood: 6, stress: 10 },
  /** Diet tiers 0..3: eating better lifts mood and eases stress. */
  diet: {
    mood: [0, 1.5, 3.5, 5.5],
    stress: [0, -1, -2.5, -4],
  },
  /** Housing tiers start at 1; index 0 is unused. */
  housing: {
    mood: [0, 0.5, 1.5, 3, 4.5],
    stress: [0, -0.5, -1, -2, -3],
    housedMood: 2,
    unhousedMood: -6,
    unhousedStress: 6,
  },
  /** Actual sleep in the interval: recovery of mood and relief of stress. */
  rest: { moodPerHour: 2, stressReliefPerHour: 3, hoursCap: 8 },
  /** Holding a durable consumption good (a book, a chip) counts as some leisure. */
  leisure: { mood: 3, stressRelief: 4 },
  /** Overwork: labour beyond the policy threshold depresses mood and raises stress. */
  overwork: { moodPerExcessHour: 1.5, stressPerExcessHour: 2, excessHoursCap: 10 },
  /** Being ill is unpleasant and worrying. */
  illness: { mood: -8, stress: 8 },
  /**
   * Per-hour illness risk. The base applies to everyone; stress and overwork add to it. The roll
   * itself lives in the world adapter (deterministic seeded RNG), this module only gives the rate.
   */
  risk: {
    basePercentPerHour: 0.4,
    stressPercentPerHourAtMax: 5,
    overworkPercentPerHour: 22,
    maxPercentPerHour: 90,
  },
  /** The illness itself: a continuous state with a fixed health decay and a natural recovery. */
  illnessEffect: {
    healthDecayPerHour: 0.6,
    recoveryHours: 36,
    severity: 0.5,
  },
  /** The owner's own `immediate` signal thresholds. */
  signal: { moodBelow: 25, stressAbove: 75 },
  /** The illness risk is evaluated on this cadence (intervals are cut at it). */
  checkCadenceMs: 3_600_000,
  /** A meal's diet tier keeps its mood contribution for this long. */
  mealFreshnessMs: 43_200_000,
} as const;

/** The rate table for a policy version. Only v1 exists; a future version adds a branch here. */
export function residentMoodTerms(
  policy: Pick<ResidentMoodPolicy, 'version'>,
): typeof RESIDENT_MOOD_V1_TERMS {
  if (policy.version !== RESIDENT_MOOD_POLICY_VERSION) {
    throw new Error(`unsupported resident mood policy ${policy.version}`);
  }
  return RESIDENT_MOOD_V1_TERMS;
}

/** The factor snapshot the world adapts from authoritative settlement facts. */
export type ResidentMoodInputs = {
  /** Diet tier 0..3 (higher is better), from the most recent meal; stale meals fall to 0. */
  readonly dietTier: number;
  readonly residentialTier: number;
  readonly housed: boolean;
  /** Actual seconds spent sleeping inside this settlement interval. */
  readonly restedSeconds: number;
  /** Whether the resident holds a durable consumption good right now. */
  readonly leisureActive: boolean;
  /** Labour inside the policy window (the overwork test compares it with overworkLaborMs). */
  readonly recentLaborMs: number;
  readonly ill: boolean;
  /** Simulation milliseconds this settlement step covers. */
  readonly elapsedMs: number;
};

export type ResidentMoodEvaluation = {
  /** Durable values after this settlement step. */
  readonly next: ResidentMoodState;
  /** Clamped instantaneous targets for this step's inputs. */
  readonly target: ResidentMoodState;
  /** Signed per-factor contributions, recorded for the owner's own observability only. */
  readonly factorContributions: {
    readonly mood: Readonly<Record<string, number>>;
    readonly stress: Readonly<Record<string, number>>;
  };
};

export function initialResidentMoodState(
  policy: Pick<ResidentMoodPolicy, 'version'>,
): ResidentMoodState {
  const terms = residentMoodTerms(policy);
  return { mood: terms.initial.mood, stress: terms.initial.stress };
}

export function evaluateResidentMood(input: {
  readonly previous: ResidentMoodState;
  readonly inputs: ResidentMoodInputs;
  readonly policy: ResidentMoodPolicy;
}): ResidentMoodEvaluation {
  assertValidResidentMoodPolicy(input.policy);
  const terms = residentMoodTerms(input.policy);
  const { previous, inputs } = input;
  assertFiniteWithin(previous.mood, 0, 100, 'previous.mood');
  assertFiniteWithin(previous.stress, 0, 100, 'previous.stress');
  if (!Number.isInteger(inputs.dietTier) || inputs.dietTier < 0 || inputs.dietTier > 3) {
    throw new Error('dietTier must be an integer in [0, 3]');
  }
  assertPositiveInteger(inputs.residentialTier, 'residentialTier');
  assertNonNegativeFinite(inputs.restedSeconds, 'restedSeconds');
  assertNonNegativeFinite(inputs.recentLaborMs, 'recentLaborMs');
  assertNonNegativeFinite(inputs.elapsedMs, 'elapsedMs');

  const restedHours = Math.min(terms.rest.hoursCap, inputs.restedSeconds / 3600);
  const overworkExcessMs = Math.max(0, inputs.recentLaborMs - input.policy.overworkLaborMs);
  const overworkHours = Math.min(terms.overwork.excessHoursCap, overworkExcessMs / 3_600_000);
  const housingIndex = Math.min(inputs.residentialTier, terms.housing.mood.length - 1);

  const moodContributions: Record<string, number> = {
    diet: terms.diet.mood[inputs.dietTier] ?? 0,
    housing: inputs.housed
      ? (terms.housing.mood[housingIndex] ?? 0) + terms.housing.housedMood
      : terms.housing.unhousedMood,
    rest: terms.rest.moodPerHour * restedHours,
    leisure: inputs.leisureActive ? terms.leisure.mood : 0,
    overwork: -terms.overwork.moodPerExcessHour * overworkHours,
    illness: inputs.ill ? terms.illness.mood : 0,
  };
  const stressContributions: Record<string, number> = {
    diet: terms.diet.stress[inputs.dietTier] ?? 0,
    housing: inputs.housed
      ? (terms.housing.stress[housingIndex] ?? 0)
      : terms.housing.unhousedStress,
    rest: -terms.rest.stressReliefPerHour * restedHours,
    leisure: inputs.leisureActive ? -terms.leisure.stressRelief : 0,
    overwork: terms.overwork.stressPerExcessHour * overworkHours,
    illness: inputs.ill ? terms.illness.stress : 0,
  };
  const target = {
    mood: clamp(terms.baseline.mood + sum(moodContributions), 0, 100),
    stress: clamp(terms.baseline.stress + sum(stressContributions), 0, 100),
  };
  const elapsedHours = inputs.elapsedMs / 3_600_000;
  return {
    next: {
      mood: converge(previous.mood, target.mood, terms.convergencePerHour.mood * elapsedHours),
      stress: converge(
        previous.stress,
        target.stress,
        terms.convergencePerHour.stress * elapsedHours,
      ),
    },
    target,
    factorContributions: {
      mood: normalizeZeroes(moodContributions),
      stress: normalizeZeroes(stressContributions),
    },
  };
}

export type MoodEfficiency = {
  /** Final multiplier: clamped to the policy window, then scaled by illness. */
  readonly multiplier: number;
  /** The mood/stress part before the clamp, for the owner's own self view only. */
  readonly raw: number;
};

/**
 * Mood lifts and stress drags the multiplier linearly around a neutral 1.0, clamped to the
 * policy's window. Illness scales the clamped value afterwards (the RFC's "illness ×0.6").
 */
export function residentMoodEfficiency(input: {
  readonly policy: ResidentMoodPolicy;
  readonly mood: ResidentMoodState;
  readonly ill: boolean;
}): MoodEfficiency {
  assertValidResidentMoodPolicy(input.policy);
  assertFiniteWithin(input.mood.mood, 0, 100, 'mood');
  assertFiniteWithin(input.mood.stress, 0, 100, 'stress');
  const { policy } = input;
  const raw = 1 + 0.35 * ((input.mood.mood - 50) / 50) - 0.25 * ((input.mood.stress - 50) / 50);
  const clamped = clamp(raw, policy.minEfficiency, policy.maxEfficiency);
  return {
    multiplier: input.ill ? clamped * policy.illnessEfficiency : clamped,
    raw,
  };
}

/** Diet tiers from a meal's satiety per unit: raw food 25 -> 1, processed 50 -> 2, richer -> 3. */
export function dietTierFromSatietyPerUnit(satietyPerUnit: number): number {
  assertNonNegativeFinite(satietyPerUnit, 'satietyPerUnit');
  if (satietyPerUnit <= 0) return 0;
  return clamp(Math.floor(satietyPerUnit / 25), 1, 3);
}

/** A meal's diet tier is fresh for `mealFreshnessMs`, then the contribution falls back to 0. */
export function effectiveDietTier(input: {
  readonly meal: { readonly at: number; readonly dietTier: number } | undefined;
  readonly at: number;
  readonly policy: Pick<ResidentMoodPolicy, 'version'>;
}): number {
  if (input.meal === undefined) return 0;
  if (!Number.isFinite(input.meal.at) || !Number.isFinite(input.at)) {
    throw new Error('meal times must be finite');
  }
  if (input.at < input.meal.at) return 0;
  return input.at - input.meal.at <= residentMoodTerms(input.policy).mealFreshnessMs
    ? clamp(Math.floor(input.meal.dietTier), 0, 3)
    : 0;
}

/**
 * Illness risk in percent for one settlement interval. Stress above neutral contributes linearly;
 * labour beyond the policy's overwork threshold contributes up to the full overwork rate at twice
 * the threshold. The caller turns this into a deterministic roll.
 */
export function illnessRiskPercentForInterval(input: {
  readonly policy: ResidentMoodPolicy;
  readonly stress: number;
  readonly recentLaborMs: number;
  readonly elapsedMs: number;
}): number {
  assertValidResidentMoodPolicy(input.policy);
  assertFiniteWithin(input.stress, 0, 100, 'stress');
  assertNonNegativeFinite(input.recentLaborMs, 'recentLaborMs');
  assertNonNegativeFinite(input.elapsedMs, 'elapsedMs');
  const terms = residentMoodTerms(input.policy);
  const stressExcess = clamp((input.stress - 50) / 50, 0, 1);
  const overworkRatio =
    input.policy.overworkLaborMs > 0
      ? clamp(
          (input.recentLaborMs - input.policy.overworkLaborMs) / input.policy.overworkLaborMs,
          0,
          1,
        )
      : 0;
  const perHour = Math.min(
    terms.risk.maxPercentPerHour,
    terms.risk.basePercentPerHour +
      stressExcess * terms.risk.stressPercentPerHourAtMax +
      overworkRatio * terms.risk.overworkPercentPerHour,
  );
  return Math.min(100, perHour * (input.elapsedMs / 3_600_000));
}

/** `roll` is a deterministic seeded fraction in [0, 1); the interval rate is a percent. */
export function evaluateIllnessOnset(input: {
  readonly probabilityPercent: number;
  readonly roll: number;
}): boolean {
  assertFiniteWithin(input.probabilityPercent, 0, 100, 'probabilityPercent');
  assertFiniteWithin(input.roll, 0, 1, 'roll');
  return input.roll * 100 < input.probabilityPercent;
}

/** Health lost while ill over one interval; the caller floors it at zero. */
export function illnessHealthDecay(input: {
  readonly healthDecayPerSecond: number;
  readonly elapsedMs: number;
}): number {
  assertNonNegativeFinite(input.healthDecayPerSecond, 'healthDecayPerSecond');
  assertNonNegativeFinite(input.elapsedMs, 'elapsedMs');
  return input.healthDecayPerSecond * (input.elapsedMs / 1000);
}

/** Natural recovery: an untreated illness ends at this instant. */
export function illnessRecoverAt(input: {
  readonly startedAt: number;
  readonly policy: Pick<ResidentMoodPolicy, 'version'>;
}): number {
  if (!Number.isSafeInteger(input.startedAt) || input.startedAt < 0) {
    throw new Error('illness startedAt must be a non-negative safe integer');
  }
  return input.startedAt + residentMoodTerms(input.policy).illnessEffect.recoveryHours * 3_600_000;
}

export type MoodSignalCrossing = {
  readonly dimension: MoodDimension;
  readonly previous: number;
  readonly next: number;
};

/**
 * Downward mood / upward stress threshold crossings in one settlement step. Only a crossing
 * counts (a long low mood does not keep signalling); the worker adds a per-day dedup key.
 */
export function moodSignalCrossings(
  previous: ResidentMoodState,
  next: ResidentMoodState,
  terms: Pick<typeof RESIDENT_MOOD_V1_TERMS, 'signal'> = RESIDENT_MOOD_V1_TERMS,
): readonly MoodSignalCrossing[] {
  const out: MoodSignalCrossing[] = [];
  if (previous.mood >= terms.signal.moodBelow && next.mood < terms.signal.moodBelow) {
    out.push({ dimension: 'mood', previous: previous.mood, next: next.mood });
  }
  if (previous.stress <= terms.signal.stressAbove && next.stress > terms.signal.stressAbove) {
    out.push({ dimension: 'stress', previous: previous.stress, next: next.stress });
  }
  return out;
}

/** Composition-root and replay validation; fail closed on anything malformed. */
export function assertValidResidentMoodPolicy(policy: ResidentMoodPolicy): void {
  if (policy.version !== RESIDENT_MOOD_POLICY_VERSION) {
    throw new Error(`unsupported resident mood policy ${policy.version}`);
  }
  if (
    policy.dimensions.length !== 2 ||
    policy.dimensions[0] !== 'mood' ||
    policy.dimensions[1] !== 'stress'
  ) {
    throw new Error('mood dimensions must be ["mood", "stress"]');
  }
  assertFiniteWithin(policy.minEfficiency, 0, 1, 'minEfficiency');
  assertFiniteWithin(policy.maxEfficiency, 1, 2, 'maxEfficiency');
  if (policy.minEfficiency > 1 || policy.maxEfficiency < 1) {
    throw new Error('efficiency window must contain 1');
  }
  assertFiniteWithin(policy.illnessEfficiency, 0, 1, 'illnessEfficiency');
  assertPositiveInteger(policy.overworkLaborMs, 'overworkLaborMs');
  assertPositiveInteger(policy.overworkWindowMs, 'overworkWindowMs');
}

function converge(previous: number, target: number, maxStep: number): number {
  const gap = target - previous;
  if (Math.abs(gap) <= maxStep) return target;
  return previous + Math.sign(gap) * maxStep;
}

function sum(contributions: Readonly<Record<string, number>>): number {
  return Object.values(contributions).reduce((total, value) => total + value, 0);
}

/** Normalize negative zero so recorded contributions survive a JSON round-trip byte-for-byte. */
function normalizeZeroes(contributions: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(contributions).map(([factor, value]) => [factor, value === 0 ? 0 : value]),
  );
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) throw new Error(`${name} must be finite`);
}

function assertFiniteWithin(value: number, min: number, max: number, name: string): void {
  assertFinite(value, name);
  if (value < min || value > max) throw new Error(`${name} must be within [${min}, ${max}]`);
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be non-negative`);
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
}
