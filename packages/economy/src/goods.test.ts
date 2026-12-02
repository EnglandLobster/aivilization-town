import { commodities, productionRecipes, V0_GOODS } from '@aivilization/content';
import { createSeededRandom } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  assertGoodsCatalog,
  calculatePriceIndices,
  planProduction,
  planProductionChain,
  type GoodsCatalog,
} from './index';

/** A town that is not v0: three made-up goods and one recipe. */
const TOY_GOODS: GoodsCatalog = {
  goods: [
    {
      name: 'Mossberry',
      tier: 'Primary',
      minResidentialTier: null,
      role: 'Food gathered on the moor',
      source: 'toy',
      unit: 'basket',
      priceCategory: 'food',
      satiety: 10,
    },
    {
      name: 'Mossjam',
      tier: 'SecondaryProcessedFood',
      minResidentialTier: 2,
      role: 'Preserve',
      source: 'toy',
      priceCategory: 'food',
      consumption: { kind: 'consumable', utilityPoints: 2 },
    },
    {
      name: 'Glowshell',
      tier: 'SpecialReward',
      minResidentialTier: null,
      role: 'Keepsake',
      source: 'toy',
      marketed: false,
    },
  ],
  recipes: [
    {
      output: 'Mossjam',
      inputs: { Mossberry: 2 },
      energyCost: 3,
      satietyCost: 1,
      timeCostSeconds: 2,
      rewardProbabilityPercent: 100,
      source: 'toy',
    },
  ],
  rewardGood: 'Glowshell',
};

const agent = {
  residentialTier: 2,
  energy: 100,
  satiety: 100,
  availableLaborSeconds: 100,
  inventory: { Mossberry: 4 },
};

describe('assertGoodsCatalog', () => {
  test('accepts the v0 catalog, which is the v0 tables with each good’s effects, frozen', () => {
    expect(() => assertGoodsCatalog(V0_GOODS)).not.toThrow();
    expect(V0_GOODS.goods.map((good) => good.name)).toEqual(commodities.map((good) => good.name));
    expect(V0_GOODS.recipes).toBe(productionRecipes);
    expect(V0_GOODS.rewardGood).toBe('Gold Apple');
    expect(Object.isFrozen(V0_GOODS)).toBe(true);
    expect(Object.isFrozen(V0_GOODS.recipes[0]?.inputs)).toBe(true);
  });

  test('accepts a non-v0 catalog', () => {
    expect(() => assertGoodsCatalog(TOY_GOODS)).not.toThrow();
  });

  test.each<[string, GoodsCatalog]>([
    [
      'duplicate-good:Mossberry',
      { ...TOY_GOODS, goods: [...TOY_GOODS.goods, TOY_GOODS.goods[0]!] },
    ],
    [
      'recipe-output-unknown:Apple',
      {
        ...TOY_GOODS,
        recipes: [...TOY_GOODS.recipes, { ...TOY_GOODS.recipes[0]!, output: 'Apple' }],
      },
    ],
    [
      'recipe-input-unknown:Mossjam:Wood',
      { ...TOY_GOODS, recipes: [{ ...TOY_GOODS.recipes[0]!, inputs: { Wood: 1 } }] },
    ],
    [
      'recipe-input-quantity:Mossjam:Mossberry',
      { ...TOY_GOODS, recipes: [{ ...TOY_GOODS.recipes[0]!, inputs: { Mossberry: 0 } }] },
    ],
    [
      'duplicate-recipe:Mossjam',
      { ...TOY_GOODS, recipes: [...TOY_GOODS.recipes, ...TOY_GOODS.recipes] },
    ],
    ['reward-good-unknown:Gold Apple', { ...TOY_GOODS, rewardGood: 'Gold Apple' }],
    ['reward-good-missing', { goods: TOY_GOODS.goods, recipes: TOY_GOODS.recipes }],
    [
      'good-min-residential-tier:Mossjam',
      {
        ...TOY_GOODS,
        goods: TOY_GOODS.goods.map((good) =>
          good.name === 'Mossjam' ? { ...good, minResidentialTier: 0 } : good,
        ),
      },
    ],
    ...(
      [
        ['good-price-category:Mossjam', { priceCategory: 'drink' }],
        ['good-satiety:Mossjam', { satiety: 0 }],
        ['good-consumption:Mossjam', { consumption: { kind: 'consumable', utilityPoints: -1 } }],
        [
          'good-consumption:Mossjam',
          { consumption: { kind: 'durable', utilityPoints: 1, lifetimeSeconds: 0 } },
        ],
        ['good-marketed:Mossjam', { marketed: 'no' }],
      ] as const
    ).map(([detail, effect]): [string, GoodsCatalog] => [
      detail,
      {
        ...TOY_GOODS,
        goods: TOY_GOODS.goods.map((good) =>
          good.name === 'Mossjam' ? ({ ...good, ...effect } as unknown as typeof good) : good,
        ),
      },
    ]),
  ])('rejects a broken catalog (%s)', (detail, catalog) => {
    expect(() => assertGoodsCatalog(catalog)).toThrow(`invalid-goods-catalog:${detail}`);
  });
});

describe('a non-v0 goods catalog through the economy functions', () => {
  test('price index classifies the town’s own goods', () => {
    const index = calculatePriceIndices(
      [
        { commodity: 'Mossberry', baselinePrice: 1, currentPrice: 2 },
        { commodity: 'Mossjam', baselinePrice: 1, currentPrice: 8 },
        { commodity: 'Glowshell', baselinePrice: 1, currentPrice: 3 },
        { commodity: 'Apple', baselinePrice: 1, currentPrice: 5 },
      ],
      TOY_GOODS.goods,
    );
    expect(index.foodCount).toBe(2);
    expect(index.food).toBeCloseTo(4, 8);
    // Glowshell, and Apple, which this town does not have, are non-food.
    expect(index.nonFoodCount).toBe(2);
    expect(index.nonFood).toBeCloseTo(Math.sqrt(15), 8);
  });

  test('production uses the town’s recipe and reward good', () => {
    expect(
      planProduction({
        commodityName: 'Mossjam',
        quantity: 2,
        agent,
        goods: TOY_GOODS,
        rng: createSeededRandom('toy'),
      }),
    ).toEqual({
      status: 'accepted',
      produced: { Mossjam: 2, Glowshell: 2 },
      consumedInputs: { Mossberry: 4 },
      energyCost: 6,
      satietyCost: 2,
      laborSeconds: 4,
    });
    expect(
      planProduction({ commodityName: 'Apple', quantity: 1, agent, goods: TOY_GOODS }),
    ).toMatchObject({ status: 'rejected', reason: 'commodity-not-producible' });
    expect(
      planProduction({
        commodityName: 'Mossjam',
        quantity: 1,
        agent: { ...agent, residentialTier: 1 },
        goods: TOY_GOODS,
      }),
    ).toMatchObject({ status: 'rejected', reason: 'residential-tier-too-low' });
  });

  test('a reward chance without a reward good is a policy error, never a hidden default', () => {
    const noReward: GoodsCatalog = {
      goods: TOY_GOODS.goods,
      recipes: [{ ...TOY_GOODS.recipes[0]!, rewardProbabilityPercent: 0 }],
    };
    expect(() => assertGoodsCatalog(noReward)).not.toThrow();
    expect(
      planProduction({ commodityName: 'Mossjam', quantity: 1, agent, goods: noReward }),
    ).toMatchObject({ status: 'accepted', produced: { Mossjam: 1 } });
    expect(
      planProduction({
        commodityName: 'Mossjam',
        quantity: 1,
        agent,
        goods: noReward,
        recipeOverrides: [{ output: 'Mossjam', rewardProbabilityPercent: 50 }],
      }),
    ).toMatchObject({ status: 'rejected', reason: 'policy-invalid' });
  });

  test('production chains resolve only through the town’s recipes', () => {
    const chain = planProductionChain({
      commodityName: 'Mossjam',
      quantity: 1,
      agent,
      goods: TOY_GOODS,
    });
    expect(chain).toMatchObject({
      status: 'accepted',
      steps: [{ commodityName: 'Mossjam', quantity: 1, consumedInputs: { Mossberry: 2 } }],
    });
    expect(
      planProductionChain({
        commodityName: 'Mossjam',
        quantity: 3,
        agent,
        goods: TOY_GOODS,
      }),
    ).toMatchObject({ status: 'rejected', blockingCommodityName: 'Mossberry' });
  });
});
