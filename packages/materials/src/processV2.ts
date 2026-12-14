/**
 * `production-process-v2` contract (W1.1): the shape of a process recipe, its batches and its
 * byproduct ledger. No executor lives here; the domain decision that consumes these shapes and
 * the world handler that orchestrates a session are added by later tracks.
 *
 * A process recipe is data: goods in, goods out, a byproduct, time by skill tier, a site capacity
 * block and the tools it wears. A durable batch carries remaining durability; a perishable batch
 * carries when it was produced; a byproduct entry records where a secondary output went. Goods are
 * names in the town's catalog; this file never names a concrete good (RFC §5.5).
 */
import { assertRequirement, type Requirement } from '@aivilization/industry';
import type { Inventory } from '@aivilization/economy';
import type { MaterialRecipe } from './model';

export const PROCESS_RECIPE_VERSION = 'production-process-v2' as const;
export type ProcessRecipeVersion = typeof PROCESS_RECIPE_VERSION;

/** The three earned skill tiers (a higher tier may cover a lower tier's work, never the reverse). */
export const PROCESS_SKILL_TIERS = ['general', 'skilled', 'professional'] as const;
export type ProcessSkillTier = (typeof PROCESS_SKILL_TIERS)[number];

/** Work time one skill tier needs for a recipe step. */
export type ProcessSkillRequirement = {
  readonly tier: ProcessSkillTier;
  readonly workMs: number;
};

/** A tool the session needs in place, and how much durability one session removes from it. */
export type ProcessToolRequirement = {
  readonly commodity: string;
  readonly wearPerSession: number;
};

/** One input slot by use requirement; an additive S1 field beside the calibrated `inputs` table. */
export type ProcessRecipeInputRequirement = {
  readonly slotId: string;
  readonly requirement: Requirement;
};

/** One data-driven process recipe (a meal, a mill run, a kiln firing, a repair, a class). */
export type ProcessRecipeV2 = {
  readonly version: ProcessRecipeVersion;
  readonly id: string;
  readonly inputs: Inventory;
  /** S1 additive field: each slot may be satisfied by any batch whose profile meets the requirement. */
  readonly inputRequirements?: readonly ProcessRecipeInputRequirement[];
  readonly outputs: Inventory;
  /** Secondary outputs recorded in the byproduct ledger, never silently discarded. */
  readonly byproducts: Inventory;
  /** At least one entry; the executor picks the lowest tier that satisfies the worker. */
  readonly skillRequirements: readonly ProcessSkillRequirement[];
  /** The site capacity block the session occupies for its whole interval. */
  readonly siteCapacity: {
    readonly semantics: 'time-slot';
    readonly slots: number;
    readonly msPerSlot: number;
  };
  readonly tools: readonly ProcessToolRequirement[];
  /** Industry tag used by sector tax and skill qualifications; a label, not a good name. */
  readonly industryTag: string;
  /** Milliseconds after production at which the output spoils; absent means it does not. */
  readonly shelfLifeMs?: number;
  /**
   * A repair process restores durability to one durable batch of this commodity instead of
   * producing a fresh one. Repair is ordinary process data, not a separate mechanism (RFC §4 D4).
   */
  readonly restoresDurability?: {
    readonly commodity: string;
    readonly amount: number;
  };
};

/** A group of recipes a town's definition may carry; absent from every pre-W1 definition. */
export type ProcessRecipeCatalogV2 = {
  readonly version: ProcessRecipeVersion;
  readonly recipes: readonly ProcessRecipeV2[];
};

/** A durable batch (a tool or machine) with the durability it has left. */
export type DurableBatch = {
  readonly batchId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly durability: number;
  readonly durabilityMax: number;
  readonly acquiredAt: number;
};

/** A perishable batch: FIFO consumption and spoilage at touch or the daily checkpoint. */
export type PerishableBatch = {
  readonly batchId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly producedAt: number;
  readonly expiresAt?: number;
};

/** One byproduct entry: where a secondary output of a process went. */
export type ByproductLedgerEntry = {
  readonly entryId: string;
  readonly commodity: string;
  readonly quantity: number;
  readonly at: number;
  readonly processId?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const inventory = (value: unknown, path: string): void => {
  if (!isRecord(value)) throw new Error(`${path}:shape`);
  for (const [name, quantity] of Object.entries(value)) {
    if (!isName(name)) throw new Error(`${path}:name`);
    if (!isAmount(quantity)) throw new Error(`${path}:quantity:${name}`);
  }
};

const tierRank: Readonly<Record<ProcessSkillTier, number>> = {
  general: 0,
  skilled: 1,
  professional: 2,
};

/** True when a worker holding `held` may do work the recipe requires at `required`. */
export function coversSkillTier(held: ProcessSkillTier, required: ProcessSkillTier): boolean {
  return tierRank[held] >= tierRank[required];
}

/** Throws `invalid-process-recipe:<detail>`. */
export function assertProcessRecipeV2(recipe: ProcessRecipeV2): void {
  if (!isRecord(recipe)) throw new Error('invalid-process-recipe:shape');
  if (recipe.version !== PROCESS_RECIPE_VERSION)
    throw new Error(`invalid-process-recipe:version:${String(recipe.version)}`);
  if (!isName(recipe.id)) throw new Error('invalid-process-recipe:id');
  inventory(recipe.inputs, 'invalid-process-recipe:inputs');
  if (recipe.inputRequirements !== undefined) {
    if (!Array.isArray(recipe.inputRequirements))
      throw new Error('invalid-process-recipe:input-requirements');
    const slots = new Set<string>();
    for (const entry of recipe.inputRequirements) {
      if (!isRecord(entry) || !isName(entry.slotId) || !Object.hasOwn(recipe.inputs, entry.slotId))
        throw new Error('invalid-process-recipe:input-requirement-slot');
      if (slots.has(entry.slotId))
        throw new Error(`invalid-process-recipe:duplicate-input-requirement:${entry.slotId}`);
      slots.add(entry.slotId);
      try {
        assertRequirement(entry.requirement);
      } catch (error) {
        throw new Error(
          `invalid-process-recipe:input-requirement:${entry.slotId}:${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    if (slots.size !== Object.keys(recipe.inputs).length)
      throw new Error('invalid-process-recipe:input-requirements-incomplete');
  }
  inventory(recipe.outputs, 'invalid-process-recipe:outputs');
  inventory(recipe.byproducts ?? {}, 'invalid-process-recipe:byproducts');
  if (
    !isArrayOf<ProcessSkillRequirement>(recipe.skillRequirements) ||
    recipe.skillRequirements.length === 0
  )
    throw new Error('invalid-process-recipe:skill-requirements');
  const tiers = new Set<string>();
  for (const requirement of recipe.skillRequirements) {
    if (!(PROCESS_SKILL_TIERS as readonly unknown[]).includes(requirement.tier))
      throw new Error(`invalid-process-recipe:skill-tier:${String(requirement.tier)}`);
    if (tiers.has(requirement.tier))
      throw new Error(`invalid-process-recipe:duplicate-skill-tier:${requirement.tier}`);
    tiers.add(requirement.tier);
    if (!isAmount(requirement.workMs))
      throw new Error(`invalid-process-recipe:skill-work:${requirement.tier}`);
  }
  const capacity = recipe.siteCapacity;
  if (capacity?.semantics !== 'time-slot') throw new Error('invalid-process-recipe:capacity');
  if (!Number.isSafeInteger(capacity.slots) || capacity.slots < 1)
    throw new Error('invalid-process-recipe:capacity-slots');
  if (!isAmount(capacity.msPerSlot)) throw new Error('invalid-process-recipe:capacity-time');
  if (!isArrayOf<ProcessToolRequirement>(recipe.tools))
    throw new Error('invalid-process-recipe:tools');
  for (const tool of recipe.tools) {
    if (!isName(tool.commodity)) throw new Error('invalid-process-recipe:tool');
    if (!isAmount(tool.wearPerSession)) throw new Error('invalid-process-recipe:tool-wear');
  }
  if (!isName(recipe.industryTag)) throw new Error('invalid-process-recipe:industry-tag');
  if (recipe.shelfLifeMs !== undefined && !isAmount(recipe.shelfLifeMs))
    throw new Error('invalid-process-recipe:shelf-life');
  if (recipe.restoresDurability !== undefined) {
    if (!isRecord(recipe.restoresDurability))
      throw new Error('invalid-process-recipe:restores-durability');
    if (!isName(recipe.restoresDurability.commodity))
      throw new Error('invalid-process-recipe:restores-durability:commodity');
    if (!isAmount(recipe.restoresDurability.amount))
      throw new Error('invalid-process-recipe:restores-durability:amount');
  }
}

/** Throws `invalid-process-catalog:<detail>`. */
export function assertProcessRecipeCatalogV2(catalog: ProcessRecipeCatalogV2): void {
  if (!isRecord(catalog)) throw new Error('invalid-process-catalog:shape');
  if (catalog.version !== PROCESS_RECIPE_VERSION)
    throw new Error(`invalid-process-catalog:version:${String(catalog.version)}`);
  if (!isArrayOf<ProcessRecipeV2>(catalog.recipes))
    throw new Error('invalid-process-catalog:recipes');
  const ids = new Set<string>();
  for (const recipe of catalog.recipes) {
    try {
      assertProcessRecipeV2(recipe);
    } catch (error) {
      throw new Error(
        `invalid-process-catalog:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (ids.has(recipe.id)) throw new Error(`invalid-process-catalog:duplicate-id:${recipe.id}`);
    ids.add(recipe.id);
  }
}

/** Throws `invalid-durable-batch:<detail>`. */
export function assertDurableBatch(batch: DurableBatch): void {
  if (!isRecord(batch)) throw new Error('invalid-durable-batch:shape');
  if (!isName(batch.batchId)) throw new Error('invalid-durable-batch:id');
  if (!isName(batch.commodity)) throw new Error('invalid-durable-batch:commodity');
  if (!isAmount(batch.quantity)) throw new Error('invalid-durable-batch:quantity');
  if (!isAmount(batch.durabilityMax)) throw new Error('invalid-durable-batch:durability-max');
  if (
    typeof batch.durability !== 'number' ||
    !Number.isFinite(batch.durability) ||
    batch.durability < 0 ||
    batch.durability > batch.durabilityMax
  )
    throw new Error('invalid-durable-batch:durability');
  if (!isTime(batch.acquiredAt)) throw new Error('invalid-durable-batch:acquired-at');
}

/** Throws `invalid-perishable-batch:<detail>`. */
export function assertPerishableBatch(batch: PerishableBatch): void {
  if (!isRecord(batch)) throw new Error('invalid-perishable-batch:shape');
  if (!isName(batch.batchId)) throw new Error('invalid-perishable-batch:id');
  if (!isName(batch.commodity)) throw new Error('invalid-perishable-batch:commodity');
  if (!isAmount(batch.quantity)) throw new Error('invalid-perishable-batch:quantity');
  if (!isTime(batch.producedAt)) throw new Error('invalid-perishable-batch:produced-at');
  if (batch.expiresAt !== undefined && !isTime(batch.expiresAt))
    throw new Error('invalid-perishable-batch:expires-at');
  if (batch.expiresAt !== undefined && batch.expiresAt < batch.producedAt)
    throw new Error('invalid-perishable-batch:expires-before-produced');
}

/** Throws `invalid-byproduct-entry:<detail>`. */
export function assertByproductLedgerEntry(entry: ByproductLedgerEntry): void {
  if (!isRecord(entry)) throw new Error('invalid-byproduct-entry:shape');
  if (!isName(entry.entryId)) throw new Error('invalid-byproduct-entry:id');
  if (!isName(entry.commodity)) throw new Error('invalid-byproduct-entry:commodity');
  if (!isAmount(entry.quantity)) throw new Error('invalid-byproduct-entry:quantity');
  if (!isTime(entry.at)) throw new Error('invalid-byproduct-entry:at');
  if (entry.processId !== undefined && !isName(entry.processId))
    throw new Error('invalid-byproduct-entry:process');
}

/**
 * Reads a pre-W1 recipe as a v2 process: general labor, no tools, no byproducts, no shelf life and
 * a one-slot site capacity calibrated from its work time. Existing definitions digest unchanged
 * because their recipes are never rewritten; this is a read-side normalization for a new town.
 */
export function normalizeProcessRecipeV2(recipe: MaterialRecipe): ProcessRecipeV2 {
  return {
    version: PROCESS_RECIPE_VERSION,
    id: recipe.id,
    inputs: { ...recipe.inputs },
    outputs: { ...recipe.outputs },
    byproducts: {},
    skillRequirements: [{ tier: 'general', workMs: recipe.workMs }],
    siteCapacity: { semantics: 'time-slot', slots: 1, msPerSlot: recipe.workMs },
    tools: [],
    industryTag: 'general',
  };
}
