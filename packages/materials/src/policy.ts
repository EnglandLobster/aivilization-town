import { RESOURCE_CONTROL_POLICY } from '@aivilization/authority';
import { assertMaterialsPolicy, type MaterialRecipe, type MaterialsPolicy } from './model';
/**
 * Limits bound concurrent work and live resources (open stocks, open batches); finished ones stay
 * readable without counting. They confer no physical capacity or property rights.
 */
/**
 * A town's scale for live material resources, from its definition: how many open stocks and open
 * production jobs the town holds at once. Without one, founding records the v0 caps below.
 */
export type MaterialsScale = { readonly maxStocks: number; readonly maxJobs: number };
/** Throws `invalid-materials-scale`. */
export function assertMaterialsScale(scale: MaterialsScale): void {
  if (
    typeof scale !== 'object' ||
    scale === null ||
    Array.isArray(scale) ||
    Object.keys(scale).length !== 2 ||
    ![scale.maxStocks, scale.maxJobs].every((n) => Number.isSafeInteger(n) && n > 0)
  )
    throw new Error('invalid-materials-scale');
}
export function createMaterialsPolicy(
  recipes: readonly MaterialRecipe[],
  /** The town's material caps (its definition's scale); absent: 2,000 stocks and 5,000 jobs. */
  scale?: MaterialsScale,
): MaterialsPolicy {
  if (scale !== undefined) assertMaterialsScale(scale);
  const p: MaterialsPolicy = {
    version: 'resident-materials-v2',
    control: RESOURCE_CONTROL_POLICY,
    maxStocksPerController: 20,
    maxStocks: scale?.maxStocks ?? 2000,
    maxJobsPerStock: 100,
    maxJobs: scale?.maxJobs ?? 5000,
    maxKinds: 64,
    maxQuantity: 1_000_000,
    maxBatch: 100,
    maxWorkers: 30,
    maxShiftMs: 8 * 3600000,
    settlementIntervalMs: 60000,
    recipes: structuredClone(recipes),
  };
  assertMaterialsPolicy(p);
  return p;
}
