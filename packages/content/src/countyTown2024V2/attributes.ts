/**
 * `county-town-2024-v2` attribute space and combination laws (`attribute-space-v1`).
 *
 * Every traded good is a named point in a bounded ten-dimension space: one extensive dimension
 * (mass) and nine intensive ones. The laws are drawn from the closed, monotone, bounded family the
 * v3 audit can prove over its whole reachable setting set; each carries a technique knob, the
 * local-hidden-parameter slot and the mastery slot frozen in Wave 0. Prices are the v2 wholesale
 * prices, and they are chosen above each point's hedonic value, so no input is underpriced and no
 * single step is profitable (T1); a convex weighted step can never raise the output above the most
 * valuable input, so the proof is structural rather than sampled.
 *
 * Data only. The evaluation, pricing and proofs live in the domain packages and `world`.
 */
import type { AttributeSpaceTerms, HedonicPricing } from '@aivilization/economy';
import { deepFreeze } from '../deepFreeze';
import { COUNTY_V2_GOOD_SPECS } from './catalog';

type Coordinates = readonly [
  mass: number,
  nutrition: number,
  freshness: number,
  flavour: number,
  quality: number,
  strength: number,
  purity: number,
  durability: number,
  comfort: number,
  duration: number,
];

const DIMENSIONS = [
  { id: 'mass', kind: 'extensive' as const, min: 0, max: 12, unit: 'unit' },
  { id: 'nutrition', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'freshness', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'flavour', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'quality', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'strength', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'purity', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'durability', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'comfort', kind: 'intensive' as const, min: 0, max: 1 },
  { id: 'duration', kind: 'intensive' as const, min: 0, max: 1 },
];

/**
 * The named point of every traded good. The coordinates are a per-unit reading of the good; a
 * combination law composes them with a weighted primitive, so a step is always a convex mix of its
 * inputs and its hedonic value can never exceed the most valuable input.
 */
const COORDINATES: Readonly<Record<string, Coordinates>> = deepFreeze({
  稻谷: [1, 0.3, 0.6, 0.1, 0.35, 0, 0, 0, 0, 0],
  小麦: [1, 0.32, 0.55, 0.12, 0.38, 0, 0, 0, 0, 0],
  蔬菜: [1, 0.45, 0.85, 0.25, 0.45, 0, 0, 0, 0, 0],
  大豆: [1, 0.5, 0.5, 0.1, 0.4, 0, 0, 0, 0, 0],
  生猪: [1, 0.55, 0.35, 0.3, 0.4, 0, 0, 0, 0, 0],
  鸡蛋: [1, 0.6, 0.55, 0.25, 0.45, 0, 0, 0, 0, 0],
  大米: [1, 0.58, 0.15, 0.15, 0.5, 0, 0, 0, 0, 0],
  面粉: [1, 0.55, 0.2, 0.2, 0.5, 0, 0, 0, 0, 0],
  挂面: [1, 0.58, 0.5, 0.3, 0.55, 0, 0, 0, 0, 0],
  食用油: [0.9, 0.7, 0.2, 0.25, 0.55, 0, 0, 0, 0, 0],
  豆腐: [1, 0.5, 0.45, 0.3, 0.5, 0, 0, 0, 0, 0],
  猪肉: [1, 0.62, 0.4, 0.55, 0.55, 0, 0, 0, 0, 0],
  熟食: [0.8, 0.65, 0.55, 0.75, 0.6, 0, 0, 0, 0, 0],
  一碗面: [0.8, 0.6, 0.65, 0.8, 0.6, 0, 0, 0, 0, 0],
  一桌菜: [2.5, 0.7, 0.6, 0.9, 0.65, 0, 0, 0, 0, 0],
  原木: [1, 0, 0, 0, 0.4, 0.65, 0.55, 0.7, 0, 0],
  砂石: [1, 0, 0, 0, 0.3, 0.55, 0.45, 0.8, 0, 0],
  黏土: [1, 0, 0, 0, 0.25, 0.3, 0.4, 0.7, 0, 0],
  板材: [1, 0, 0, 0, 0.45, 0.7, 0.6, 0.7, 0, 0],
  砖: [1, 0, 0, 0, 0.45, 0.75, 0.6, 0.85, 0, 0],
  水泥: [1, 0, 0, 0, 0.5, 0.7, 0.55, 0.8, 0, 0],
  修缮耗材: [0.5, 0, 0, 0, 0.45, 0.6, 0.6, 0.75, 0, 0],
  家具: [3, 0, 0, 0.15, 0.6, 0.65, 0.65, 0.75, 0.8, 0.8],
  日用品: [0.3, 0, 0, 0, 0.5, 0.35, 0.6, 0.4, 0.55, 0.5],
  药品: [0.1, 0.1, 0, 0, 0.65, 0.1, 0.8, 0.3, 0.4, 0],
  工具: [1, 0, 0, 0, 0.55, 0.85, 0.7, 0.8, 0.3, 0.7],
  化肥: [1, 0, 0, 0, 0.4, 0.2, 0.75, 0.6, 0, 0],
  种子: [0.2, 0.15, 0.2, 0, 0.4, 0.1, 0.6, 0.3, 0, 0],
  饲料: [1, 0.2, 0.1, 0.05, 0.4, 0, 0.5, 0.2, 0, 0],
  柴油: [0.8, 0, 0, 0, 0.35, 0.2, 0.5, 0.4, 0, 0],
  水: [1, 0.1, 0.8, 0, 0.3, 0, 0.6, 0, 0.2, 0],
  电: [0, 0, 0, 0, 0, 0, 0.1, 0, 0, 0],
  包装耗材: [0.2, 0, 0, 0, 0.35, 0.3, 0.5, 0.3, 0, 0],
  运输服务: [0, 0, 0, 0, 0.15, 0, 0, 0, 0.1, 0],
  店铺租金: [0, 0, 0, 0, 0.45, 0, 0.3, 0.3, 0.6, 0.6],
  棉花: [1, 0, 0, 0.05, 0.4, 0.6, 0.5, 0.55, 0.3, 0],
  棉布: [0.4, 0, 0, 0.05, 0.5, 0.45, 0.55, 0.6, 0.5, 0.3],
  成衣: [0.6, 0, 0, 0.2, 0.65, 0.45, 0.55, 0.65, 0.85, 0.7],
  鞋: [0.9, 0, 0, 0.15, 0.65, 0.6, 0.55, 0.75, 0.85, 0.8],
  日化用品: [0.5, 0, 0, 0.1, 0.6, 0.1, 0.75, 0.35, 0.55, 0.4],
  钢材: [1, 0, 0, 0, 0.55, 0.9, 0.75, 0.8, 0, 0],
  五金件: [0.8, 0, 0, 0, 0.55, 0.8, 0.65, 0.75, 0, 0],
  家电: [10, 0, 0, 0, 0.7, 0.55, 0.7, 0.8, 0.85, 0.9],
  修理服务: [0, 0, 0, 0, 0.6, 0.2, 0.4, 0.5, 0.65, 0.4],
  茶水: [0.3, 0.1, 0.7, 0.55, 0.5, 0, 0, 0, 0.6, 0.3],
  酒水: [0.3, 0.05, 0.4, 0.45, 0.5, 0, 0.4, 0, 0.55, 0.4],
  住宿: [0, 0, 0.4, 0.2, 0.6, 0, 0, 0, 0.9, 0.9],
  理发: [0, 0, 0, 0.1, 0.6, 0, 0, 0, 0.7, 0.5],
  职教课时: [0, 0, 0, 0, 0.7, 0, 0.3, 0.4, 0.6, 0.8],
  球馆时段: [0, 0, 0, 0, 0.6, 0.2, 0.3, 0.3, 0.85, 0.7],
  茶叶: [0.8, 0.15, 0.7, 0.6, 0.55, 0, 0.6, 0.4, 0.4, 0.2],
  白酒: [0.9, 0, 0.3, 0.3, 0.5, 0, 0.65, 0.2, 0.45, 0.3],
  外部工业品: [5, 0, 0, 0, 0.7, 0.4, 0.6, 0.8, 0.8, 0.8],
  外部服务: [0, 0, 0, 0, 0.6, 0, 0.4, 0.3, 0.6, 0.5],
  垃圾: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

const DIMENSION_IDS = DIMENSIONS.map((dimension) => dimension.id);

export const COUNTY_V2_ATTRIBUTE_SPACE: AttributeSpaceTerms = deepFreeze({
  version: 'attribute-space-v1',
  dimensions: DIMENSIONS,
  points: COUNTY_V2_GOOD_SPECS.map((spec) => {
    const coordinates = COORDINATES[spec.name];
    if (coordinates === undefined) throw new Error(`county-v2-point-missing:${spec.name}`);
    return {
      commodity: spec.name,
      coordinates: Object.fromEntries(
        DIMENSION_IDS.map((dimensionId, index) => [dimensionId, coordinates[index]!]),
      ),
      qualityTier: 3,
    };
  }),
});

export const COUNTY_V2_HEDONIC_PRICING: HedonicPricing = deepFreeze({
  version: 'hedonic-pricing-v1',
  base: 0.1,
  terms: [
    { dimensionId: 'mass', weight: 0.05 },
    { dimensionId: 'nutrition', weight: 1.1 },
    { dimensionId: 'freshness', weight: 0.9 },
    { dimensionId: 'flavour', weight: 1.3 },
    { dimensionId: 'quality', weight: 1 },
    { dimensionId: 'strength', weight: 1 },
    { dimensionId: 'purity', weight: 0.8 },
    { dimensionId: 'durability', weight: 1.1 },
    { dimensionId: 'comfort', weight: 0.9 },
    { dimensionId: 'duration', weight: 0.7 },
  ],
  saturation: 2,
});

type LawSpec = {
  readonly lawId: string;
  readonly output: string;
  /** Weighted mix of the inputs; weights sum to one, so the step is a convex combination. */
  readonly inputs: readonly (readonly [string, number])[];
  readonly knobId: string;
};

const LAW_SPECS: readonly LawSpec[] = deepFreeze([
  { lawId: 'mill-grain', output: '大米', inputs: [['稻谷', 1]], knobId: 'mill-setting' },
  { lawId: 'mill-flour', output: '面粉', inputs: [['小麦', 1]], knobId: 'mill-setting' },
  { lawId: 'make-noodles', output: '挂面', inputs: [['面粉', 1]], knobId: 'press-setting' },
  { lawId: 'press-oil', output: '食用油', inputs: [['大豆', 1]], knobId: 'press-setting' },
  { lawId: 'make-tofu', output: '豆腐', inputs: [['大豆', 1]], knobId: 'coagulate-setting' },
  { lawId: 'slaughter-pig', output: '猪肉', inputs: [['生猪', 1]], knobId: 'butcher-setting' },
  {
    lawId: 'cook-bowl-noodles',
    output: '一碗面',
    inputs: [
      ['挂面', 0.6],
      ['猪肉', 0.2],
      ['蔬菜', 0.2],
    ],
    knobId: 'heat-setting',
  },
  {
    lawId: 'cook-table-meal',
    output: '一桌菜',
    inputs: [
      ['大米', 0.35],
      ['猪肉', 0.3],
      ['蔬菜', 0.35],
    ],
    knobId: 'heat-setting',
  },
  { lawId: 'saw-lumber', output: '板材', inputs: [['原木', 1]], knobId: 'saw-setting' },
  {
    lawId: 'fire-bricks',
    output: '砖',
    inputs: [
      ['黏土', 0.8],
      ['砂石', 0.2],
    ],
    knobId: 'kiln-setting',
  },
  { lawId: 'make-cement', output: '水泥', inputs: [['砂石', 1]], knobId: 'kiln-setting' },
  {
    lawId: 'make-repair-supplies',
    output: '修缮耗材',
    inputs: [
      ['板材', 0.3],
      ['砖', 0.4],
      ['水泥', 0.3],
    ],
    knobId: 'mix-setting',
  },
  {
    lawId: 'make-furniture',
    output: '家具',
    inputs: [
      ['板材', 0.8],
      ['五金件', 0.2],
    ],
    knobId: 'join-setting',
  },
  { lawId: 'spin-cotton', output: '棉布', inputs: [['棉花', 1]], knobId: 'loom-setting' },
  {
    lawId: 'make-clothes',
    output: '成衣',
    inputs: [
      ['棉布', 0.85],
      ['五金件', 0.15],
    ],
    knobId: 'pattern-setting',
  },
  {
    lawId: 'make-shoes',
    output: '鞋',
    inputs: [
      ['棉布', 0.9],
      ['五金件', 0.1],
    ],
    knobId: 'pattern-setting',
  },
  { lawId: 'make-detergent', output: '日化用品', inputs: [['日用品', 1]], knobId: 'blend-setting' },
  { lawId: 'forge-hardware', output: '五金件', inputs: [['钢材', 1]], knobId: 'forge-setting' },
  {
    lawId: 'assemble-appliance',
    output: '家电',
    inputs: [
      ['五金件', 0.9],
      ['电', 0.1],
    ],
    knobId: 'assemble-setting',
  },
  {
    lawId: 'repair-appliance',
    output: '修理服务',
    inputs: [['五金件', 1]],
    knobId: 'repair-setting',
  },
  { lawId: 'haul-freight', output: '运输服务', inputs: [['柴油', 1]], knobId: 'route-setting' },
  { lawId: 'brew-tea', output: '茶水', inputs: [['茶叶', 1]], knobId: 'brew-setting' },
  { lawId: 'pour-wine', output: '酒水', inputs: [['白酒', 1]], knobId: 'pour-setting' },
  { lawId: 'lodge-night', output: '住宿', inputs: [['日用品', 1]], knobId: 'housekeeping-setting' },
  { lawId: 'haircut', output: '理发', inputs: [['日化用品', 1]], knobId: 'style-setting' },
  { lawId: 'class-hour', output: '职教课时', inputs: [['日用品', 1]], knobId: 'teach-setting' },
  { lawId: 'court-hour', output: '球馆时段', inputs: [['日用品', 1]], knobId: 'court-setting' },
  { lawId: 'repair-tool', output: '工具', inputs: [['修缮耗材', 1]], knobId: 'repair-setting' },
]);

export const COUNTY_V2_COMBINATION_LAWS = deepFreeze(
  LAW_SPECS.map((spec) => ({
    version: 'combination-law-v1' as const,
    lawId: spec.lawId,
    outputCommodity: spec.output,
    primitives: [
      {
        kind: 'weighted' as const,
        inputIds: spec.inputs.map(([id]) => id),
        weights: spec.inputs.map(([, weight]) => weight),
      },
    ],
    extensiveAttributeIds: ['mass'],
    intensiveAttributeIds: [
      'nutrition',
      'freshness',
      'flavour',
      'quality',
      'strength',
      'purity',
      'durability',
      'comfort',
      'duration',
    ],
    technique: { knobId: spec.knobId, value: 0.5, min: 0, max: 1 },
    hiddenParameterSlot: 'definition-seed-v1' as const,
    masterySlot: 'tier-nominal-v1' as const,
  })),
);

/** The consumer types the v3 proof uses: no point may be best for all of them (T4). */
export const COUNTY_V2_CONSUMER_TYPES = deepFreeze([
  {
    consumerTypeId: 'family',
    weights: { mass: 0.05, nutrition: 1.1, freshness: 0.9, quality: 1 },
  },
  { consumerTypeId: 'gourmet', weights: { flavour: 1.3, freshness: 0.9, quality: 1 } },
  { consumerTypeId: 'builder', weights: { strength: 1, durability: 1.1, purity: 0.8 } },
  { consumerTypeId: 'comfort-seeker', weights: { comfort: 0.9, duration: 0.7, quality: 1 } },
]);

/** Goods another law consumes; each needs independent demand (T3). */
export const COUNTY_V2_INDEPENDENT_DEMAND = deepFreeze([
  '面粉',
  '挂面',
  '猪肉',
  '板材',
  '砖',
  '水泥',
  '修缮耗材',
  '棉布',
  '五金件',
  '大米',
  '日化用品',
]);

/** Every point has positive renewal demand after a destruction shock (T10). */
export const COUNTY_V2_RENEWAL_DEMAND: Readonly<Record<string, number>> = deepFreeze(
  Object.fromEntries(COUNTY_V2_GOOD_SPECS.map((spec) => [spec.name, 1])),
);
