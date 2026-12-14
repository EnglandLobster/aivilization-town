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

export const RESIDENT_MOOD_V3_POLICY_VERSION = 'resident-mood-v3';

/**
 * `resident-mood-v3` (owner 2026-12-12, SOCIETY_ARCHITECTURE §8): the body's v1 factors unchanged,
 * plus the person's social situation, every factor read from committed facts and the same rule for
 * everyone. The situation reaches the body, not only a work multiplier: the stress it adds raises
 * the illness risk through the v1 curve, and a crossing of the mood or stress threshold wakes the
 * resident like any v1 crossing.
 *
 * - debt: what is owed within the horizon or already overdue, against the cash at hand (scarcity
 *   taxes attention); an overdue obligation weighs on its own.
 * - household: an obligation of the household's (school fee, medicine, rent) the cash cannot meet.
 * - isolation: company (social-need-v1) far below or well above the middle.
 * - relative income: own earnings over the window, scaled to a month, against one's own reference
 *   income (the month before the town opened, or since). A loss weighs twice a gain of the same
 *   size. The reference is one's own history; nobody is compared with anybody else.
 * - setback: a public adverse fact about the resident in the last day (a breach of an obligation).
 *
 * Values stay private; nothing composes them into one score.
 */
export const RESIDENT_MOOD_V3_TERMS = {
  ...RESIDENT_MOOD_V1_TERMS,
  version: RESIDENT_MOOD_V3_POLICY_VERSION,
  social: {
    /** Obligations due within this horizon count as pressing. */
    dueHorizonMs: 3 * 86_400_000,
    debt: { moodAtFull: -6, stressAtFull: 10, overdueMood: -4, overdueStress: 6 },
    household: { mood: -4, stress: 6 },
    isolation: {
      lowBelow: 20,
      lowMood: -5,
      lowStress: 3,
      highFrom: 60,
      highMood: 3,
      highStress: -2,
    },
    /** Per unit of relative income change (capped at 1); a loss is weighted `lossWeight` times. */
    income: { moodPerUnit: 6, stressPerUnitLoss: 6, stressPerUnitGain: -2, lossWeight: 2 },
    /** The earnings window relative income is measured over. */
    incomeWindowMs: 7 * 86_400_000,
    setback: { mood: -3, stress: 6, windowMs: 86_400_000 },
    /**
     * living-needs-v2: per everyday-life category with nothing in use (clothes worn out, no haircut
     * in weeks, no furniture at home). Read only when the town defines the categories.
     */
    needs: { moodPerUnmet: -2, stressPerUnmet: 1.5 },
    /** Receiving public relief eases acute survival stress slightly while weighing on mood. */
    relief: { mood: -2, stress: -2 },
  },
} as const;

export type ResidentMoodTerms = typeof RESIDENT_MOOD_V1_TERMS | typeof RESIDENT_MOOD_V3_TERMS;

/** The rate table for a policy version (v1, or v2 = v1 plus the social factors). */
export function residentMoodTerms(policy: Pick<ResidentMoodPolicy, 'version'>): ResidentMoodTerms {
  if (policy.version === RESIDENT_MOOD_POLICY_VERSION) return RESIDENT_MOOD_V1_TERMS;
  if (policy.version === RESIDENT_MOOD_V3_POLICY_VERSION) return RESIDENT_MOOD_V3_TERMS;
  throw new Error(`unsupported resident mood policy ${policy.version}`);
}

/**
 * The social situation mood v2 reads, adapted by the application from committed facts at the
 * start of a settlement (constant over it). Absent for a resident: no social contribution.
 */
export type ResidentMoodSocialInputs = {
  /** Owed within the horizon or overdue, over cash at hand (≥ 0; capped at 1 by the rule). */
  readonly debtDueRatio: number;
  readonly overdue: boolean;
  readonly householdShortfall: boolean;
  /** Company 0..100 (social-need-v1); absent when the town does not track company. */
  readonly company?: number;
  /** (earned over the window, scaled to a month − reference) / reference; absent without one. */
  readonly incomeVsReference?: number;
  readonly recentSetback: boolean;
  /** living-needs-v2: the everyday-life categories with nothing in use; absent without them. */
  readonly unmetNeeds?: number;
  /** Whether the resident received public relief/subsidy within the recent window. */
  readonly recentRelief?: boolean;
};

function socialContributions(
  social: ResidentMoodSocialInputs,
  terms: typeof RESIDENT_MOOD_V3_TERMS,
): { readonly mood: Record<string, number>; readonly stress: Record<string, number> } {
  const rules = terms.social;
  const debt = Math.min(1, Math.max(0, social.debtDueRatio));
  const isolation =
    social.company === undefined
      ? { mood: 0, stress: 0 }
      : social.company < rules.isolation.lowBelow
        ? { mood: rules.isolation.lowMood, stress: rules.isolation.lowStress }
        : social.company >= rules.isolation.highFrom
          ? { mood: rules.isolation.highMood, stress: rules.isolation.highStress }
          : { mood: 0, stress: 0 };
  const change = Math.max(-1, Math.min(1, social.incomeVsReference ?? 0));
  const income =
    change < 0
      ? {
          mood: rules.income.moodPerUnit * rules.income.lossWeight * change,
          stress: rules.income.stressPerUnitLoss * -change,
        }
      : {
          mood: rules.income.moodPerUnit * change,
          stress: rules.income.stressPerUnitGain * change,
        };
  return {
    mood: {
      debt: rules.debt.moodAtFull * debt + (social.overdue ? rules.debt.overdueMood : 0),
      household: social.householdShortfall ? rules.household.mood : 0,
      isolation: isolation.mood,
      relativeIncome: income.mood,
      setback: social.recentSetback ? rules.setback.mood : 0,
      ...(social.unmetNeeds === undefined
        ? {}
        : { needs: rules.needs.moodPerUnmet * social.unmetNeeds }),
      ...(social.recentRelief === true ? { relief: rules.relief.mood } : {}),
    },
    stress: {
      debt: rules.debt.stressAtFull * debt + (social.overdue ? rules.debt.overdueStress : 0),
      household: social.householdShortfall ? rules.household.stress : 0,
      isolation: isolation.stress,
      relativeIncome: income.stress,
      setback: social.recentSetback ? rules.setback.stress : 0,
      ...(social.unmetNeeds === undefined
        ? {}
        : { needs: rules.needs.stressPerUnmet * social.unmetNeeds }),
      ...(social.recentRelief === true ? { relief: rules.relief.stress } : {}),
    },
  };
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
  /** resident-mood-v3 only: the social situation (ignored by v1). */
  readonly social?: ResidentMoodSocialInputs;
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
  if (terms.version === RESIDENT_MOOD_V3_POLICY_VERSION && inputs.social !== undefined) {
    const social = socialContributions(inputs.social, terms);
    Object.assign(moodContributions, social.mood);
    Object.assign(stressContributions, social.stress);
  }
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
  if (
    policy.version !== RESIDENT_MOOD_POLICY_VERSION &&
    policy.version !== RESIDENT_MOOD_V3_POLICY_VERSION
  ) {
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
