/**
 * The golden-town v2 attribute slice (`attribute-space-v1`, W2a Track K).
 *
 * This is definition *data* for the 24-person scripted county: dimension bounds, the named goods
 * as points, the closed combination-law chain and the concave hedonic map. It lives in the worker
 * app because `world` and the domain packages must not name concrete goods (content-name scan).
 *
 * Evidence: scripted fixture data, not a live town and not a calibration result.
 */
import {
  assertAttributeSpaceTerms,
  assertHedonicPricing,
  type AttributeSpaceTerms,
  type HedonicPricing,
} from '@aivilization/economy';
import { assertCombinationLaw, type CombinationLaw } from '@aivilization/materials';
import type { AttributeAuditConsumerType } from '@aivilization/world';

export const COUNTY_V2_ATTRIBUTE_DEFINITION_VERSION = 'county-v2-attributes-v1' as const;

export type CountyV2AttributeDefinition = {
  readonly version: typeof COUNTY_V2_ATTRIBUTE_DEFINITION_VERSION;
  readonly definitionId: 'county-town-2024-v2';
  readonly attributeSpace: AttributeSpaceTerms;
  readonly hedonicPricing: HedonicPricing;
  readonly combinationLaws: readonly CombinationLaw[];
  /** Reference prices the no-arbitrage proof compares hedonic value against. */
  readonly inputPrices: Readonly<Record<string, number>>;
  readonly consumerTypes: readonly AttributeAuditConsumerType[];
  readonly independentDemandCommodities: readonly string[];
  readonly renewalDemand: Readonly<Record<string, number>>;
  /** The finite hidden-quality tiers the county uses. */
  readonly qualityTiers: number;
};

const attributeSpace: AttributeSpaceTerms = {
  version: 'attribute-space-v1',
  dimensions: [
    { id: 'mass', kind: 'extensive', min: 0, max: 12, unit: 'unit' },
    { id: 'nutrition', kind: 'intensive', min: 0, max: 1 },
    { id: 'freshness', kind: 'intensive', min: 0, max: 1 },
    { id: 'flavour', kind: 'intensive', min: 0, max: 1 },
    { id: 'quality', kind: 'intensive', min: 0, max: 1 },
  ],
  points: [
    {
      commodity: 'grain',
      coordinates: { mass: 10, nutrition: 0.55, freshness: 0.9, flavour: 0.2, quality: 0.5 },
    },
    {
      commodity: 'water',
      coordinates: { mass: 1, nutrition: 0, freshness: 1, flavour: 0, quality: 0.5 },
    },
    {
      commodity: 'flour',
      coordinates: { mass: 8, nutrition: 0.6, freshness: 0.75, flavour: 0.3, quality: 0.5 },
    },
    {
      commodity: 'noodles',
      coordinates: { mass: 6, nutrition: 0.7, freshness: 0.65, flavour: 0.55, quality: 0.5 },
    },
    {
      commodity: 'meal',
      coordinates: { mass: 5, nutrition: 0.8, freshness: 0.55, flavour: 0.85, quality: 0.5 },
    },
  ],
};

const hedonicPricing: HedonicPricing = {
  version: 'hedonic-pricing-v1',
  base: 2,
  terms: [
    { dimensionId: 'mass', weight: 1 },
    { dimensionId: 'nutrition', weight: 10 },
    { dimensionId: 'freshness', weight: 4 },
    { dimensionId: 'flavour', weight: 6 },
    { dimensionId: 'quality', weight: 2 },
  ],
  saturation: 12,
};

const laws: readonly CombinationLaw[] = [
  {
    version: 'combination-law-v1',
    lawId: 'mill-grain',
    outputCommodity: 'flour',
    primitives: [{ kind: 'weighted', inputIds: ['grain'], weights: [1] }],
    extensiveAttributeIds: ['mass'],
    intensiveAttributeIds: ['nutrition', 'freshness', 'flavour', 'quality'],
    technique: { knobId: 'mill-setting', value: 0.5, min: 0, max: 1 },
    hiddenParameterSlot: 'definition-seed-v1',
    masterySlot: 'tier-nominal-v1',
  },
  {
    version: 'combination-law-v1',
    lawId: 'cook-noodles',
    outputCommodity: 'noodles',
    primitives: [{ kind: 'weighted', inputIds: ['flour', 'water'], weights: [0.9, 0.1] }],
    extensiveAttributeIds: ['mass'],
    intensiveAttributeIds: ['nutrition', 'freshness', 'flavour', 'quality'],
    technique: { knobId: 'heat-setting', value: 0.5, min: 0, max: 1 },
    hiddenParameterSlot: 'definition-seed-v1',
    masterySlot: 'tier-nominal-v1',
  },
  {
    version: 'combination-law-v1',
    lawId: 'serve-meal',
    outputCommodity: 'meal',
    primitives: [
      { kind: 'weighted', inputIds: ['noodles'], weights: [1] },
      { kind: 'saturate', inputId: 'noodles', cap: 1, halfSaturation: 0.4 },
    ],
    extensiveAttributeIds: ['mass'],
    intensiveAttributeIds: ['nutrition', 'freshness', 'flavour', 'quality'],
    technique: { knobId: 'plating-setting', value: 0.5, min: 0, max: 1 },
    hiddenParameterSlot: 'definition-seed-v1',
    masterySlot: 'tier-nominal-v1',
  },
];

const inputPrices = {
  grain: 35,
  water: 10,
  flour: 45,
  noodles: 60,
  meal: 80,
} as const;

const consumerTypes: readonly AttributeAuditConsumerType[] = [
  { consumerTypeId: 'bulk-buyer', weights: { mass: 1, nutrition: 2 } },
  { consumerTypeId: 'gourmet', weights: { flavour: 5, freshness: 3 } },
  { consumerTypeId: 'family', weights: { nutrition: 4, freshness: 2, mass: 0.5 } },
];

/** The golden-town v2 attribute definition. Pure and deterministic. */
export function countyV2AttributeDefinition(): CountyV2AttributeDefinition {
  return {
    version: COUNTY_V2_ATTRIBUTE_DEFINITION_VERSION,
    definitionId: 'county-town-2024-v2',
    attributeSpace,
    hedonicPricing,
    combinationLaws: laws,
    inputPrices,
    consumerTypes,
    independentDemandCommodities: ['flour', 'noodles', 'meal'],
    renewalDemand: { grain: 1, water: 1, flour: 1, noodles: 1, meal: 1 },
    qualityTiers: 5,
  };
}

/** Validate the frozen clause shapes before a test or a town uses them. */
export function assertCountyV2AttributeDefinition(
  definition: CountyV2AttributeDefinition = countyV2AttributeDefinition(),
): void {
  assertAttributeSpaceTerms(definition.attributeSpace);
  assertHedonicPricing(definition.hedonicPricing);
  for (const law of definition.combinationLaws) assertCombinationLaw(law);
}

/** The proof input for the golden definition. */
export function countyV2AttributeAuditInput(
  definition: CountyV2AttributeDefinition = countyV2AttributeDefinition(),
) {
  return {
    attributeSpace: definition.attributeSpace,
    hedonicPricing: definition.hedonicPricing,
    combinationLaws: definition.combinationLaws,
    inputPrices: definition.inputPrices,
    consumerTypes: definition.consumerTypes,
    independentDemandCommodities: definition.independentDemandCommodities,
    renewalDemand: definition.renewalDemand,
  };
}
