/**
 * The open-society W1 feature registry (Wave 0 seam, RFC §5.2).
 *
 * One row per W1 write-side feature. A row declares the strategy key and version, the manifest
 * parameter it reads, the sub-projection reducers it registers, the catalog fragment it may add,
 * the Skill pages it adds and the features it depends on. Later tracks add clauses and behavior,
 * not rows and not edits to `manifest.ts`: a feature is enabled only when the town explicitly
 * turns it on and the manifest records the policy version.
 *
 * Every row is off by default. With every W1 switch off, no row contributes a tool, a Skill page,
 * a reducer or a manifest field, so the default town's catalog, Skill and manifest bytes stay at
 * the baseline pinned by `w1FeatureRegistry.test.ts`.
 */

export const W1_FEATURE_KEYS = [
  'production-process-v2',
  'premises-capacity-v2',
  'land-tenure-v1',
  'skill-tiers-v1',
  'standing-orders-v1',
  'secured-credit-v1',
  'outside-port-v3',
  'sector-tax-v1',
  'enterprise-pnl-v1',
  'household-ledger-v1',
] as const;
export type W1FeatureKey = (typeof W1_FEATURE_KEYS)[number];

export type W1FeatureRegistration = {
  readonly key: W1FeatureKey;
  /** The versioned policy the feature's mechanism runs. */
  readonly policyVersion: string;
  /** The town-definition path the feature's terms live under (`w1.*`). */
  readonly manifestParameter: string;
  /** Reducer keys the feature registers with the sub-projection registry. */
  readonly projectionReducers: readonly string[];
  /** The catalog fragment id the feature may contribute (empty when it adds no tool). */
  readonly catalogFragment?: string;
  /** Skill page names the feature may add (empty when it adds no page). */
  readonly skillPages: readonly string[];
  readonly dependsOn: readonly W1FeatureKey[];
  /** Wave 0 wires no feature: every row is off until a town explicitly enables it. */
  readonly enabledByDefault: false;
};

export const W1_FEATURE_REGISTRY = [
  {
    key: 'production-process-v2',
    policyVersion: 'production-process-v2',
    manifestParameter: 'w1.production',
    projectionReducers: ['processSessions', 'durableBatches', 'perishableBatches'],
    catalogFragment: 'productionProcess',
    skillPages: ['production'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'premises-capacity-v2',
    policyVersion: 'premises-capacity-v2',
    manifestParameter: 'w1.capacity',
    projectionReducers: ['facilityCapacity'],
    catalogFragment: 'premisesCapacity',
    skillPages: ['premises'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'land-tenure-v1',
    policyVersion: 'land-tenure-v1',
    manifestParameter: 'w1.land',
    projectionReducers: ['parcels', 'leases'],
    catalogFragment: 'landTenure',
    skillPages: ['premises'],
    dependsOn: ['premises-capacity-v2'],
    enabledByDefault: false,
  },
  {
    key: 'skill-tiers-v1',
    policyVersion: 'skill-tiers-v1',
    manifestParameter: 'w1.skills',
    projectionReducers: ['qualifications'],
    catalogFragment: 'skillTiers',
    skillPages: ['work'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'standing-orders-v1',
    policyVersion: 'standing-orders-v1',
    manifestParameter: 'w1.orders',
    projectionReducers: ['standingOrders'],
    catalogFragment: 'standingOrders',
    skillPages: ['commerce'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'secured-credit-v1',
    policyVersion: 'secured-credit-v1',
    manifestParameter: 'w1.credit',
    projectionReducers: ['pledges', 'bilateralLoans'],
    catalogFragment: 'securedCredit',
    skillPages: ['credit'],
    dependsOn: ['land-tenure-v1'],
    enabledByDefault: false,
  },
  {
    key: 'outside-port-v3',
    policyVersion: 'outside-port-v3',
    manifestParameter: 'w1.port',
    projectionReducers: ['portTrade'],
    catalogFragment: 'outsidePort',
    skillPages: ['commerce'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'sector-tax-v1',
    policyVersion: 'sector-tax-v1',
    manifestParameter: 'w1.sectorTax',
    projectionReducers: [],
    catalogFragment: 'sectorTax',
    skillPages: ['rules'],
    dependsOn: ['skill-tiers-v1'],
    enabledByDefault: false,
  },
  {
    key: 'enterprise-pnl-v1',
    policyVersion: 'enterprise-pnl-v1',
    manifestParameter: 'w1.reports',
    projectionReducers: ['enterprisePnl'],
    catalogFragment: 'reports',
    skillPages: ['enterprise'],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'household-ledger-v1',
    policyVersion: 'household-ledger-v1',
    manifestParameter: 'w1.reports',
    projectionReducers: ['householdLedger'],
    catalogFragment: 'householdLedger',
    skillPages: ['household'],
    dependsOn: [],
    enabledByDefault: false,
  },
] as const satisfies readonly W1FeatureRegistration[];

/** One row by key; a missing key is a programming error, not a runtime condition. */
export function w1Feature(key: W1FeatureKey): W1FeatureRegistration {
  const row = W1_FEATURE_REGISTRY.find((feature) => feature.key === key);
  if (row === undefined) throw new Error(`unknown-w1-feature:${key}`);
  return row;
}

/** Throws `invalid-w1-feature-registry:<detail>` when rows collide or a dependency is missing. */
export function assertW1FeatureRegistry(): void {
  const keys = new Set<string>();
  const policyKeys = new Set<string>();
  const reducerKeys = new Set<string>();
  const fragmentIds = new Set<string>();
  for (const feature of W1_FEATURE_REGISTRY) {
    if (keys.has(feature.key))
      throw new Error(`invalid-w1-feature-registry:duplicate:${feature.key}`);
    keys.add(feature.key);
    if (feature.policyVersion.trim() === '' || policyKeys.has(feature.policyVersion))
      throw new Error(`invalid-w1-feature-registry:policy:${feature.key}`);
    policyKeys.add(feature.policyVersion);
    if (feature.manifestParameter.trim() === '')
      throw new Error(`invalid-w1-feature-registry:manifest:${feature.key}`);
    for (const reducer of feature.projectionReducers) {
      if (reducerKeys.has(reducer))
        throw new Error(`invalid-w1-feature-registry:reducer:${reducer}`);
      reducerKeys.add(reducer);
    }
    if (feature.catalogFragment !== undefined) {
      if (fragmentIds.has(feature.catalogFragment))
        throw new Error(`invalid-w1-feature-registry:fragment:${feature.catalogFragment}`);
      fragmentIds.add(feature.catalogFragment);
    }
  }
  for (const feature of W1_FEATURE_REGISTRY)
    for (const dependency of feature.dependsOn) {
      if (!keys.has(dependency))
        throw new Error(
          `invalid-w1-feature-registry:missing-dependency:${feature.key}:${dependency}`,
        );
      if (dependency === feature.key)
        throw new Error(`invalid-w1-feature-registry:self-dependency:${feature.key}`);
    }
  // A dependency cycle would make enabling a row order-dependent.
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const visit = (key: W1FeatureKey): void => {
    if (visited.has(key)) return;
    if (visiting.has(key)) throw new Error(`invalid-w1-feature-registry:cycle:${key}`);
    visiting.add(key);
    for (const dependency of w1Feature(key).dependsOn) visit(dependency);
    visiting.delete(key);
    visited.add(key);
  };
  for (const feature of W1_FEATURE_REGISTRY) visit(feature.key);
}

/** The features a town explicitly enabled, in registry order. */
export function enabledW1Features(enabled: readonly W1FeatureKey[]): W1FeatureRegistration[] {
  const set = new Set(enabled);
  return W1_FEATURE_REGISTRY.filter((feature) => set.has(feature.key));
}
