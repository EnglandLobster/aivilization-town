import { describe, expect, test } from 'vitest';
import { COUNTY_TOWN_2024_G2_DEFINITION, countyG2Opening } from './definition';
import { G2_FAKE_SERVICE_GOODS } from './fakeServices';
import { g2ValueLevelPrice } from './valueLevel';
import { COUNTY_V2_TIER_WAGES_PER_HOUR } from '../countyTown2024V2';

describe('county-g2 value-level content', () => {
  const definition = COUNTY_TOWN_2024_G2_DEFINITION;

  test('fake service commodities are gone from goods, port, recipes and market pools', () => {
    for (const name of G2_FAKE_SERVICE_GOODS) {
      expect(
        definition.economy.goods.goods.some((good) => good.name === name),
        name,
      ).toBe(false);
      expect(
        definition.w1?.port.goods.some((good) => good.commodity === name),
        name,
      ).toBe(false);
      expect(
        definition.w1?.production.recipes.some(
          (recipe) => Object.hasOwn(recipe.inputs, name) || Object.hasOwn(recipe.outputs, name),
        ),
        name,
      ).toBe(false);
      expect(
        Object.hasOwn(definition.founding.endowment.marketReservesByGood ?? {}, name),
        name,
      ).toBe(false);
    }
  });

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
      const labor = (workMs / 3_600_000) * COUNTY_V2_TIER_WAGES_PER_HOUR[tier];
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

  test('local clay and sand have production recipes and the outside port has timber and steel', () => {
    const recipeIds = new Set((definition.w1?.production.recipes ?? []).map((recipe) => recipe.id));
    expect(recipeIds.has('dig-clay')).toBe(true);
    expect(recipeIds.has('dig-sand')).toBe(true);
    expect(recipeIds.has('saw-lumber')).toBe(true);
    const port = new Map((definition.w1?.port.goods ?? []).map((good) => [good.commodity, good]));
    for (const good of ['黏土', '砂石', '原木', '钢材']) {
      expect(port.get(good), good).toBeDefined();
      expect(port.get(good)?.dailyImportDepth, good).toBeGreaterThan(0);
    }
  });
});
