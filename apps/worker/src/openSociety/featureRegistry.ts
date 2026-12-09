/**
 * The generalized open-society feature registry (W2a.2 seam, RFC §5).
 *
 * W1's registry (`w1FeatureRegistry.ts`) stays byte-for-byte as it was: it is the source of the
 * `w1.*` rows and its own tests pin it. This module lifts those rows into one wave-agnostic shape
 * and adds every W2a key beside them, so a feature is one row regardless of the wave that introduced
 * it. Every row is off by default and adds no tool, Skill page, reducer or manifest field until a
 * town explicitly turns it on, which keeps a legacy town's bytes unchanged.
 *
 * One feature = one strategy key + one definition directory (`w2.*`) + one registration row. A
 * later track fills its row's behavior; it does not add a second registry.
 */
import {
  W1_FEATURE_REGISTRY,
  type W1FeatureKey,
  type W1FeatureRegistration,
} from './w1FeatureRegistry';

/** One row in the wave-agnostic registry. */
export type FeatureRegistration = {
  readonly key: string;
  readonly wave: 'w1' | 'w2a';
  readonly policyVersion: string;
  readonly manifestParameter: string;
  readonly projectionReducers: readonly string[];
  readonly catalogFragment?: string;
  readonly skillPages: readonly string[];
  readonly dependsOn: readonly string[];
  readonly enabledByDefault: false;
};

/** The 17 social W2a keys plus the one engine key (RFC §5: 18 in total). */
export const W2A_FEATURE_KEYS = [
  'attribute-space-v1',
  'definition-audit-v3',
  'charter-kernel-v1',
  'employment-directive-v1',
  'built-stock-v1',
  'life-course-v2',
  'skill-tiers-v2',
  'partnership-v1',
  'credit-guarantee-v1',
  'presence-service-v2',
  'household-durables-v1',
  'visitors-v1',
  'utility-network-v1',
  'waste-stock-v1',
  'environment-field-v1',
  'sector-tax-v2',
  'interrupt-filter-v1',
  'journal-group-commit-v1',
] as const;
export type W2aFeatureKey = (typeof W2A_FEATURE_KEYS)[number];

const w2a = (
  key: W2aFeatureKey,
  policyVersion: string,
  manifestParameter: string,
  options: {
    readonly projectionReducers?: readonly string[];
    readonly catalogFragment?: string;
    readonly skillPages?: readonly string[];
    readonly dependsOn?: readonly W2aFeatureKey[];
  } = {},
): FeatureRegistration => ({
  key,
  wave: 'w2a',
  policyVersion,
  manifestParameter,
  projectionReducers: options.projectionReducers ?? [],
  ...(options.catalogFragment === undefined ? {} : { catalogFragment: options.catalogFragment }),
  skillPages: options.skillPages ?? [],
  dependsOn: options.dependsOn ?? [],
  enabledByDefault: false,
});

/** Every W2a row, in RFC §5 order, all off. */
export const W2A_FEATURE_REGISTRY = [
  w2a('attribute-space-v1', 'attribute-space-v1', 'w2.attributeSpace', {
    projectionReducers: ['attributeBatches'],
    catalogFragment: 'attributeSpace',
    skillPages: ['production'],
  }),
  w2a('definition-audit-v3', 'definition-audit-v3', 'w2.auditGate', {
    dependsOn: ['attribute-space-v1'],
    skillPages: ['rules'],
  }),
  w2a('charter-kernel-v1', 'charter-kernel-v1', 'w2.charter', {
    projectionReducers: ['charterGrants'],
    catalogFragment: 'charterKernel',
    skillPages: ['enterprise'],
  }),
  w2a('employment-directive-v1', 'employment-directive-v1', 'w2.directiveScope', {
    projectionReducers: ['directives'],
    catalogFragment: 'employmentDirective',
    skillPages: ['work'],
    dependsOn: ['charter-kernel-v1'],
  }),
  w2a('built-stock-v1', 'built-stock-v1', 'w2.builtStock', {
    projectionReducers: ['builtStock'],
    catalogFragment: 'builtStock',
    skillPages: ['premises'],
  }),
  w2a('life-course-v2', 'life-course-v2', 'w2.lifeCourse', {
    projectionReducers: ['lifeCourse'],
    catalogFragment: 'lifeCourse',
    skillPages: ['family'],
  }),
  w2a('skill-tiers-v2', 'skill-tiers-v2', 'w2.skillTiers', {
    projectionReducers: ['fiveTierQualifications'],
    catalogFragment: 'skillTiersV2',
    skillPages: ['work'],
  }),
  w2a('partnership-v1', 'partnership-v1', 'w2.partnership', {
    projectionReducers: ['partnerships'],
    catalogFragment: 'partnership',
    skillPages: ['enterprise'],
    dependsOn: ['charter-kernel-v1'],
  }),
  w2a('credit-guarantee-v1', 'credit-guarantee-v1', 'w2.guarantee', {
    projectionReducers: ['guarantees'],
    catalogFragment: 'guarantee',
    skillPages: ['credit'],
  }),
  w2a('presence-service-v2', 'presence-service-v2', 'w2.presenceService', {
    projectionReducers: ['presenceReservations'],
    catalogFragment: 'presenceService',
    skillPages: ['commerce'],
    dependsOn: ['built-stock-v1'],
  }),
  w2a('household-durables-v1', 'household-durables-v1', 'w2.householdDurables', {
    projectionReducers: ['householdDurables'],
    catalogFragment: 'householdDurables',
    skillPages: ['household'],
    dependsOn: ['attribute-space-v1'],
  }),
  w2a('visitors-v1', 'visitors-v1', 'w2.visitors', {
    projectionReducers: ['visitors'],
    catalogFragment: 'visitors',
    skillPages: ['commerce'],
  }),
  w2a('utility-network-v1', 'utility-network-v1', 'w2.utilityNetwork', {
    projectionReducers: ['networkAssets', 'networkConnections', 'networkRationing'],
    catalogFragment: 'utilityNetwork',
    skillPages: ['premises'],
    dependsOn: ['built-stock-v1'],
  }),
  w2a('waste-stock-v1', 'waste-stock-v1', 'w2.wasteStock', {
    projectionReducers: ['wasteStocks'],
    catalogFragment: 'wasteStock',
    skillPages: ['premises'],
  }),
  w2a('environment-field-v1', 'environment-field-v1', 'w2.environmentField', {
    projectionReducers: ['environmentFields'],
    catalogFragment: 'environmentField',
    skillPages: ['premises'],
    dependsOn: ['waste-stock-v1'],
  }),
  w2a('sector-tax-v2', 'sector-tax-v2', 'w2.sectorTax', {
    projectionReducers: ['sectorSubsidies'],
    catalogFragment: 'sectorTaxV2',
    skillPages: ['rules'],
  }),
  w2a('interrupt-filter-v1', 'interrupt-filter-v1', 'w2.interruptFilter', {
    projectionReducers: ['interruptBatches'],
    catalogFragment: 'interruptFilter',
    skillPages: ['social'],
  }),
  w2a('journal-group-commit-v1', 'journal-group-commit-v1', 'journal.groupCommit', {
    skillPages: [],
  }),
] as const satisfies readonly FeatureRegistration[];

/** The W1 rows lifted into the wave-agnostic shape, in their original order. */
export const GENERALIZED_W1_FEATURE_REGISTRY: readonly FeatureRegistration[] =
  W1_FEATURE_REGISTRY.map((feature: W1FeatureRegistration) => ({
    key: feature.key,
    wave: 'w1',
    policyVersion: feature.policyVersion,
    manifestParameter: feature.manifestParameter,
    projectionReducers: feature.projectionReducers,
    ...(feature.catalogFragment === undefined ? {} : { catalogFragment: feature.catalogFragment }),
    skillPages: feature.skillPages,
    dependsOn: feature.dependsOn,
    enabledByDefault: false,
  }));

/** Every feature row, W1 first, then W2a. Registration order is stable. */
export const FEATURE_REGISTRY: readonly FeatureRegistration[] = [
  ...GENERALIZED_W1_FEATURE_REGISTRY,
  ...W2A_FEATURE_REGISTRY,
];

/** One row by key; a missing key is a programming error. */
export function featureRegistration(key: string): FeatureRegistration {
  const row = FEATURE_REGISTRY.find((feature) => feature.key === key);
  if (row === undefined) throw new Error(`unknown-feature:${key}`);
  return row;
}

/** The rows a town explicitly enabled, in registry order. */
export function enabledFeatures(enabled: readonly string[]): FeatureRegistration[] {
  const set = new Set(enabled);
  return FEATURE_REGISTRY.filter((feature) => set.has(feature.key));
}

/** Throws `invalid-feature-registry:<detail>` on duplicate keys, reducers, fragments or bad deps. */
export function assertFeatureRegistry(): void {
  const keys = new Set<string>();
  const policies = new Set<string>();
  const reducers = new Set<string>();
  const fragments = new Set<string>();
  for (const feature of FEATURE_REGISTRY) {
    if (feature.key.trim() === '' || keys.has(feature.key))
      throw new Error(`invalid-feature-registry:key:${feature.key}`);
    keys.add(feature.key);
    if (feature.policyVersion.trim() === '' || policies.has(feature.policyVersion))
      throw new Error(`invalid-feature-registry:policy:${feature.key}`);
    policies.add(feature.policyVersion);
    if (feature.manifestParameter.trim() === '')
      throw new Error(`invalid-feature-registry:manifest:${feature.key}`);
    for (const reducer of feature.projectionReducers) {
      if (reducers.has(reducer)) throw new Error(`invalid-feature-registry:reducer:${reducer}`);
      reducers.add(reducer);
    }
    if (feature.catalogFragment !== undefined) {
      if (fragments.has(feature.catalogFragment))
        throw new Error(`invalid-feature-registry:fragment:${feature.catalogFragment}`);
      fragments.add(feature.catalogFragment);
    }
    if (feature.enabledByDefault !== false)
      throw new Error(`invalid-feature-registry:default:${feature.key}`);
  }
  for (const feature of FEATURE_REGISTRY) {
    for (const dependency of feature.dependsOn) {
      if (!keys.has(dependency) || dependency === feature.key)
        throw new Error(`invalid-feature-registry:dependency:${feature.key}:${dependency}`);
    }
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string): void => {
    if (visited.has(key)) return;
    if (visiting.has(key)) throw new Error(`invalid-feature-registry:cycle:${key}`);
    visiting.add(key);
    for (const dependency of featureRegistration(key).dependsOn) visit(dependency);
    visiting.delete(key);
    visited.add(key);
  };
  for (const feature of FEATURE_REGISTRY) visit(feature.key);
}

/** The W1 keys as strings, for callers that share the generalized lookup. */
export const GENERALIZED_W1_FEATURE_KEYS: readonly W1FeatureKey[] = W1_FEATURE_REGISTRY.map(
  (feature) => feature.key,
);
