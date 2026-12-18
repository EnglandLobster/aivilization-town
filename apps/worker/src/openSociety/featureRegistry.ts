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
import { W1_FEATURE_REGISTRY, type W1FeatureRegistration } from './w1FeatureRegistry';

/** One row in the wave-agnostic registry. */
export type FeatureRegistration = {
  readonly key: string;
  readonly wave: 'w1' | 'w2a' | 'w2b' | 'w3' | 'w4' | 'social-lab' | 'w5' | 'g2' | 'industry';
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
  'built-stock-v1',
  'life-course-v2',
  'skill-tiers-v2',
  'partnership-v1',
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
  w2a('journal-group-commit-v1', 'journal-group-commit-v1', 'journalPolicy', {
    skillPages: [],
  }),
] as const satisfies readonly FeatureRegistration[];

/** The W2b keys (RFC W2b §5; the escrow adjudicator went into cases at gen2). */
export const W2B_FEATURE_KEYS = [
  'public-statistics-v1',
  'society-report-v1',
  'hazard-physics-v1',
  'loss-facts-v1',
  'outside-insurance-v1',
  'attestations-v1',
  'condition-sources-v2',
  'scoped-visibility-v1',
  'research-trials-v1',
  'invention-registry-v1',
  'craft-mastery-v1',
  'knowledge-transfer-v1',
  'regenerating-stock-v1',
  'metered-access-v1',
  'contact-book-v1',
  'introductions-v1',
  'place-notices-v1',
  'encounter-recall-v1',
] as const;
export type W2bFeatureKey = (typeof W2B_FEATURE_KEYS)[number];

const w2b = (
  key: W2bFeatureKey,
  manifestParameter: string,
  options: {
    readonly catalogFragment?: string;
    readonly skillPages?: readonly string[];
    readonly dependsOn?: readonly string[];
  } = {},
): FeatureRegistration => ({
  key,
  wave: 'w2b',
  policyVersion: key,
  manifestParameter,
  projectionReducers: [],
  ...(options.catalogFragment === undefined ? {} : { catalogFragment: options.catalogFragment }),
  skillPages: options.skillPages ?? [],
  dependsOn: options.dependsOn ?? [],
  enabledByDefault: false,
});

/** Every W2b row, in RFC §5 order, all off. */
export const W2B_FEATURE_REGISTRY = [
  w2b('public-statistics-v1', 'w2b.statistics', { catalogFragment: 'publicStatistics' }),
  w2b('society-report-v1', 'w2b.societyReport', { catalogFragment: 'societyReport' }),
  w2b('hazard-physics-v1', 'w2b.hazard', {
    catalogFragment: 'hazardPhysics',
    dependsOn: ['built-stock-v1'],
  }),
  w2b('loss-facts-v1', 'w2b.loss', {
    catalogFragment: 'lossFacts',
    dependsOn: ['hazard-physics-v1', 'waste-stock-v1'],
  }),
  w2b('outside-insurance-v1', 'w2b.insurance', {
    catalogFragment: 'outsideInsurance',
    dependsOn: ['loss-facts-v1'],
  }),
  w2b('attestations-v1', 'w2b.attestations', { catalogFragment: 'attestations' }),
  // `resident-program-conditions-v1` is a W0 base policy, not a registry key, so this row depends
  // on no registry key; the founding check still requires the base policy to be present.
  w2b('condition-sources-v2', 'w2b.conditionSources', { catalogFragment: 'conditionSourcesV2' }),
  w2b('scoped-visibility-v1', 'w2b.visibility', { catalogFragment: 'scopedVisibility' }),
  w2b('research-trials-v1', 'w2b.research', {
    catalogFragment: 'researchTrials',
    dependsOn: ['attribute-space-v1', 'definition-audit-v3'],
  }),
  w2b('invention-registry-v1', 'w2b.invention', {
    catalogFragment: 'inventionRegistry',
    dependsOn: ['research-trials-v1'],
  }),
  w2b('craft-mastery-v1', 'w2b.mastery', {
    catalogFragment: 'craftMastery',
    dependsOn: ['skill-tiers-v2', 'attribute-space-v1'],
  }),
  w2b('knowledge-transfer-v1', 'w2b.transfer', {
    catalogFragment: 'knowledgeTransfer',
    dependsOn: ['invention-registry-v1'],
  }),
  w2b('regenerating-stock-v1', 'w2b.commons', {
    catalogFragment: 'regeneratingStock',
    dependsOn: ['land-tenure-v1', 'production-process-v2'],
  }),
  w2b('metered-access-v1', 'w2b.meteredAccess', {
    catalogFragment: 'meteredAccess',
    dependsOn: ['regenerating-stock-v1'],
  }),
  w2b('contact-book-v1', 'w2b.contacts', { catalogFragment: 'contactBook' }),
  w2b('introductions-v1', 'w2b.introductions', {
    catalogFragment: 'introductions',
    dependsOn: ['contact-book-v1'],
  }),
  w2b('place-notices-v1', 'w2b.notices', { catalogFragment: 'placeNotices' }),
  w2b('encounter-recall-v1', 'w2b.encounters', { catalogFragment: 'encounterRecall' }),
] as const satisfies readonly FeatureRegistration[];

/** The 20 W3 keys: W0 1, block Ⅰ 6, block Ⅱ 6, block Ⅲ 7 (RFC W3 §5). */
export const W3_FEATURE_KEYS = [
  'live-cadences-v1',
  'court-custody-v1',
  'insolvency-procedure-v2',
  'transferable-claims-v1',
  'constitution-grammar-v1',
  'public-debt-v1',
  'composite-invention-v1',
  'patents-v1',
  'franchise-v1',
  'development-permit-v1',
  'property-transfer-v1',
  'functional-districts-v1',
  'cross-district-transit-v1',
  'field-diffusion-v1',
  'private-carriage-v1',
  'migrant-labor-v1',
  'naturalization-v1',
  'subscriptions-v1',
] as const;
export type W3FeatureKey = (typeof W3_FEATURE_KEYS)[number];

const w3 = (
  key: W3FeatureKey,
  manifestParameter: string,
  options: {
    readonly catalogFragment?: string;
    readonly skillPages?: readonly string[];
    readonly dependsOn?: readonly string[];
  } = {},
): FeatureRegistration => ({
  key,
  wave: 'w3',
  policyVersion: key,
  manifestParameter,
  projectionReducers: [],
  ...(options.catalogFragment === undefined ? {} : { catalogFragment: options.catalogFragment }),
  skillPages: options.skillPages ?? [],
  dependsOn: options.dependsOn ?? [],
  enabledByDefault: false,
});

/** Every W3 row, in RFC §5 order, all off. */
const W3_FEATURE_REGISTRY = [
  w3('live-cadences-v1', 'w3.liveCadences', { catalogFragment: 'liveCadences' }),
  w3('court-custody-v1', 'w3.custody', { catalogFragment: 'courtCustody' }),
  w3('insolvency-procedure-v2', 'w3.insolvency', {
    catalogFragment: 'insolvencyProcedure',
    dependsOn: ['court-custody-v1', 'charter-kernel-v1'],
    skillPages: ['credit'],
  }),
  w3('transferable-claims-v1', 'w3.claims', { catalogFragment: 'transferableClaims' }),
  w3('constitution-grammar-v1', 'w3.constitution', {
    catalogFragment: 'constitutionGrammar',
    dependsOn: ['charter-kernel-v1'],
    skillPages: ['rules'],
  }),
  w3('public-debt-v1', 'w3.publicDebt', {
    catalogFragment: 'publicDebt',
    dependsOn: ['court-custody-v1'],
    skillPages: ['rules'],
  }),
  w3('composite-invention-v1', 'w3.composite', {
    catalogFragment: 'compositeInvention',
    dependsOn: ['invention-registry-v1', 'research-trials-v1'],
    skillPages: ['production'],
  }),
  w3('patents-v1', 'w3.patents', {
    catalogFragment: 'patents',
    dependsOn: ['invention-registry-v1'],
  }),
  w3('franchise-v1', 'w3.franchise', {
    catalogFragment: 'franchise',
    dependsOn: ['patents-v1'],
    skillPages: ['commerce'],
  }),
  w3('development-permit-v1', 'w3.permits', {
    catalogFragment: 'developmentPermit',
    dependsOn: ['built-stock-v1', 'land-tenure-v1'],
    skillPages: ['premises'],
  }),
  w3('property-transfer-v1', 'w3.property', {
    catalogFragment: 'propertyTransfer',
    dependsOn: ['land-tenure-v1', 'court-custody-v1'],
    skillPages: ['premises'],
  }),
  w3('functional-districts-v1', 'w3.districts', {
    catalogFragment: 'functionalDistricts',
    dependsOn: ['utility-network-v1'],
  }),
  w3('cross-district-transit-v1', 'w3.transit', {
    catalogFragment: 'crossDistrictTransit',
    dependsOn: ['functional-districts-v1'],
    skillPages: ['commute'],
  }),
  w3('field-diffusion-v1', 'w3.diffusion', {
    catalogFragment: 'fieldDiffusion',
    dependsOn: ['environment-field-v1'],
  }),
  w3('private-carriage-v1', 'w3.carriage', {
    catalogFragment: 'privateCarriage',
    dependsOn: ['household-durables-v1'],
    skillPages: ['commerce'],
  }),
  w3('migrant-labor-v1', 'w3.migrantLabor', {
    catalogFragment: 'migrantLabor',
    dependsOn: ['visitors-v1'],
  }),
  w3('naturalization-v1', 'w3.naturalization', {
    catalogFragment: 'naturalization',
    dependsOn: ['migrant-labor-v1'],
  }),
  w3('subscriptions-v1', 'w3.subscriptions', { catalogFragment: 'subscriptions' }),
] as const satisfies readonly FeatureRegistration[];

/** The W4 keys (RFC W4 §3; pledge enforcement and the insolvency switch left at gen2). */
export const W4_FEATURE_KEYS = [
  'local-commercial-bank-v1',
  'bank-liquidity-v1',
  'deposit-insurance-v1',
  'bank-resolution-v1',
  'tax-collection-v1',
  'tiered-public-services-v1',
  'multi-branch-enterprise-v1',
  'district-administration-v1',
  'heterogeneous-brain-v1',
  'scale-engine-v2',
] as const;
export type W4FeatureKey = (typeof W4_FEATURE_KEYS)[number];

/** The block that owns each W4 key (RFC W4 §8): the file-ownership matrix follows this column. */
export const W4_FEATURE_BLOCKS: Readonly<Record<W4FeatureKey, 'banking' | 'metro' | 'brain'>> = {
  'local-commercial-bank-v1': 'banking',
  'bank-liquidity-v1': 'banking',
  'deposit-insurance-v1': 'banking',
  'bank-resolution-v1': 'banking',
  'tax-collection-v1': 'metro',
  'tiered-public-services-v1': 'metro',
  'multi-branch-enterprise-v1': 'metro',
  'district-administration-v1': 'metro',
  'heterogeneous-brain-v1': 'brain',
  'scale-engine-v2': 'brain',
};

const w4 = (
  key: W4FeatureKey,
  manifestParameter: string,
  options: {
    readonly catalogFragment?: string;
    readonly skillPages?: readonly string[];
    readonly dependsOn?: readonly string[];
  } = {},
): FeatureRegistration => ({
  key,
  wave: 'w4',
  policyVersion: key,
  manifestParameter,
  projectionReducers: [],
  ...(options.catalogFragment === undefined ? {} : { catalogFragment: options.catalogFragment }),
  skillPages: options.skillPages ?? [],
  dependsOn: options.dependsOn ?? [],
  enabledByDefault: false,
});

/** Every W4 row, in RFC W4 §3 order, all off. Block Ⅲ's keys add no resident-facing fragment. */
export const W4_FEATURE_REGISTRY = [
  w4('local-commercial-bank-v1', 'w4.bank', {
    catalogFragment: 'localCommercialBank',
    dependsOn: ['charter-kernel-v1', 'court-custody-v1', 'live-cadences-v1'],
    skillPages: ['credit'],
  }),
  w4('bank-liquidity-v1', 'w4.liquidity', {
    catalogFragment: 'bankLiquidity',
    dependsOn: ['local-commercial-bank-v1'],
  }),
  w4('deposit-insurance-v1', 'w4.depositInsurance', {
    catalogFragment: 'depositInsurance',
    dependsOn: ['local-commercial-bank-v1'],
  }),
  w4('bank-resolution-v1', 'w4.bankResolution', {
    catalogFragment: 'bankResolution',
    dependsOn: ['local-commercial-bank-v1', 'insolvency-procedure-v2'],
  }),
  w4('tax-collection-v1', 'w4.tax', {
    catalogFragment: 'taxCollection',
    dependsOn: ['constitution-grammar-v1', 'live-cadences-v1'],
    skillPages: ['rules'],
  }),
  w4('tiered-public-services-v1', 'w4.publicServices', {
    catalogFragment: 'tieredPublicServices',
    dependsOn: ['presence-service-v2', 'functional-districts-v1'],
  }),
  w4('multi-branch-enterprise-v1', 'w4.branches', {
    catalogFragment: 'multiBranchEnterprise',
    dependsOn: ['private-carriage-v1', 'functional-districts-v1'],
    skillPages: ['enterprise'],
  }),
  w4('district-administration-v1', 'w4.districtAdmin', {
    catalogFragment: 'districtAdministration',
    dependsOn: ['constitution-grammar-v1', 'functional-districts-v1'],
    skillPages: ['rules'],
  }),
  w4('heterogeneous-brain-v1', 'w4.brainTiers', { dependsOn: ['interrupt-filter-v1'] }),
  w4('scale-engine-v2', 'w4.scaleEngine', { dependsOn: ['journal-group-commit-v1'] }),
] as const satisfies readonly FeatureRegistration[];

/**
 * The W5 keys (RFC W5 §3), block Ⅰ (federation and trade) then Ⅱ (migration and gazette) then Ⅲ
 * (engine and body input). The `wave` label is history only (D14). Definition parameters live under
 * `civ.*`, founding-time policies under `policy.*`.
 */
export const W5_FEATURE_KEYS = [
  'civilization-federation-v1',
  'inter-town-trade-v1',
  'bank-capital-distribution-v1',
  'inter-town-migration-v1',
  'town-gazette-v1',
  'scale-engine-v3',
  'body-input-v2',
] as const;
/** Additional W5-era key for the landed-price inter-town trade of the generation-2 preset. */
export const TRADE_V2_FEATURE_KEY = 'inter-town-trade-v2' as const;
export const ALL_W5_FEATURE_KEYS = [...W5_FEATURE_KEYS, TRADE_V2_FEATURE_KEY] as const;
export type W5FeatureKey = (typeof W5_FEATURE_KEYS)[number] | typeof TRADE_V2_FEATURE_KEY;

/** Which W5 block owns each key (RFC W5 §8): Ⅰ `trade`, Ⅱ `migration`, Ⅲ `engine`. */
export const W5_FEATURE_BLOCKS: Readonly<Record<W5FeatureKey, 'trade' | 'migration' | 'engine'>> = {
  'civilization-federation-v1': 'trade',
  'inter-town-trade-v1': 'trade',
  'inter-town-trade-v2': 'trade',
  'bank-capital-distribution-v1': 'trade',
  'inter-town-migration-v1': 'migration',
  'town-gazette-v1': 'migration',
  'scale-engine-v3': 'engine',
  'body-input-v2': 'engine',
};

const w5 = (
  key: W5FeatureKey,
  manifestParameter: string,
  dependsOn: readonly string[],
  skillPages: readonly string[] = [],
): FeatureRegistration => ({
  key,
  wave: 'w5',
  policyVersion: key,
  manifestParameter,
  projectionReducers: [],
  skillPages,
  dependsOn,
  enabledByDefault: false,
});

/** Every W5 row, in RFC W5 §3 order, all off. No row adds a catalog fragment or a static tool. */
export const W5_FEATURE_REGISTRY = [
  w5('civilization-federation-v1', 'civ.federation', ['live-cadences-v1']),
  w5('inter-town-trade-v1', 'civ.trade', ['civilization-federation-v1']),
  w5('inter-town-trade-v2', 'civ.trade', ['civilization-federation-v1']),
  w5('bank-capital-distribution-v1', 'policy.bankDistribution', ['local-commercial-bank-v1']),
  w5('inter-town-migration-v1', 'civ.migration', ['civilization-federation-v1']),
  w5('town-gazette-v1', 'civ.gazette', ['civilization-federation-v1', 'public-statistics-v1']),
  w5('scale-engine-v3', 'policy.scaleEngine', ['scale-engine-v2']),
  w5('body-input-v2', 'policy.body.inputTolerance', []),
] as const satisfies readonly FeatureRegistration[];

/**
 * The social-lab rows (Item 27): founding-time policies, not definition features. A town gets them
 * only from `init --appointments` / `--social-need` (default for `county-v3` and `metro-v4`), and
 * the manifest records each under `policy`. `--tiered-history` is never a profile default.
 */
export const SOCIAL_LAB_FEATURE_REGISTRY = [
  {
    key: 'appointments-v1',
    wave: 'social-lab',
    policyVersion: 'appointments-v1',
    manifestParameter: 'policy.appointments',
    projectionReducers: ['appointments'],
    catalogFragment: 'appointments',
    skillPages: [],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'social-need-v1',
    wave: 'social-lab',
    policyVersion: 'social-need-v1',
    manifestParameter: 'policy.socialNeed',
    projectionReducers: [],
    skillPages: [],
    dependsOn: [],
    enabledByDefault: false,
  },
  {
    key: 'tiered-history-v1',
    wave: 'social-lab',
    policyVersion: 'tiered-history-v1',
    manifestParameter: 'policy.tieredHistory',
    projectionReducers: ['tieredHistory'],
    skillPages: [],
    dependsOn: [],
    enabledByDefault: false,
  },
] as const satisfies readonly FeatureRegistration[];

/** The Industry S0 keys (design RFC §0/S0): versioned contracts, all off until their wiring step. */
export const INDUSTRY_FEATURE_KEYS = [
  'use-space-v1',
  'transformation-laws-v1',
  'product-registry-v1',
  'factory-lines-v1',
  'demand-calls-v1',
  'service-orders-v1',
] as const;
export type IndustryFeatureKey = (typeof INDUSTRY_FEATURE_KEYS)[number];

const industry = (
  key: IndustryFeatureKey,
  manifestParameter: string,
  options: {
    readonly catalogFragment?: string;
    readonly skillPages?: readonly string[];
    readonly dependsOn?: readonly string[];
  } = {},
): FeatureRegistration => ({
  key,
  wave: 'industry',
  policyVersion: key,
  manifestParameter,
  projectionReducers: [],
  ...(options.catalogFragment === undefined ? {} : { catalogFragment: options.catalogFragment }),
  skillPages: options.skillPages ?? [],
  dependsOn: options.dependsOn ?? [],
  enabledByDefault: false,
});

/** Every Industry S0 row, in contract order, all off until a later step wires the mechanism. */
export const INDUSTRY_FEATURE_REGISTRY = [
  industry('use-space-v1', 'industry.useSpace', {
    catalogFragment: 'useSpace',
    skillPages: ['production'],
  }),
  industry('transformation-laws-v1', 'industry.transformationLaws', {
    catalogFragment: 'transformationLaws',
    skillPages: ['production'],
    dependsOn: ['use-space-v1'],
  }),
  industry('product-registry-v1', 'industry.productRegistry', {
    catalogFragment: 'productRegistry',
    skillPages: ['production'],
    dependsOn: ['transformation-laws-v1'],
  }),
  industry('factory-lines-v1', 'industry.factoryLines', {
    catalogFragment: 'factoryLines',
    skillPages: ['production', 'enterprise'],
    dependsOn: [
      'transformation-laws-v1',
      'product-registry-v1',
      'production-process-v2',
      'premises-capacity-v2',
    ],
  }),
  industry('demand-calls-v1', 'industry.demandCalls', {
    catalogFragment: 'demandCalls',
    skillPages: ['commerce'],
    dependsOn: ['use-space-v1', 'product-registry-v1', 'agreements-v1'],
  }),
  industry('service-orders-v1', 'industry.serviceOrders', {
    catalogFragment: 'serviceOrders',
    skillPages: ['commerce', 'premises', 'production'],
    dependsOn: ['use-space-v1', 'agreements-v1'],
  }),
] as const satisfies readonly FeatureRegistration[];

/**
 * The generation-2 keys (owner decision 2026-12-12). A town enables them only at founding, from its
 * definition's `gen2` clauses (`g2FeatureSelection.ts`); the definition is the one switch, so a
 * generation-2 town carries the generation's contracts together.
 */
export const G2_FEATURE_KEYS = [
  'agreements-v1',
  'recurring-payments-v1',
  'market-calendar-v1',
  'town-rules-v1',
  'affordance-menu-v1',
  'habit-v2',
  'habit-v3',
  'human-units-v1',
  'overhearing-v1',
  'stakes-feed-v1',
  'opening-circumstances-v1',
  'stakes-v1',
  'resident-mood-v3',
  'wake-window-v1',
  'childhood-v1',
  'life-course-aging-v2',
  'resident-memory-v2',
  'gathering-v1',
  'resident-perception-v1',
  'life-scheduler-v1',
  'online-trade-v1',
  'resident-temperament-v1',
  'resident-intentions-v1',
  'renqing-customs-v1',
  'resident-associative-recall',
  'resident-experience-graph',
  'resident-spontaneous-recall',
] as const;
export type G2FeatureKey = (typeof G2_FEATURE_KEYS)[number];

const g2 = (
  key: G2FeatureKey,
  manifestParameter: string,
  dependsOn: readonly string[],
  projectionReducers: readonly string[] = [],
): FeatureRegistration => ({
  key,
  wave: 'g2',
  policyVersion: key,
  manifestParameter,
  projectionReducers,
  skillPages: [],
  dependsOn,
  enabledByDefault: false,
});

/** Every generation-2 row, all off until a `gen2` definition founds a town. */
export const G2_FEATURE_REGISTRY = [
  g2('agreements-v1', 'gen2.agreements', [], ['agreements']),
  g2('recurring-payments-v1', 'gen2.recurringPayments', ['agreements-v1']),
  g2('market-calendar-v1', 'gen2.marketCalendar', []),
  g2('town-rules-v1', 'gen2.townRules', []),
  g2('affordance-menu-v1', 'gen2.affordances', ['human-units-v1']),
  g2('habit-v2', 'gen2.habits', ['human-units-v1']),
  // habit-v3: supplier-scoped buy habits and immediate handback on an exception.
  g2('habit-v3', 'gen2.habits', ['habit-v2']),
  g2('human-units-v1', 'gen2.units', []),
  g2('overhearing-v1', 'gen2.overhearing', []),
  g2('stakes-feed-v1', 'gen2.stakesFeed', []),
  // Track ④, the experiment substrate: the opening's obligations are agreements-v1 obligations
  // that settle at their due instant; mood v3 reads the stakes the ledger folds.
  g2('opening-circumstances-v1', 'gen2.circumstances', ['agreements-v1']),
  g2('stakes-v1', 'gen2.stakes', []),
  g2('resident-mood-v3', 'gen2.mood', []),
  // The scheduler only: when the clock may move and who starts first, never what anyone may do.
  g2('wake-window-v1', 'gen2.scheduling', []),
  // How a child lives: fed by their guardian, a small mind, no work below the working age.
  g2('childhood-v1', 'gen2.childhood', []),
  // Age mortality from China's life table (annual probability by age, converted to a day).
  g2('life-course-aging-v2', 'gen2.aging', []),
  // Resident memory: scenario read-side, append-only remember/recall, sleep consolidation.
  g2('resident-memory-v2', 'gen2.memory', []),
  // Scheduled social activities (square dancing, walks) and small-stake card tables.
  g2('gathering-v1', 'gen2.activities', ['agreements-v1']),
  // Natural perception projection into context and dossier, bounded and permission-safe.
  g2('resident-perception-v1', 'gen2.perception', []),
  // Life-like scheduler: event merging, major interrupts, sleep protection, objective free wake.
  g2('life-scheduler-v1', 'gen2.lifeScheduler', []),
  // Online shopping, online selling and parcel stations (see gen2.onlineTrade).
  g2('online-trade-v1', 'gen2.onlineTrade', []),
  // Founding temperament: seed-derived natural-language tendencies beside objective identity.
  g2('resident-temperament-v1', 'gen2.temperament', []),
  // Multi-horizon intentions stored in the resident's own memory log with cue-based reminders.
  g2('resident-intentions-v1', 'gen2.intentions', ['resident-memory-v2']),
  // 人情往来与红白喜事: banquets on life occasions, invitations, catering orders and the favour ledger.
  g2('renqing-customs-v1', 'gen2.renqing', ['agreements-v1']),
  // Memory P1: default-off low-frequency voluntary associative recall over a rebuildable index.
  g2('resident-associative-recall', 'gen2.associativeRecall', ['resident-memory-v2']),
  // Memory architecture phase 1: private experience graph + extended active recall fields (L3).
  g2('resident-experience-graph', 'gen2.experienceGraph', ['resident-memory-v2']),
  // Spontaneous natural-wake surfacing (L1/L2); depends on the experience graph. Toggling it
  // never changes the resident prompt prefix or tool table.
  g2('resident-spontaneous-recall', 'gen2.spontaneousRecall', [
    'resident-memory-v2',
    'resident-experience-graph',
  ]),
] as const satisfies readonly FeatureRegistration[];

/** The W1 rows lifted into the wave-agnostic shape, in their original order. */
const GENERALIZED_W1_FEATURE_REGISTRY: readonly FeatureRegistration[] = W1_FEATURE_REGISTRY.map(
  (feature: W1FeatureRegistration) => ({
    key: feature.key,
    wave: 'w1',
    policyVersion: feature.policyVersion,
    manifestParameter: feature.manifestParameter,
    projectionReducers: feature.projectionReducers,
    ...(feature.catalogFragment === undefined ? {} : { catalogFragment: feature.catalogFragment }),
    skillPages: feature.skillPages,
    dependsOn: feature.dependsOn,
    enabledByDefault: false,
  }),
);

/** Every feature row, W1 first, then W2a, W2b, W3, W4, social-lab, W5 and g2. The order is stable. */
export const FEATURE_REGISTRY: readonly FeatureRegistration[] = [
  ...GENERALIZED_W1_FEATURE_REGISTRY,
  ...W2A_FEATURE_REGISTRY,
  ...W2B_FEATURE_REGISTRY,
  ...W3_FEATURE_REGISTRY,
  ...W4_FEATURE_REGISTRY,
  ...SOCIAL_LAB_FEATURE_REGISTRY,
  ...W5_FEATURE_REGISTRY,
  ...G2_FEATURE_REGISTRY,
  ...INDUSTRY_FEATURE_REGISTRY,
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
