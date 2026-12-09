/**
 * `resident-mood-v2` / dining feature directory (W1 Track B). The town's `w1.dining` clause marks
 * each meal with hot/freshly-made/seated attributes; the window adapter maps those attributes to
 * the private meal-experience slice in `@aivilization/society`. The old `resident-mood-v1` path is
 * untouched: this feature is absent unless a definition carries the dining clause.
 */
import {
  assertDiningServiceCatalog,
  type DiningMealDefinition,
  type DiningServiceCatalog,
} from '@aivilization/commerce';
import {
  createMealExperienceReducer,
  RESIDENT_MOOD_V2_VERSION,
  residentMoodV2Policy,
  type MealExperienceAttributes,
  type ResidentMoodV2Policy,
} from '@aivilization/society';
import type { TownDefinition } from '@aivilization/world';

export const RESIDENT_MOOD_V2_KEY = RESIDENT_MOOD_V2_VERSION;

/** True only when the definition explicitly carries a dining catalog. */
export function mealExperienceV2Enabled(definition: Pick<TownDefinition, 'w1'>): boolean {
  return definition.w1?.dining !== undefined;
}

/** The definition's dining clause, or undefined when the town has none. */
export function diningServiceCatalogOf(
  definition: Pick<TownDefinition, 'w1'>,
): DiningServiceCatalog | undefined {
  return definition.w1?.dining;
}

/** Validate the dining clause before a town may serve a meal. */
export function assertDiningServiceCatalogForTown(catalog: DiningServiceCatalog): void {
  assertDiningServiceCatalog(catalog);
}

/** The meal a definition offers by id; never invents one. */
export function diningMealOf(
  definition: Pick<TownDefinition, 'w1'>,
  mealId: string,
): DiningMealDefinition | undefined {
  return definition.w1?.dining?.meals.find((meal) => meal.mealId === mealId);
}

/** The mood v2 policy the worker registers for this town. */
export function mealExperienceV2Policy(): ResidentMoodV2Policy {
  return residentMoodV2Policy();
}

/** The registered slice reducer; the worker registers it only when the feature is on. */
export function mealExperienceV2Reducer() {
  return createMealExperienceReducer(mealExperienceV2Policy());
}

/** The attributes a definition marked on one meal, or undefined. */
export function mealExperienceOf(
  definition: Pick<TownDefinition, 'w1'>,
  mealId: string,
): MealExperienceAttributes | undefined {
  return diningMealOf(definition, mealId)?.experience;
}
