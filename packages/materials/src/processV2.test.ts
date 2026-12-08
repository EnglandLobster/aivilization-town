import { describe, expect, test } from 'vitest';
import {
  assertByproductLedgerEntry,
  assertDurableBatch,
  assertPerishableBatch,
  assertProcessRecipeCatalogV2,
  assertProcessRecipeV2,
  coversSkillTier,
  normalizeProcessRecipeV2,
  type DurableBatch,
  type PerishableBatch,
  type ProcessRecipeV2,
} from './index';

const recipe: ProcessRecipeV2 = {
  version: 'production-process-v2',
  id: 'mill',
  inputs: { grain: 2 },
  outputs: { flour: 1 },
  byproducts: { bran: 1 },
  skillRequirements: [
    { tier: 'general', workMs: 3_600_000 },
    { tier: 'skilled', workMs: 1_800_000 },
  ],
  siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 3_600_000 },
  tools: [{ commodity: 'millstone', wearPerSession: 1 }],
  industryTag: 'milling',
  shelfLifeMs: 86_400_000,
};

const durable: DurableBatch = {
  batchId: 'b1',
  commodity: 'millstone',
  quantity: 1,
  durability: 4,
  durabilityMax: 5,
  acquiredAt: 0,
};

const perishable: PerishableBatch = {
  batchId: 'p1',
  commodity: 'flour',
  quantity: 2,
  producedAt: 10,
  expiresAt: 20,
};

describe('production-process-v2 contract', () => {
  test('accepts a full recipe, catalog and batches', () => {
    expect(() => assertProcessRecipeV2(recipe)).not.toThrow();
    expect(() =>
      assertProcessRecipeCatalogV2({ version: 'production-process-v2', recipes: [recipe] }),
    ).not.toThrow();
    expect(() => assertDurableBatch(durable)).not.toThrow();
    expect(() => assertPerishableBatch(perishable)).not.toThrow();
    expect(() =>
      assertByproductLedgerEntry({
        entryId: 'e1',
        commodity: 'bran',
        quantity: 1,
        at: 5,
        processId: 'mill',
      }),
    ).not.toThrow();
  });

  test('skill tiers cover downward only', () => {
    expect(coversSkillTier('professional', 'general')).toBe(true);
    expect(coversSkillTier('general', 'skilled')).toBe(false);
  });

  test('a recipe needs a skill requirement, a capacity block, tools and a tag', () => {
    expect(() => assertProcessRecipeV2({ ...recipe, skillRequirements: [] })).toThrow(
      'invalid-process-recipe:skill-requirements',
    );
    expect(() =>
      assertProcessRecipeV2({
        ...recipe,
        skillRequirements: [
          { tier: 'general', workMs: 1 },
          { tier: 'general', workMs: 2 },
        ],
      }),
    ).toThrow('invalid-process-recipe:duplicate-skill-tier');
    expect(() =>
      assertProcessRecipeV2({ ...recipe, siteCapacity: { semantics: 'storage' } as never }),
    ).toThrow('invalid-process-recipe:capacity');
    expect(() =>
      assertProcessRecipeV2({ ...recipe, siteCapacity: { ...recipe.siteCapacity, slots: 0 } }),
    ).toThrow('invalid-process-recipe:capacity-slots');
    expect(() =>
      assertProcessRecipeV2({ ...recipe, tools: [{ commodity: 'x', wearPerSession: 0 }] }),
    ).toThrow('invalid-process-recipe:tool-wear');
    expect(() => assertProcessRecipeV2({ ...recipe, industryTag: '' })).toThrow(
      'invalid-process-recipe:industry-tag',
    );
    expect(() => assertProcessRecipeV2({ ...recipe, inputs: { grain: -1 } })).toThrow(
      'invalid-process-recipe:inputs:quantity:grain',
    );
    expect(() => assertProcessRecipeV2({ ...recipe, version: 'x' as never })).toThrow(
      'invalid-process-recipe:version',
    );
    expect(() => assertProcessRecipeV2(null as never)).toThrow('invalid-process-recipe:shape');
    expect(() =>
      assertProcessRecipeCatalogV2({
        version: 'production-process-v2',
        recipes: [recipe, recipe],
      }),
    ).toThrow('invalid-process-catalog:duplicate-id');
    expect(() =>
      assertProcessRecipeCatalogV2({ version: 'production-process-v2', recipes: [null as never] }),
    ).toThrow('invalid-process-catalog:invalid-process-recipe:shape');
    expect(() =>
      assertProcessRecipeCatalogV2({ version: 'production-process-v2', recipes: [] as never }),
    ).not.toThrow();
    expect(() => assertProcessRecipeCatalogV2({ version: 'x' as never, recipes: [] })).toThrow(
      'invalid-process-catalog:version',
    );
    expect(() => assertProcessRecipeCatalogV2(null as never)).toThrow(
      'invalid-process-catalog:shape',
    );
  });

  test('batches bound durability, quantities and expiry', () => {
    expect(() => assertDurableBatch({ ...durable, durability: 9 })).toThrow(
      'invalid-durable-batch:durability',
    );
    expect(() => assertDurableBatch({ ...durable, durabilityMax: 0 })).toThrow(
      'invalid-durable-batch:durability-max',
    );
    expect(() => assertDurableBatch({ ...durable, batchId: '' })).toThrow(
      'invalid-durable-batch:id',
    );
    expect(() => assertDurableBatch(null as never)).toThrow('invalid-durable-batch:shape');
    expect(() => assertPerishableBatch({ ...perishable, expiresAt: 5 })).toThrow(
      'invalid-perishable-batch:expires-before-produced',
    );
    expect(() => assertPerishableBatch({ ...perishable, producedAt: -1 })).toThrow(
      'invalid-perishable-batch:produced-at',
    );
    expect(() => assertPerishableBatch({ ...perishable, commodity: '' })).toThrow(
      'invalid-perishable-batch:commodity',
    );
    expect(() => assertPerishableBatch(null as never)).toThrow('invalid-perishable-batch:shape');
    expect(() =>
      assertByproductLedgerEntry({ entryId: '', commodity: 'x', quantity: 1, at: 0 }),
    ).toThrow('invalid-byproduct-entry:id');
    expect(() =>
      assertByproductLedgerEntry({ entryId: 'e', commodity: 'x', quantity: 0, at: 0 }),
    ).toThrow('invalid-byproduct-entry:quantity');
    expect(() => assertByproductLedgerEntry(null as never)).toThrow(
      'invalid-byproduct-entry:shape',
    );
  });

  test('a legacy recipe normalizes to general labor with no tools or shelf life', () => {
    const legacy = normalizeProcessRecipeV2({
      id: 'legacy',
      version: 'resident-processing-v1',
      inputs: { a: 1 },
      outputs: { b: 1 },
      workMs: 500,
      energyCost: 1,
      satietyCost: 1,
      minResidentialTier: 1,
    });
    expect(legacy).toMatchObject({
      skillRequirements: [{ tier: 'general', workMs: 500 }],
      tools: [],
      byproducts: {},
      industryTag: 'general',
      siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: 500 },
    });
    expect(legacy.shelfLifeMs).toBeUndefined();
    expect(() => assertProcessRecipeV2(legacy)).not.toThrow();
  });
});
