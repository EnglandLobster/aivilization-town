/**
 * Generation-2 industry seed terms (`transformation-laws-v1`): a coarse use-space mapped from the
 * county catalog and one seed method per closed family. S1 replaces the coarse seed map with the
 * full use-space content; S2 evaluates the same frozen contract against this map so trials work
 * even before the content mapping lands.
 */
import type { IndustryTerms } from '@aivilization/world';
import type {
  DimensionRule,
  MethodSpec,
  Requirement,
  UseDimension,
  UsePoint,
  UseSpaceTerms,
} from '@aivilization/industry';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_ATTRIBUTE_SPACE } from '../countyTown2024V2';

export const G2_INDUSTRY_USE_DIMENSIONS: readonly UseDimension[] = deepFreeze([
  { id: 'mass', kind: 'extensive', category: 'material', min: 0, max: 12, unit: 'kg' },
  { id: 'energy', kind: 'extensive', category: 'material', min: 0, max: 12, unit: 'MJ' },
  { id: 'nutrition', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'warmth', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'strength', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'durability', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'purity', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'utility', kind: 'intensive', category: 'use', min: 0, max: 1 },
  { id: 'cap.mix', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.heat', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.cut', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.assemble', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.refine', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.grow', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  { id: 'cap.extract', kind: 'intensive', category: 'capability', min: 0, max: 1 },
]);

const ENERGY_DENSITY: Readonly<Record<string, number>> = {
  柴油: 8,
  电: 4,
  原木: 1,
  棉花: 0.3,
  茶叶: 0.4,
  白酒: 0.5,
  包装耗材: 0.2,
  稻谷: 0.2,
  小麦: 0.2,
  大豆: 0.3,
  蔬菜: 0.1,
  生猪: 0.2,
};

const CAPABILITIES: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  工具: {
    'cap.mix': 0.5,
    'cap.heat': 0.4,
    'cap.cut': 0.6,
    'cap.assemble': 0.7,
    'cap.refine': 0.4,
    'cap.grow': 0.3,
    'cap.extract': 0.5,
  },
  家电: { 'cap.heat': 0.5, 'cap.refine': 0.3 },
  家具: { 'cap.assemble': 0.3 },
};

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

function coarsePoint(point: (typeof COUNTY_V2_ATTRIBUTE_SPACE.points)[number]): UsePoint {
  const c = point.coordinates;
  const mass = c['mass'] ?? 0;
  const density = ENERGY_DENSITY[point.commodity] ?? 0.05;
  const energy = point.commodity === '电' ? (ENERGY_DENSITY['电'] ?? 4) : mass * density;
  const capabilities = CAPABILITIES[point.commodity] ?? {};
  return {
    definitionId: point.commodity,
    coordinates: {
      mass: Math.min(12, Math.max(0, mass)),
      energy: Math.min(12, Math.max(0, energy)),
      nutrition: clamp01(c['nutrition'] ?? 0),
      warmth: clamp01(c['comfort'] ?? 0),
      strength: clamp01(c['strength'] ?? 0),
      durability: clamp01(c['durability'] ?? 0),
      purity: clamp01(c['purity'] ?? 0),
      utility: clamp01(
        ((c['quality'] ?? 0) + (c['flavour'] ?? 0) + (c['comfort'] ?? 0) + (c['duration'] ?? 0)) /
          4,
      ),
      'cap.mix': capabilities['cap.mix'] ?? 0,
      'cap.heat': capabilities['cap.heat'] ?? 0,
      'cap.cut': capabilities['cap.cut'] ?? 0,
      'cap.assemble': capabilities['cap.assemble'] ?? 0,
      'cap.refine': capabilities['cap.refine'] ?? 0,
      'cap.grow': capabilities['cap.grow'] ?? 0,
      'cap.extract': capabilities['cap.extract'] ?? 0,
    },
  };
}

export const G2_INDUSTRY_USE_SPACE: UseSpaceTerms = deepFreeze({
  version: 'attribute-space-v2',
  dimensions: G2_INDUSTRY_USE_DIMENSIONS,
  points: COUNTY_V2_ATTRIBUTE_SPACE.points.map(coarsePoint),
});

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
    byproducts: [
      {
        byproductId: 'ash',
        quantityPerBatch: 0.05,
        profileRules: [
          weightedRule('mass', ['fuel'], [0.5]),
          weightedRule('energy', ['fuel'], [0.1]),
        ],
      },
    ],
    toolRules: [
      { dimensionId: 'cap.heat', minCapability: 0.3, maxTimeSavingBps: 1_500, wearPerBatch: 0.02 },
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
        byproductId: 'bran',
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
    profileRules: weightedRules(['frame', 'part'], [0.6, 0.4]),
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
        byproductId: 'residue',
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
    profileRules: weightedRules(['seed'], [1]),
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
    profileRules: weightedRules(['auxiliary'], [1]),
    workRule: { baseMsPerBatch: 1_800_000, minWorkMs: 120_000 },
    byproducts: [],
    toolRules: [],
    skillTier: 'general',
    capacityRequirement: { semantics: 'time-slot', facilityKind: 'wild', slots: 1 },
  },
]);

export const G2_INDUSTRY_TERMS: IndustryTerms = deepFreeze({
  version: 'industry-terms-v1',
  useSpace: G2_INDUSTRY_USE_SPACE,
  methods: SEED_METHODS,
  policy: { version: 'transformation-policy-v1', maxDepth: 8 },
});
