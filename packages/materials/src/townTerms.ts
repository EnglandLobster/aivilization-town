import type { ProductionRecipe } from '@aivilization/economy';
import { materialId, type MaterialRecipe } from './model';
import type { MaterialSourceSeed } from './extractionModel';

/** Version of the processing recipes founding derives from a town's goods recipes. */
export const RESIDENT_PROCESSING_VERSION = 'resident-processing-v1';

/**
 * The materials part of a town definition: how founding turns the town's goods recipes into the
 * physical processing recipes and finite raw-material sources residents work with. The recipes
 * themselves are the economy's (goods catalog); these terms are the calibration and the rule.
 */
export type MaterialsTerms = {
  /** How a goods recipe's time cost becomes work time: `max(minimumWorkMs, ceil(seconds × rate))`. */
  readonly recipeTiming: { readonly workMsPerRecipeSecond: number; readonly minimumWorkMs: number };
  /** Every recipe with inputs becomes a processing recipe open from this residential tier. */
  readonly processing: { readonly minResidentialTier: number };
  /**
   * Founding sources when physical production is on: one per raw recipe (a recipe without inputs)
   * in each settlement, at its first production place.
   */
  readonly sources: {
    readonly rule: 'per-raw-recipe-per-settlement';
    readonly initialQuantity: number;
    readonly capacity: number;
  };
  /**
   * Identifiers for goods whose name does not reduce to one (`稻谷` → `paddy`). A good's material
   * identifier is otherwise its name lowercased with every run of other characters as `-`.
   */
  readonly goodIds?: Readonly<Record<string, string>>;
};

/** Throws `invalid-materials-terms:<detail>`. */
export function assertMaterialsTerms(terms: MaterialsTerms, recipes?: readonly ProductionRecipe[]) {
  const fail = (detail: string): never => {
    throw new Error(`invalid-materials-terms:${detail}`);
  };
  if (typeof terms !== 'object' || terms === null) fail('shape');
  const { workMsPerRecipeSecond, minimumWorkMs } = terms.recipeTiming ?? {};
  if (!(Number.isFinite(workMsPerRecipeSecond) && workMsPerRecipeSecond > 0))
    fail('recipe-timing');
  if (!(Number.isSafeInteger(minimumWorkMs) && minimumWorkMs > 0)) fail('recipe-timing');
  const tier = terms.processing?.minResidentialTier;
  if (!(Number.isSafeInteger(tier) && tier >= 1)) fail('processing-tier');
  const s = terms.sources;
  if (s?.rule !== 'per-raw-recipe-per-settlement') fail('sources-rule');
  if (![s.initialQuantity, s.capacity].every((n) => Number.isSafeInteger(n) && n > 0))
    fail('sources');
  for (const id of Object.values(terms.goodIds ?? {})) if (!materialId(id)) fail(`good-id:${id}`);
  if (recipes === undefined) return;
  const ids = new Map<string, string>();
  for (const recipe of recipes) {
    const id = materialGoodId(terms, recipe.output);
    if (!materialId(id)) fail(`good-without-id:${recipe.output}`);
    if (ids.has(id) && ids.get(id) !== recipe.output) fail(`duplicate-good-id:${id}`);
    ids.set(id, recipe.output);
  }
}

/** A good's material identifier (recipe and source IDs derive from it). */
export function materialGoodId(terms: Pick<MaterialsTerms, 'goodIds'>, good: string): string {
  return terms.goodIds?.[good] ?? good.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/** Work time of a goods recipe step under the terms' timing. */
export function recipeWorkMs(terms: MaterialsTerms, timeCostSeconds: number): number {
  const { minimumWorkMs, workMsPerRecipeSecond } = terms.recipeTiming;
  return Math.max(minimumWorkMs, Math.ceil(timeCostSeconds * workMsPerRecipeSecond));
}

/** The processing recipes a town is founded with: each goods recipe that has inputs. */
export function foundingProcessingRecipes(
  terms: MaterialsTerms,
  recipes: readonly ProductionRecipe[],
): MaterialRecipe[] {
  return recipes
    .filter((r) => Object.keys(r.inputs).length > 0)
    .map((r) => ({
      id: materialGoodId(terms, r.output),
      version: RESIDENT_PROCESSING_VERSION,
      inputs: r.inputs,
      outputs: { [r.output]: 1 },
      workMs: recipeWorkMs(terms, r.timeCostSeconds),
      energyCost: r.energyCost,
      satietyCost: r.satietyCost,
      minResidentialTier: terms.processing.minResidentialTier,
    }));
}

/**
 * One settlement's raw sources under `per-raw-recipe-per-settlement`: one per raw recipe at
 * `locationId`, each ID `localId('source-<good id>')`.
 */
export function foundingRawSources(
  terms: MaterialsTerms,
  recipes: readonly ProductionRecipe[],
  locationId: string,
  localId: (base: string) => string,
): MaterialSourceSeed[] {
  return recipes
    .filter((r) => Object.keys(r.inputs).length === 0)
    .map((r) => ({
      id: localId(`source-${materialGoodId(terms, r.output)}`),
      locationId,
      commodity: r.output,
      initialQuantity: terms.sources.initialQuantity,
      workMs: recipeWorkMs(terms, r.timeCostSeconds),
      energyCost: r.energyCost,
      satietyCost: r.satietyCost,
      capacity: terms.sources.capacity,
    }));
}
