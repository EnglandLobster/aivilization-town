export type Inventory = Readonly<Record<string, number>>;

/** Minimum meaningful inventory quantity; values at or below this dust floor snap strictly to 0. */
export const INVENTORY_ZERO_EPSILON = 1e-6;

const INVENTORY_PRECISION_FACTOR = 1e6;

/**
 * Normalize an inventory quantity at the write boundary: round to 6 decimals and snap floating-point
 * dust (`<= 1e-6`) strictly to `0` so residual keys are deleted instead of lingering in maps.
 */
export function normalizeInventoryQuantity(quantity: number): number {
  if (!Number.isFinite(quantity) || quantity <= INVENTORY_ZERO_EPSILON) return 0;
  const rounded = Math.round(quantity * INVENTORY_PRECISION_FACTOR) / INVENTORY_PRECISION_FACTOR;
  return rounded <= INVENTORY_ZERO_EPSILON ? 0 : rounded;
}

export function getInventoryQuantity(inventory: Inventory, itemName: string): number {
  return inventory[itemName] ?? 0;
}

export function addInventory(inventory: Inventory, itemName: string, quantity: number): Inventory {
  assertNonNegativeFinite(quantity, 'quantity');
  const nextQuantity = normalizeInventoryQuantity(
    getInventoryQuantity(inventory, itemName) + quantity,
  );
  if (nextQuantity === 0) {
    if (!Object.hasOwn(inventory, itemName)) return inventory;
    const nextInventory: Record<string, number> = { ...inventory };
    delete nextInventory[itemName];
    return nextInventory;
  }
  return {
    ...inventory,
    [itemName]: nextQuantity,
  };
}

export function removeInventory(
  inventory: Inventory,
  itemName: string,
  quantity: number,
): Inventory {
  assertNonNegativeFinite(quantity, 'quantity');
  const current = getInventoryQuantity(inventory, itemName);
  if (current < quantity) {
    throw new Error(`insufficient ${itemName}: required ${quantity}, available ${current}`);
  }
  const nextQuantity = normalizeInventoryQuantity(current - quantity);
  if (nextQuantity === 0) {
    const nextInventory: Record<string, number> = { ...inventory };
    delete nextInventory[itemName];
    return nextInventory;
  }
  return {
    ...inventory,
    [itemName]: nextQuantity,
  };
}

function assertNonNegativeFinite(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative finite number`);
  }
}
