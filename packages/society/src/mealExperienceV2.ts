/**
 * `resident-mood-v2`: a meal's experience consequences (W1 Track B, RFC §4 D6).
 *
 * The old `resident-mood-v1` path derives a diet tier from every unit of satiety and is untouched.
 * This slice reads the attributes a town's definition marked on a meal — hot, freshly made, served
 * with a seat — and produces a bounded mood/stress consequence per resident. It is a separate,
 * private slice registered through the sub-projection reducer registry, so a town without the
 * feature keeps the v1 path byte for byte.
 *
 * The reducer is a plain deterministic function of the event and current slice; it reads no clock
 * and no randomness (AGENTS.md §4). Values are on [0, 100] like the v1 dimensions and are never a
 * ranking score.
 */

export const RESIDENT_MOOD_V2_VERSION = 'resident-mood-v2' as const;
export type ResidentMoodV2Version = typeof RESIDENT_MOOD_V2_VERSION;

/** The experience attributes a definition may mark on a meal. */
export type MealExperienceAttributes = {
  readonly hot: boolean;
  readonly freshlyMade: boolean;
  readonly seated: boolean;
};

/**
 * The per-attribute mood and stress consequence pinned by `resident-mood-v2`. These are repository
 * choices, not measurements; changing one is a new policy version.
 */
export const RESIDENT_MOOD_V2_TERMS = {
  version: RESIDENT_MOOD_V2_VERSION,
  initial: { mood: 50, stress: 50 },
  mood: { hot: 2, freshlyMade: 3, seated: 2.5 },
  stressRelief: { hot: 1, freshlyMade: 2, seated: 2 },
  /** A single meal's consequence cannot move an axis further than this. */
  maxMoodGainPerMeal: 9,
  maxStressReliefPerMeal: 6,
} as const;

export type MealExperienceWeights = {
  readonly hot: number;
  readonly freshlyMade: number;
  readonly seated: number;
};

export type ResidentMoodV2Policy = {
  readonly version: ResidentMoodV2Version;
  readonly mood: MealExperienceWeights;
  readonly stressRelief: MealExperienceWeights;
};

/** The policy a town runs. A new version adds an explicit branch, never edits v2's numbers. */
export function residentMoodV2Policy(
  version: string = RESIDENT_MOOD_V2_VERSION,
): ResidentMoodV2Policy {
  if (version !== RESIDENT_MOOD_V2_VERSION)
    throw new Error(`unsupported resident mood v2 policy ${version}`);
  return {
    version: RESIDENT_MOOD_V2_VERSION,
    mood: RESIDENT_MOOD_V2_TERMS.mood,
    stressRelief: RESIDENT_MOOD_V2_TERMS.stressRelief,
  };
}

/** One resident's private meal-experience consequence, as the registered slice stores it. */
export type MealExperienceState = {
  readonly mood: number;
  readonly stress: number;
  readonly meals: number;
  readonly last?: {
    readonly at: number;
    readonly attributes: MealExperienceAttributes;
    readonly moodDelta: number;
    readonly stressDelta: number;
  };
};

/** The fact the dining mechanism commits for a consumed meal. */
export type MealExperienceRecordedEvent = {
  readonly type: 'MealExperienceRecorded';
  readonly agentId: string;
  readonly at: number;
  readonly attributes: MealExperienceAttributes;
};

/** The contribution one meal makes, before clamping to the axes. */
export function mealExperienceContribution(
  attributes: MealExperienceAttributes,
  policy: ResidentMoodV2Policy = residentMoodV2Policy(),
): {
  readonly mood: number;
  readonly stress: number;
  readonly moodDelta: number;
  readonly stressDelta: number;
} {
  const gain = (value: boolean, amount: number) => (value ? amount : 0);
  const rawMood =
    gain(attributes.hot, policy.mood.hot) +
    gain(attributes.freshlyMade, policy.mood.freshlyMade) +
    gain(attributes.seated, policy.mood.seated);
  const rawStress =
    gain(attributes.hot, policy.stressRelief.hot) +
    gain(attributes.freshlyMade, policy.stressRelief.freshlyMade) +
    gain(attributes.seated, policy.stressRelief.seated);
  const moodDelta = Math.min(rawMood, RESIDENT_MOOD_V2_TERMS.maxMoodGainPerMeal);
  const stressDelta = Math.min(rawStress, RESIDENT_MOOD_V2_TERMS.maxStressReliefPerMeal);
  return { mood: moodDelta, stress: stressDelta, moodDelta, stressDelta };
}

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** A fresh slice starts from the v1 neutral point; no meal has been recorded yet. */
export function initialMealExperienceState(): MealExperienceState {
  return {
    mood: RESIDENT_MOOD_V2_TERMS.initial.mood,
    stress: RESIDENT_MOOD_V2_TERMS.initial.stress,
    meals: 0,
  };
}

/**
 * One meal applied to one resident's slice. Mood rises and stress falls by the attribute
 * contribution, both clamped to [0, 100]; earlier meals are never re-read.
 */
export function applyMealExperience(
  current: MealExperienceState | undefined,
  event: MealExperienceRecordedEvent,
  policy: ResidentMoodV2Policy = residentMoodV2Policy(),
): MealExperienceState {
  const base = current ?? initialMealExperienceState();
  const contribution = mealExperienceContribution(event.attributes, policy);
  return {
    mood: clamp(base.mood + contribution.moodDelta, 0, 100),
    stress: clamp(base.stress - contribution.stressDelta, 0, 100),
    meals: base.meals + 1,
    last: {
      at: event.at,
      attributes: event.attributes,
      moodDelta: contribution.moodDelta,
      stressDelta: contribution.stressDelta,
    },
  };
}

/**
 * The reducer shape the sub-projection registry expects. It is declared structurally here so this
 * package does not import the integration layer; `createReducerRegistry` accepts it unchanged.
 */
export type MealExperienceEntityReducer = {
  readonly key: 'mealExperience';
  readonly entitiesOf: (event: MealExperienceRecordedEvent) => readonly string[];
  readonly apply: (
    current: MealExperienceState | undefined,
    event: MealExperienceRecordedEvent,
  ) => MealExperienceState | undefined;
};

/** The registered slice reducer. Every field is a function of the event and current value. */
export function createMealExperienceReducer(
  policy: ResidentMoodV2Policy = residentMoodV2Policy(),
): MealExperienceEntityReducer {
  return {
    key: 'mealExperience',
    entitiesOf: (event) =>
      event.type === 'MealExperienceRecorded' && event.agentId.length > 0 ? [event.agentId] : [],
    apply: (current, event) =>
      event.type === 'MealExperienceRecorded'
        ? applyMealExperience(current, event, policy)
        : undefined,
  };
}
