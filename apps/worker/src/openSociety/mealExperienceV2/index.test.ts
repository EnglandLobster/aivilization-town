import { createReducerRegistry } from '@aivilization/world';
import type { TownDefinition } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import {
  assertDiningServiceCatalogForTown,
  diningMealOf,
  diningServiceCatalogOf,
  mealExperienceOf,
  mealExperienceV2Enabled,
  mealExperienceV2Policy,
  mealExperienceV2Reducer,
} from './index';

const dining = {
  version: 'dining-service-v1',
  meals: [
    {
      mealId: 'noodles',
      processId: 'cook',
      outputCommodity: 'Meal',
      experience: { hot: true, freshlyMade: true, seated: true },
    },
  ],
} as const;
const definition = { w1: { dining } } as unknown as TownDefinition;

describe('resident mood v2 feature directory', () => {
  test('is absent without the definition dining clause and reads its meal attributes', () => {
    expect(mealExperienceV2Enabled({})).toBe(false);
    expect(mealExperienceV2Enabled({ w1: {} } as never)).toBe(false);
    expect(mealExperienceV2Enabled(definition)).toBe(true);
    expect(diningServiceCatalogOf({})).toBeUndefined();
    expect(diningServiceCatalogOf(definition)).toBe(dining);
    expect(diningMealOf(definition, 'noodles')?.experience).toEqual({
      hot: true,
      freshlyMade: true,
      seated: true,
    });
    expect(diningMealOf(definition, 'missing')).toBeUndefined();
    expect(mealExperienceOf(definition, 'noodles')).toEqual({
      hot: true,
      freshlyMade: true,
      seated: true,
    });
    expect(mealExperienceOf(definition, 'missing')).toBeUndefined();
    expect(() => assertDiningServiceCatalogForTown(dining)).not.toThrow();
    expect(mealExperienceV2Policy().version).toBe('resident-mood-v2');
  });

  test('the reducer registers in the world slice registry and copies only the eater', () => {
    const reducer = mealExperienceV2Reducer();
    const registry = createReducerRegistry<
      { mood: number; stress: number; meals: number },
      {
        type: 'MealExperienceRecorded';
        agentId: string;
        at: number;
        attributes: (typeof dining.meals)[0]['experience'];
      }
    >({
      stateOf: (state) => (state as { mealExperiences: Record<string, never> }).mealExperiences,
      replaceState: (state, slice) => ({ ...(state as object), mealExperiences: slice }),
    });
    registry.register(reducer);
    const before = {
      mealExperiences: {
        r1: { mood: 50, stress: 50, meals: 0 },
        r2: { mood: 60, stress: 40, meals: 2 },
      },
    };
    const after = registry.apply(before, {
      type: 'MealExperienceRecorded',
      agentId: 'r1',
      at: 10,
      attributes: dining.meals[0].experience,
    }) as typeof before;
    expect(after.mealExperiences.r1?.meals).toBe(1);
    expect(after.mealExperiences.r1?.mood).toBeGreaterThan(50);
    expect(after.mealExperiences.r2).toBe(before.mealExperiences.r2);
  });
});
