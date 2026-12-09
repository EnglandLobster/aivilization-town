import { describe, expect, test } from 'vitest';
import {
  applyMealExperience,
  createMealExperienceReducer,
  initialMealExperienceState,
  mealExperienceContribution,
  residentMoodV2Policy,
  RESIDENT_MOOD_V2_TERMS,
  type MealExperienceRecordedEvent,
} from './mealExperienceV2';

const event = (
  patch: Partial<MealExperienceRecordedEvent> & {
    attributes?: MealExperienceRecordedEvent['attributes'];
  } = {},
): MealExperienceRecordedEvent => ({
  type: 'MealExperienceRecorded',
  agentId: 'r1',
  at: 10,
  attributes: { hot: false, freshlyMade: false, seated: false },
  ...patch,
});

describe('resident mood v2 meal experience', () => {
  test('only the attributes the meal actually carries contribute', () => {
    expect(mealExperienceContribution({ hot: false, freshlyMade: false, seated: false })).toEqual({
      mood: 0,
      stress: 0,
      moodDelta: 0,
      stressDelta: 0,
    });
    expect(
      mealExperienceContribution({ hot: true, freshlyMade: false, seated: false }),
    ).toMatchObject({ mood: RESIDENT_MOOD_V2_TERMS.mood.hot });
    const full = mealExperienceContribution({ hot: true, freshlyMade: true, seated: true });
    expect(full.mood).toBeCloseTo(
      RESIDENT_MOOD_V2_TERMS.mood.hot +
        RESIDENT_MOOD_V2_TERMS.mood.freshlyMade +
        RESIDENT_MOOD_V2_TERMS.mood.seated,
    );
    expect(full.stress).toBeCloseTo(
      RESIDENT_MOOD_V2_TERMS.stressRelief.hot +
        RESIDENT_MOOD_V2_TERMS.stressRelief.freshlyMade +
        RESIDENT_MOOD_V2_TERMS.stressRelief.seated,
    );
  });

  test('a meal raises mood, lowers stress and records only its own last fact', () => {
    const start = initialMealExperienceState();
    expect(start).toEqual({ mood: 50, stress: 50, meals: 0 });
    const after = applyMealExperience(
      start,
      event({ at: 20, attributes: { hot: true, freshlyMade: false, seated: true } }),
    );
    expect(after.mood).toBeCloseTo(
      50 + RESIDENT_MOOD_V2_TERMS.mood.hot + RESIDENT_MOOD_V2_TERMS.mood.seated,
    );
    expect(after.stress).toBeCloseTo(
      50 - (RESIDENT_MOOD_V2_TERMS.stressRelief.hot + RESIDENT_MOOD_V2_TERMS.stressRelief.seated),
    );
    expect(after.meals).toBe(1);
    expect(after.last).toMatchObject({
      at: 20,
      attributes: { hot: true, freshlyMade: false, seated: true },
    });
  });

  test('both axes clamp and a fresh slice is created for the first meal', () => {
    const almostFull = { mood: 99, stress: 1, meals: 3 };
    const high = applyMealExperience(
      almostFull,
      event({ attributes: { hot: true, freshlyMade: true, seated: true } }),
    );
    expect(high.mood).toBe(100);
    expect(high.stress).toBe(0);
    expect(high.meals).toBe(4);
  });

  test('an unknown policy version is refused instead of silently falling back', () => {
    expect(() => residentMoodV2Policy('resident-mood-v3')).toThrow('unsupported');
    expect(residentMoodV2Policy().version).toBe('resident-mood-v2');
  });

  test('the registered reducer touches only the meal owner', () => {
    const reducer = createMealExperienceReducer();
    expect(reducer.key).toBe('mealExperience');
    expect(reducer.entitiesOf(event())).toEqual(['r1']);
    expect(reducer.entitiesOf(event({ agentId: '' }))).toEqual([]);
    const reduce = reducer.apply;
    const next = reduce(undefined, event({ agentId: 'r1' }));
    expect(next?.meals).toBe(1);
    expect(reduce(next, event({ type: 'Other' as never }))).toBeUndefined();
  });
});
