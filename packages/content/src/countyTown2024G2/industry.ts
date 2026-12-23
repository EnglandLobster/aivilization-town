/**
 * Generation-2 industry seed terms (`transformation-laws-v1` + S1 full use-space): one seed method
 * per closed family evaluated against the full `use-space.ts` seed profiles and policy.
 */
import type { IndustryTerms } from '@aivilization/world';
import type { DimensionRule, MethodSpec, Requirement, UseSpaceTerms } from '@aivilization/industry';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_G2_USE_SPACE } from './useSpace';

/** Kept as a named export for readers that still refer to the terms alone. */
export const G2_INDUSTRY_USE_SPACE: UseSpaceTerms = COUNTY_G2_USE_SPACE.terms;

const CORE_DIMENSIONS = [
  'mass',
  'energy',
  'nutrition',
  'warmth',
  'strength',
  'durability',
  'purity',
  'utility',
] as const;

const weightedRule = (
  dimensionId: string,
  slotIds: readonly string[],
  weights: readonly number[],
): DimensionRule => ({
  dimensionId,
  primitives: [{ kind: 'weighted', slotIds, weights }],
});

const weightedRules = (
  slotIds: readonly string[],
  weights: readonly number[],
  dimensions: readonly string[] = CORE_DIMENSIONS,
): DimensionRule[] => dimensions.map((dimensionId) => weightedRule(dimensionId, slotIds, weights));

/** What grows or is gathered is not the food that was put in to get it. */
const WITHOUT_FOOD = CORE_DIMENSIONS.filter((dimension) => dimension !== 'nutrition');

const requirement = (
  quantity: number,
  constraints: readonly { readonly dimensionId: string; readonly min: number }[],
): Requirement => ({ quantity, constraints });

const WORKPLACE = {
  semantics: 'time-slot',
  facilityKind: 'workplace',
  slots: 1,
} as const;

const SEED_METHODS: readonly MethodSpec[] = deepFreeze([
  {
    version: 'transformation-law-v1',
    methodId: 'seed-mix-blend-v1',
    family: 'mix',
    inputs: [
      {
        slotId: 'bulk',
        role: 'material',
        requirement: requirement(1, [{ dimensionId: 'mass', min: 0.1 }]),
      },
    ],
    parameters: [{ id: 'blend', min: 0, max: 1, defaultValue: 0.5 }],
    outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 1 },
    profileRules: [
      ...weightedRules(
        ['bulk'],
        [1],
        CORE_DIMENSIONS.filter((dimension) => dimension !== 'utility'),
      ),
      {
        dimensionId: 'utility',
        primitives: [
          { kind: 'weighted', slotIds: ['bulk'], weights: [1] },
          { kind: 'saturate', cap: 1, halfSaturation: 1 },
        ],
      },
    ],
    workRule: {
      baseMsPerBatch: 1_200_000,
      minWorkMs: 60_000,
      difficulty: { dimensionId: 'strength', minMultiplier: 0.9, maxMultiplier: 1.4 },
    },
    byproducts: [],
    toolRules: [],
    skillTier: 'general',
    capacityRequirement: WORKPLACE,
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-heat-roast-v1',
    family: 'heat',
    inputs: [
      {
        slotId: 'bulk',
        role: 'material',
        requirement: requirement(1, [{ dimensionId: 'mass', min: 0.1 }]),
      },
      {
        slotId: 'fuel',
        role: 'fuel',
        requirement: requirement(0.2, [{ dimensionId: 'energy', min: 0.5 }]),
      },
    ],
    parameters: [{ id: 'heat', min: 0, max: 1, defaultValue: 0.5 }],
    outputQuantity: { unitsPerBatch: 0.9, maxPerInputUnit: 1 },
    profileRules: [
      ...weightedRules(
        ['bulk'],
        [1],
        CORE_DIMENSIONS.filter((dimension) => dimension !== 'utility'),
      ),
      {
        dimensionId: 'utility',
        primitives: [
          { kind: 'weighted', slotIds: ['bulk'], weights: [1] },
          { kind: 'saturate', cap: 1, halfSaturation: 1 },
        ],
      },
    ],
    parameterEffects: [
      { parameterId: 'heat', dimensionId: 'utility', minMultiplier: 0.95, maxMultiplier: 1.05 },
    ],
    workRule: {
      baseMsPerBatch: 1_800_000,
      minWorkMs: 120_000,
      difficulty: { dimensionId: 'strength', minMultiplier: 0.9, maxMultiplier: 1.4 },
    },
    energyRule: { requiredPerBatch: 0.05, efficiencyBps: 8_000 },
    byproducts: [],
    toolRules: [
      {
        dimensionId: 'cap.heat',
        minCapability: 0.2,
        maxTimeSavingBps: 1_500,
        wearPerBatch: 0.0008,
      },
    ],
    skillTier: 'skilled',
    capacityRequirement: WORKPLACE,
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-cut-mill-v1',
    family: 'cut',
    inputs: [
      {
        slotId: 'bulk',
        role: 'material',
        requirement: requirement(1.2, [{ dimensionId: 'mass', min: 0.1 }]),
      },
    ],
    parameters: [],
    outputQuantity: { unitsPerBatch: 0.8, maxPerInputUnit: 1 },
    profileRules: [
      ...weightedRules(
        ['bulk'],
        [1],
        CORE_DIMENSIONS.filter((dimension) => dimension !== 'purity'),
      ),
      weightedRule('purity', ['bulk'], [1.1]),
    ],
    workRule: { baseMsPerBatch: 1_200_000, minWorkMs: 60_000 },
    byproducts: [
      {
        byproductId: '碎料',
        quantityPerBatch: 0.15,
        profileRules: [
          weightedRule('mass', ['bulk'], [0.9]),
          weightedRule('energy', ['bulk'], [0.1]),
        ],
      },
    ],
    toolRules: [
      { dimensionId: 'cap.cut', minCapability: 0.4, maxTimeSavingBps: 2_000, wearPerBatch: 0.02 },
    ],
    skillTier: 'skilled',
    capacityRequirement: WORKPLACE,
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-assemble-join-v1',
    family: 'assemble',
    inputs: [
      {
        slotId: 'frame',
        role: 'material',
        requirement: requirement(0.6, [{ dimensionId: 'mass', min: 0.1 }]),
      },
      {
        slotId: 'part',
        role: 'material',
        requirement: requirement(0.4, [{ dimensionId: 'mass', min: 0.05 }]),
      },
    ],
    parameters: [{ id: 'fit', min: 0, max: 1, defaultValue: 0.5 }],
    outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 1 },
    profileRules: [
      ...weightedRules(['frame', 'part'], [0.6, 0.4]),
      ...weightedRules(
        ['frame', 'part'],
        [0.6, 0.4],
        ['cap.mix', 'cap.heat', 'cap.cut', 'cap.assemble', 'cap.refine', 'cap.grow', 'cap.extract'],
      ),
    ],
    parameterEffects: [
      { parameterId: 'fit', dimensionId: 'strength', minMultiplier: 0.95, maxMultiplier: 1.05 },
    ],
    workRule: {
      baseMsPerBatch: 2_400_000,
      minWorkMs: 120_000,
      difficulty: { dimensionId: 'strength', minMultiplier: 0.9, maxMultiplier: 1.5 },
    },
    byproducts: [],
    toolRules: [
      {
        dimensionId: 'cap.assemble',
        minCapability: 0.4,
        maxTimeSavingBps: 2_500,
        wearPerBatch: 0.02,
      },
    ],
    skillTier: 'skilled',
    capacityRequirement: WORKPLACE,
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-refine-separate-v1',
    family: 'refine',
    inputs: [
      {
        slotId: 'bulk',
        role: 'material',
        requirement: requirement(2, [{ dimensionId: 'mass', min: 0.1 }]),
      },
    ],
    parameters: [],
    outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 0.5 },
    profileRules: [
      weightedRule('mass', ['bulk'], [0.75]),
      weightedRule('energy', ['bulk'], [0.75]),
      weightedRule('nutrition', ['bulk'], [1]),
      weightedRule('warmth', ['bulk'], [1]),
      weightedRule('strength', ['bulk'], [1]),
      weightedRule('durability', ['bulk'], [1]),
      weightedRule('purity', ['bulk'], [1.4]),
      weightedRule('utility', ['bulk'], [1]),
    ],
    workRule: {
      baseMsPerBatch: 1_800_000,
      minWorkMs: 120_000,
      difficulty: { dimensionId: 'purity', minMultiplier: 0.9, maxMultiplier: 1.4 },
    },
    byproducts: [
      {
        byproductId: '余渣',
        quantityPerBatch: 0.5,
        profileRules: [
          weightedRule('mass', ['bulk'], [0.5]),
          weightedRule('energy', ['bulk'], [0.1]),
        ],
      },
    ],
    toolRules: [
      {
        dimensionId: 'cap.refine',
        minCapability: 0.3,
        maxTimeSavingBps: 1_500,
        wearPerBatch: 0.03,
      },
    ],
    skillTier: 'skilled',
    capacityRequirement: WORKPLACE,
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-grow-crop-v1',
    family: 'grow',
    inputs: [
      {
        slotId: 'seed',
        role: 'material',
        requirement: requirement(0.1, [{ dimensionId: 'mass', min: 0.01 }]),
      },
    ],
    parameters: [],
    outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 10 },
    profileRules: weightedRules(['seed'], [1], WITHOUT_FOOD),
    workRule: { baseMsPerBatch: 3_600_000, minWorkMs: 600_000 },
    durationRule: { durationMsPerBatch: 8 * 3_600_000 },
    byproducts: [],
    toolRules: [],
    skillTier: 'general',
    capacityRequirement: {
      semantics: 'area-season',
      facilityKind: 'field',
      areaSqm: 100,
      seasons: ['spring', 'summer', 'autumn', 'winter'],
    },
  },
  {
    version: 'transformation-law-v1',
    methodId: 'seed-extract-gather-v1',
    family: 'extract',
    inputs: [
      {
        slotId: 'auxiliary',
        role: 'auxiliary',
        requirement: requirement(0.1, [{ dimensionId: 'mass', min: 0.05 }]),
      },
    ],
    parameters: [],
    outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 10 },
    profileRules: weightedRules(['auxiliary'], [1], WITHOUT_FOOD),
    workRule: { baseMsPerBatch: 1_800_000, minWorkMs: 120_000 },
    byproducts: [],
    toolRules: [],
    skillTier: 'general',
    capacityRequirement: { semantics: 'time-slot', facilityKind: 'wild', slots: 1 },
  },
]);

export const G2_INDUSTRY_TERMS: IndustryTerms = deepFreeze({
  version: 'industry-terms-v1',
  useSpace: COUNTY_G2_USE_SPACE.terms,
  useSpacePolicy: COUNTY_G2_USE_SPACE.policy,
  methods: SEED_METHODS,
  policy: {
    version: 'transformation-policy-v1',
    maxDepth: 8,
    home: { trade: 'catering', equipment: { 'cap.heat': 0.2, 'cap.cut': 0.4 }, mains: '电' },
  },
});
