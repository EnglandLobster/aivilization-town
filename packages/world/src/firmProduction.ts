/**
 * firm-production-v1: a firm's work makes its goods. A work session at a firm may name one line of
 * the town's production table for the firm's trade; as the session's work is settled, each whole
 * `workMs` of it turns the recipe's inputs from the firm's stock into its outputs in the firm's
 * stock. A unit whose inputs the stock cannot supply is not made (the time is worked, the wage is
 * owed, nothing appears). Goods only move between the firm's own stock lines: no money moves.
 *
 * S1: when a recipe carries `inputRequirements` and the use-space policy is present, each input slot
 * is satisfied by any stock good whose profile meets its requirement (pinned seed recipes still
 * resolve to the same calibrated goods); the committed `consumed` table records what was actually
 * used. Replay/legacy calls without the policy fall back to the calibrated `inputs` table.
 */
import { addInventory, removeInventory, type Inventory } from '@aivilization/economy';
import { assertRequirement, type Requirement, type UseSpaceConfig } from '@aivilization/industry';
import { siteOfRecipe } from './construction';
import type { FirmProductionMade, FirmRecipe } from './residentLaborModel';
import { allocateRequirementsFromInventory } from './useSpace';

const round = (n: number) => Math.round(n * 1e6) / 1e6;

const scaled = (
  table: Readonly<Record<string, number>>,
  units: number,
  cap?: Inventory,
): Record<string, number> =>
  Object.fromEntries(
    Object.entries(table)
      .filter(([, per]) => per > 0)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([good, per]) => {
        const quantity = round(per * units);
        return [good, cap === undefined ? quantity : Math.min(quantity, cap[good] ?? 0)];
      }),
  );

/** Legacy good-name inputs: how many whole units the stock can supply inputs for. */
function legacyUnitsInStock(recipe: FirmRecipe, stock: Inventory): number {
  let units = Number.POSITIVE_INFINITY;
  for (const [good, per] of Object.entries(recipe.inputs))
    if (per > 0) units = Math.min(units, Math.floor(round((stock[good] ?? 0) / per)));
  return Number.isFinite(units) ? units : Number.MAX_SAFE_INTEGER;
}

function requirementsOf(recipe: FirmRecipe): readonly {
  readonly slotId: string;
  readonly requirement: Requirement;
}[] {
  return recipe.inputRequirements ?? [];
}

function allocateFor(
  requirements: readonly { readonly slotId: string; readonly requirement: Requirement }[],
  stock: Inventory,
  units: number,
  useSpace: UseSpaceConfig,
): ReturnType<typeof allocateRequirementsFromInventory> {
  return allocateRequirementsFromInventory({
    demands: requirements.map((entry) => ({
      demandId: entry.slotId,
      requirement: entry.requirement,
      multiplier: units,
    })),
    inventory: stock,
    terms: useSpace.terms,
  });
}

/** How many whole units the stock can supply inputs for. */
export function firmRecipeUnitsInStock(
  recipe: FirmRecipe,
  stock: Inventory,
  useSpace?: UseSpaceConfig,
): number {
  const requirements = requirementsOf(recipe);
  if (requirements.length === 0 || useSpace === undefined) return legacyUnitsInStock(recipe, stock);
  const pinned = requirements.every(
    (entry) => entry.requirement.preferredDefinitionId !== undefined,
  );
  if (pinned)
    return Math.min(
      ...requirements.map((entry) =>
        Math.floor(
          round(
            (stock[entry.requirement.preferredDefinitionId!] ?? 0) / entry.requirement.quantity,
          ),
        ),
      ),
    );
  let low = 0;
  let high = Math.max(
    0,
    ...Object.values(stock)
      .filter((quantity) => Number.isFinite(quantity) && quantity > 0)
      .map((quantity) => Math.floor(quantity)),
  );
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (allocateFor(requirements, stock, mid, useSpace).ok) low = mid;
    else high = mid - 1;
  }
  return low;
}

/** What settling a session from `fromMs` to `toMs` of work makes, or undefined: nothing. */
export function firmProductionMade(
  recipe: FirmRecipe,
  stock: Inventory,
  fromMs: number,
  toMs: number,
  /** Optional unit cap from committed utility rationing (utility-network-v1). */
  maxUnits?: number,
  /** S1 use-space policy; when absent, calibrated `inputs` are used (replay/legacy). */
  useSpace?: UseSpaceConfig,
): FirmProductionMade | undefined {
  const byTime = Math.floor(toMs / recipe.workMs) - Math.floor(fromMs / recipe.workMs);
  const requirements = requirementsOf(recipe);
  if (requirements.length > 0 && useSpace !== undefined) {
    const uncapped = Math.min(byTime, firmRecipeUnitsInStock(recipe, stock, useSpace));
    const units = maxUnits === undefined ? uncapped : Math.min(uncapped, Math.max(0, maxUnits));
    if (!(units > 0)) return undefined;
    const allocation = allocateFor(requirements, stock, units, useSpace);
    if (!allocation.ok) return undefined;
    return {
      recipeId: recipe.id,
      units,
      consumed: Object.fromEntries(
        Object.entries(allocation.goods).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
      produced: scaled(recipe.outputs, units),
    };
  }
  const uncapped = Math.min(byTime, legacyUnitsInStock(recipe, stock));
  const units = maxUnits === undefined ? uncapped : Math.min(uncapped, Math.max(0, maxUnits));
  if (!(units > 0)) return undefined;
  return {
    recipeId: recipe.id,
    units,
    consumed: scaled(recipe.inputs, units, stock),
    produced: scaled(recipe.outputs, units),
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
    (recipe.inputRequirements !== undefined && !Array.isArray(recipe.inputRequirements)) ||
    !table(recipe.outputs) ||
    // A building goes up where it stands; everything else ends in the firm's stock.
    (Object.keys(recipe.outputs).length === 0 && siteOfRecipe(recipe.id) === undefined) ||
    !Number.isSafeInteger(recipe.workMs) ||
    recipe.workMs < 1
  )
    throw Error('invalid-firm-recipe');
  if (recipe.inputRequirements === undefined) return;
  const slots = new Set<string>();
  for (const raw of recipe.inputRequirements as readonly unknown[]) {
    if (raw === null || typeof raw !== 'object') throw Error('invalid-firm-recipe');
    const entry = raw as { readonly slotId?: unknown; readonly requirement?: unknown };
    if (
      typeof entry.slotId !== 'string' ||
      !Object.hasOwn(recipe.inputs, entry.slotId) ||
      slots.has(entry.slotId)
    )
      throw Error('invalid-firm-recipe');
    slots.add(entry.slotId);
    try {
      assertRequirement(entry.requirement);
    } catch {
      throw Error('invalid-firm-recipe');
    }
  }
  if (slots.size !== Object.keys(recipe.inputs).length) throw Error('invalid-firm-recipe');
}
