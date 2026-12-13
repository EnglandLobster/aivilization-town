/**
 * firm-production-v1: a firm's work makes its goods. A work session at a firm may name one line of
 * the town's production table for the firm's trade; as the session's work is settled, each whole
 * `workMs` of it turns the recipe's inputs from the firm's stock into its outputs in the firm's
 * stock. A unit whose inputs the stock cannot supply is not made (the time is worked, the wage is
 * owed, nothing appears). Goods only move between the firm's own stock lines: no money moves.
 *
 * Live run 2: work paid wages and made nothing; 37 recipes had no way to run, so a mill, a farm and
 * a noodle shop could only sell off their opening stock.
 */
import { addInventory, removeInventory, type Inventory } from '@aivilization/economy';
import type { FirmProductionMade, FirmRecipe } from './residentLaborModel';

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** How many whole units the stock can supply inputs for. */
export function firmRecipeUnitsInStock(recipe: FirmRecipe, stock: Inventory): number {
  let units = Number.POSITIVE_INFINITY;
  for (const [good, per] of Object.entries(recipe.inputs))
    if (per > 0) units = Math.min(units, Math.floor(round((stock[good] ?? 0) / per)));
  return Number.isFinite(units) ? units : Number.MAX_SAFE_INTEGER;
}

/** What settling a session from `fromMs` to `toMs` of work makes, or undefined: nothing. */
export function firmProductionMade(
  recipe: FirmRecipe,
  stock: Inventory,
  fromMs: number,
  toMs: number,
  /** Optional unit cap from committed utility rationing (utility-network-v1). */
  maxUnits?: number,
): FirmProductionMade | undefined {
  const byTime = Math.floor(toMs / recipe.workMs) - Math.floor(fromMs / recipe.workMs);
  const uncapped = Math.min(byTime, firmRecipeUnitsInStock(recipe, stock));
  const units = maxUnits === undefined ? uncapped : Math.min(uncapped, Math.max(0, maxUnits));
  if (!(units > 0)) return undefined;
  const scaled = (table: Readonly<Record<string, number>>, cap?: Inventory) =>
    Object.fromEntries(
      Object.entries(table)
        .filter(([, per]) => per > 0)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([good, per]) => {
          const quantity = round(per * units);
          return [good, cap === undefined ? quantity : Math.min(quantity, cap[good] ?? 0)];
        }),
    );
  return {
    recipeId: recipe.id,
    units,
    consumed: scaled(recipe.inputs, stock),
    produced: scaled(recipe.outputs),
  };
}

/** The firm's stock after what a settlement made. */
export function applyFirmProductionMade(stock: Inventory, made: FirmProductionMade): Inventory {
  let next = stock;
  for (const [good, quantity] of Object.entries(made.consumed))
    next = removeInventory(next, good, quantity);
  for (const [good, quantity] of Object.entries(made.produced))
    next = addInventory(next, good, quantity);
  return next;
}

/** Structural check of a recipe as a session records it. */
export function assertFirmRecipe(recipe: FirmRecipe): void {
  const table = (t: unknown) =>
    t !== null &&
    typeof t === 'object' &&
    !Array.isArray(t) &&
    Object.values(t).every((n) => typeof n === 'number' && Number.isFinite(n) && n >= 0);
  if (
    typeof recipe.id !== 'string' ||
    !recipe.id ||
    typeof recipe.industryTag !== 'string' ||
    !table(recipe.inputs) ||
    !table(recipe.outputs) ||
    Object.keys(recipe.outputs).length === 0 ||
    !Number.isSafeInteger(recipe.workMs) ||
    recipe.workMs < 1
  )
    throw Error('invalid-firm-recipe');
}
