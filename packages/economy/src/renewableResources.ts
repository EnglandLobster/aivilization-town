export type RenewableResourceDefinition = {
  readonly commodityName: string;
  readonly initialStock: number;
  readonly carryingCapacity: number;
  readonly regenerationPerCadence: number;
  readonly extractionPerOutputUnit: number;
};

/**
 * Versioned renewable-resource policy. The economy package owns the stock
 * arithmetic; persistence, regional ownership and cadence scheduling remain
 * world application concerns.
 */
export type RenewableResourcePolicy = {
  readonly policyVersion: string;
  readonly regenerationCadenceMs: number;
  readonly resources: readonly RenewableResourceDefinition[];
  readonly source?: string;
};

export function assertValidRenewableResourcePolicy(policy: RenewableResourcePolicy): void {
  if (policy.policyVersion.trim().length === 0) {
    throw new Error('renewable resource policyVersion must be non-empty');
  }
  if (!Number.isInteger(policy.regenerationCadenceMs) || policy.regenerationCadenceMs <= 0) {
    throw new Error('renewable resource regenerationCadenceMs must be a positive integer');
  }
  if (policy.resources.length === 0) {
    throw new Error('renewable resource policy must define at least one resource');
  }

  const commodityNames = new Set<string>();
  for (const resource of policy.resources) {
    if (resource.commodityName.trim().length === 0) {
      throw new Error('renewable resource commodityName must be non-empty');
    }
    if (commodityNames.has(resource.commodityName)) {
      throw new Error(`duplicate renewable resource ${resource.commodityName}`);
    }
    commodityNames.add(resource.commodityName);
    assertFiniteNonNegative(resource.initialStock, `${resource.commodityName} initialStock`);
    assertFinitePositive(resource.carryingCapacity, `${resource.commodityName} carryingCapacity`);
    if (resource.initialStock > resource.carryingCapacity) {
      throw new Error(`${resource.commodityName} initialStock must not exceed carryingCapacity`);
    }
    assertFiniteNonNegative(
      resource.regenerationPerCadence,
      `${resource.commodityName} regenerationPerCadence`,
    );
    assertFinitePositive(
      resource.extractionPerOutputUnit,
      `${resource.commodityName} extractionPerOutputUnit`,
    );
  }
}

function assertFiniteNonNegative(value: number, field: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${field} must be finite and non-negative`);
  }
}

function assertFinitePositive(value: number, field: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${field} must be finite and positive`);
  }
}
