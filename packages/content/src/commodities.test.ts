import { describe, expect, test } from 'vitest';
import { assertGoodsCatalog } from '@aivilization/economy';
import { commodities, productionRecipes, V0_GOODS } from './commodities';

describe('V0_GOODS', () => {
  test('is a valid catalog built from the paper tables with no value changed', () => {
    expect(() => assertGoodsCatalog(V0_GOODS)).not.toThrow();
    expect(
      V0_GOODS.goods.map((good) => {
        const { priceCategory, satiety, consumption, marketed, ...row } = good;
        void [priceCategory, satiety, consumption, marketed];
        return row;
      }),
    ).toEqual(commodities);
    expect(V0_GOODS.recipes).toEqual(productionRecipes);
  });

  test('writes out the food the code used to derive from tier and role text', () => {
    for (const good of V0_GOODS.goods) {
      const foodRole = good.role.toLowerCase().includes('food');
      // The price index's old rule: processed food, or any good whose role mentions food.
      expect(good.priceCategory === 'food').toBe(
        good.tier === 'SecondaryProcessedFood' || foodRole,
      );
      // The eat policy's old rule: raw food restores 25, processed food 50.
      const satiety =
        good.tier === 'SecondaryProcessedFood'
          ? 50
          : good.tier === 'Primary' && foodRole
            ? 25
            : undefined;
      expect(good.satiety).toBe(satiety);
    }
  });

  test('writes out the final consumption goods and the one good the outside market leaves out', () => {
    const consumption = V0_GOODS.goods.filter((good) => good.consumption !== undefined);
    expect(Object.fromEntries(consumption.map((good) => [good.name, good.consumption]))).toEqual({
      Book: { kind: 'consumable', utilityPoints: 5 },
      Chip: { kind: 'durable', utilityPoints: 25, lifetimeSeconds: 86_400 },
    });
    expect(V0_GOODS.goods.filter((good) => good.marketed === false).map((g) => g.name)).toEqual([
      'Gold Apple',
    ]);
  });

  test('is frozen; the raw goods table is not', () => {
    expect(Object.isFrozen(V0_GOODS)).toBe(true);
    expect(Object.isFrozen(V0_GOODS.goods[0])).toBe(true);
    expect(Object.isFrozen(V0_GOODS.goods[4]!.consumption)).toBe(true);
    expect(Object.isFrozen(commodities[0])).toBe(false);
  });
});
