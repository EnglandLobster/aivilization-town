import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_G2_DEFINITION, countyG2Opening } from './definition';
import { g2ValueLevelPrice } from './valueLevel';

/** Cents an hour, by the founding wages. */
const WAGES_PER_HOUR = { general: 1500, skilled: 2100, professional: 2700 } as const;

describe('county-g2 value-level content', () => {
  const definition = COUNTY_TOWN_2024_G2_DEFINITION;

  test('every recipe is a small value-composition recipe over catalog goods', () => {
    const goodNames = new Set(definition.economy.goods.goods.map((good) => good.name));
    for (const recipe of definition.w1?.production.recipes ?? []) {
      const inputs = Object.entries(recipe.inputs);
      expect(inputs.length, `${recipe.id} input count`).toBeGreaterThan(0);
      expect(inputs.length, `${recipe.id} input count`).toBeLessThanOrEqual(8);
      for (const [good, quantity] of inputs) {
        expect(goodNames.has(good), `${recipe.id}:${good}`).toBe(true);
        expect(Number.isFinite(quantity), `${recipe.id}:${good}`).toBe(true);
        expect(quantity, `${recipe.id}:${good}`).toBeGreaterThan(0);
      }
    }
  });

  test('opening production firms cover their reference-price materials and show a positive gross margin', () => {
    const opening = countyG2Opening(150, 'county-town-2024-v2');
    const recipes = new Map(
      (definition.w1?.production.recipes ?? []).map((recipe) => [recipe.id, recipe]),
    );
    for (const firm of opening.enterprises) {
      if (firm.productionRecipeId === undefined) continue;
      const recipe = recipes.get(firm.productionRecipeId);
      // Service firms replaced by ServiceOrders and the state-owned utilities have no goods line.
      if (recipe === undefined) continue;
      const tier = recipe.skillRequirements[0]?.tier ?? 'general';
      const workMs = recipe.skillRequirements[0]?.workMs ?? 0;
      const labor = (workMs / 3_600_000) * WAGES_PER_HOUR[tier];
      const inputCost = Object.entries(recipe.inputs).reduce(
        (sum, [good, quantity]) => sum + quantity * g2ValueLevelPrice(good),
        0,
      );
      const revenue =
        Object.entries(recipe.outputs).reduce(
          (sum, [good, quantity]) => sum + quantity * g2ValueLevelPrice(good),
          0,
        ) +
        Object.entries(recipe.byproducts ?? {}).reduce(
          (sum, [good, quantity]) => sum + quantity * g2ValueLevelPrice(good),
          0,
        );
      expect(revenue - inputCost - labor, `${firm.id}:${recipe.id}`).toBeGreaterThan(0);
    }
  });
});
