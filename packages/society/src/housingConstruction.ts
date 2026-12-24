export type HousingConstructionInventory = Readonly<Record<string, number>>;

/**
 * Versioned supply-response rule for finite residential locations. The policy
 * deliberately models only physical capacity creation; ownership, rent and
 * developer finance remain separate future capabilities rather than being
 * guessed into this first construction slice.
 */
export type HousingConstructionPolicy = {
  readonly policyVersion: string;
  readonly minimumOccupancyRatio: number;
  readonly capacityPerProject: number;
  readonly maximumLocationCapacity: number;
  readonly inventoryCosts: HousingConstructionInventory;
  readonly builderSelection: 'lowest-agent-id-with-materials-per-partition';
  readonly locationSelection: 'lowest-capacity-then-id';
};

export function assertValidHousingConstructionPolicy(policy: HousingConstructionPolicy): void {
  if (typeof policy.policyVersion !== 'string' || policy.policyVersion.trim().length === 0) {
    throw new Error('housing construction policyVersion must not be empty');
  }
  if (
    !Number.isFinite(policy.minimumOccupancyRatio) ||
    policy.minimumOccupancyRatio < 0 ||
    policy.minimumOccupancyRatio > 1
  ) {
    throw new Error('housing construction minimumOccupancyRatio must be between 0 and 1');
  }
  if (!isPositiveInteger(policy.capacityPerProject)) {
    throw new Error('housing construction capacityPerProject must be a positive integer');
  }
  if (!isPositiveInteger(policy.maximumLocationCapacity)) {
    throw new Error('housing construction maximumLocationCapacity must be a positive integer');
  }
  const inventoryEntries = sortedEntries(policy.inventoryCosts);
  if (inventoryEntries.length === 0) {
    throw new Error('housing construction inventoryCosts must not be empty');
  }
  for (const [itemName, quantity] of inventoryEntries) {
    if (itemName.trim().length === 0) {
      throw new Error('housing construction inventory item name must not be empty');
    }
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error(
        `housing construction inventory cost for ${itemName} must be positive finite`,
      );
    }
  }
  if (policy.builderSelection !== 'lowest-agent-id-with-materials-per-partition') {
    throw new Error('unsupported housing construction builderSelection');
  }
  if (policy.locationSelection !== 'lowest-capacity-then-id') {
    throw new Error('unsupported housing construction locationSelection');
  }
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

function sortedEntries(record: HousingConstructionInventory): readonly [string, number][] {
  return Object.entries(record).sort(([left], [right]) => left.localeCompare(right));
}
