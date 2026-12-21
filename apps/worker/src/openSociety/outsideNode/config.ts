/**
 * Declarative configuration for the retirable Outside World Node 0 (`outside-world-node-v1`).
 *
 * Node 0 models the external macro world as a boundary valve isomorphic to an inter-town port:
 * it never reaches into a town to mutate resident wallets or prices directly. Instead, one unified
 * master knob `outsideScale` (0..2.0) scales external raw-material supply floors, elastic export
 * demand waves, tourist visits, and job/housing-gated migrant inflows. As a civilization grows from
 * 1 town -> 3 towns -> 10+ towns, lowering `outsideScale` toward 0 retires Node 0 seamlessly.
 */
import { computeOutsideValveScale } from '@aivilization/world';
import type { OpenSocietyManifest } from '../types';

export const OUTSIDE_WORLD_NODE_VERSION = 'outside-world-node-v1' as const;
export const OUTSIDE_SCALE_MIN = 0;
export const OUTSIDE_SCALE_MAX = 2.0;
export const OUTSIDE_SCALE_SINGLE_TOWN = computeOutsideValveScale(1);
export const OUTSIDE_SCALE_THREE_TOWN = computeOutsideValveScale(3);
export const OUTSIDE_SCALE_TEN_TOWN = computeOutsideValveScale(10);
export const OUTSIDE_SCALE_TWENTY_TOWN = computeOutsideValveScale(20);
export const OUTSIDE_SCALE_FIFTY_TOWN = computeOutsideValveScale(50);
export const OUTSIDE_SCALE_HUNDRED_TOWN = computeOutsideValveScale(100);

export const DEFAULT_WAVE_PERIOD_MS = 12 * 3_600_000;
export const DEFAULT_TOURIST_CADENCE_INTERVAL_MS = 24 * 3_600_000;
/** 15:00 local time: avoids 12:00/18:00 passers-by meals and 00:00 midnight spoilage. */
export const DEFAULT_TOURIST_CADENCE_OFFSET_MS = 15 * 3_600_000;
export const DEFAULT_DEFICIT_THRESHOLD_YUAN = 5_000;
export const DEFAULT_MAX_DEFICIT_EXPORT_BOOST = 1.6;
export const DEFAULT_MAX_DEFICIT_PRICE_ELASTICITY = 0.15;
export const DEFAULT_MAX_TOURISTS_PER_CYCLE = 12;
export const DEFAULT_MAX_MIGRANTS_PER_CYCLE = 3;

/** Bulk raw materials eligible for outside supply-floor backing (matched against town port). */
export const BASE_INDUSTRIAL_RAW_MATERIALS: readonly string[] = [
  '钢材',
  '柴油',
  '水泥',
  '原木',
  '砂石',
  '黏土',
  '板材',
  '化肥',
  '棉花',
  '棉布',
  '包装耗材',
  '工具',
  '电',
];

/** Consumer/retail/hospitality goods tourists may purchase at town counters. */
export const TOURIST_EXCLUDED_COMMODITIES: ReadonlySet<string> = new Set([
  '水',
  '电',
  '垃圾',
  '店铺租金',
  '运输服务',
  '外部工业品',
  '外部服务',
  '黏土',
  '砂石',
  '原木',
  '钢材',
  '水泥',
  '化肥',
  '饲料',
  '种子',
]);

export type DemandWaveTheme = {
  readonly id: string;
  readonly label: string;
  readonly commodities: readonly string[];
  readonly baseQuotaMultiplier: number;
  readonly basePriceBonus: number;
};

/** Deterministic external purchase wave themes matched against the town's actual port catalog. */
export const DEMAND_WAVE_THEMES: readonly DemandWaveTheme[] = [
  {
    id: 'winter-fuel-energy',
    label: '外地冬季燃料与能源采购潮',
    commodities: ['柴油', '电', '原木', '板材'],
    baseQuotaMultiplier: 1.35,
    basePriceBonus: 0.08,
  },
  {
    id: 'apparel-textiles',
    label: '外地服装纺织集中采购潮',
    commodities: ['成衣', '鞋', '棉布', '日化用品'],
    baseQuotaMultiplier: 1.4,
    basePriceBonus: 0.1,
  },
  {
    id: 'cooked-food-restock',
    label: '外地熟食食品补货潮',
    commodities: ['熟食', '面粉', '挂面', '食用油', '豆腐', '猪肉'],
    baseQuotaMultiplier: 1.35,
    basePriceBonus: 0.09,
  },
  {
    id: 'building-materials',
    label: '外地建材工程采购潮',
    commodities: ['砖', '水泥', '砂石', '板材', '钢材'],
    baseQuotaMultiplier: 1.45,
    basePriceBonus: 0.08,
  },
  {
    id: 'agri-staples',
    label: '外地农产粮油收购潮',
    commodities: ['稻谷', '大米', '小麦', '大豆', '蔬菜', '鸡蛋'],
    baseQuotaMultiplier: 1.3,
    basePriceBonus: 0.07,
  },
  {
    id: 'hardware-appliances',
    label: '外地五金家电采购潮',
    commodities: ['五金件', '家具', '工具', '家电', '电动车'],
    baseQuotaMultiplier: 1.35,
    basePriceBonus: 0.09,
  },
];

export type OutsideWorldNodeConfig = {
  readonly version: typeof OUTSIDE_WORLD_NODE_VERSION;
  /** Master retirement knob in [0, 2.0]. Setting 0 completely retires active waves and inflows. */
  readonly outsideScale: number;
  readonly wavePeriodMs: number;
  readonly touristCadenceIntervalMs: number;
  readonly touristCadenceOffsetMs: number;
  /**
   * When true, the cadence always emits afternoon tourist purchases scaled by `outsideScale`.
   * When false (default), tourists only supplement towns under a sustained external net deficit
   * (`rebalanceActive === true`), avoiding interference with local retail stock and passers-by.
   */
  readonly autoEmitTourists: boolean;
  readonly deficitThresholdYuan: number;
  readonly maxDeficitExportBoost: number;
  readonly maxDeficitPriceElasticity: number;
  readonly maxTouristsPerCycle: number;
  readonly maxMigrantsPerCycle: number;
};

/** Default `outsideScale` derived purely from the town definition preset id. */
export function defaultOutsideScaleForDefinition(definitionId: string | undefined): number {
  if (definitionId === undefined) return OUTSIDE_SCALE_SINGLE_TOWN;
  if (
    definitionId.startsWith('civilization-10town-g2/') ||
    definitionId === 'civilization-10town-g2' ||
    definitionId.startsWith('civilization-2024-g2-x10/') ||
    definitionId === 'civilization-2024-g2-x10'
  ) {
    return OUTSIDE_SCALE_TEN_TOWN;
  }
  const nTownMatch = /^civilization-ntown-g2-n(\d+)(?:\/|$)/u.exec(definitionId);
  if (nTownMatch !== null) {
    const n = Number(nTownMatch[1]);
    if (Number.isInteger(n) && n >= 1) return computeOutsideValveScale(n);
  }
  if (
    definitionId.startsWith('civilization-2024-g2-v2/') ||
    definitionId === 'civilization-2024-g2-v2' ||
    definitionId.startsWith('civilization-2024-g2/') ||
    definitionId === 'civilization-2024-g2'
  ) {
    return OUTSIDE_SCALE_THREE_TOWN;
  }
  return OUTSIDE_SCALE_SINGLE_TOWN;
}

export function clampOutsideScale(scale: number): number {
  if (!Number.isFinite(scale)) return OUTSIDE_SCALE_SINGLE_TOWN;
  return Math.min(OUTSIDE_SCALE_MAX, Math.max(OUTSIDE_SCALE_MIN, scale));
}

export function validateOutsideWorldNodeConfig(
  config: OutsideWorldNodeConfig,
): OutsideWorldNodeConfig {
  if (config.version !== OUTSIDE_WORLD_NODE_VERSION) {
    throw new Error(`invalid-outside-node-config:version:${String(config.version)}`);
  }
  if (
    !Number.isFinite(config.outsideScale) ||
    config.outsideScale < OUTSIDE_SCALE_MIN ||
    config.outsideScale > OUTSIDE_SCALE_MAX
  ) {
    throw new Error(`invalid-outside-node-config:outsideScale:${String(config.outsideScale)}`);
  }
  if (!Number.isFinite(config.wavePeriodMs) || config.wavePeriodMs <= 0) {
    throw new Error(`invalid-outside-node-config:wavePeriodMs:${String(config.wavePeriodMs)}`);
  }
  if (!Number.isFinite(config.touristCadenceIntervalMs) || config.touristCadenceIntervalMs <= 0) {
    throw new Error(
      `invalid-outside-node-config:touristCadenceIntervalMs:${String(config.touristCadenceIntervalMs)}`,
    );
  }
  if (!Number.isFinite(config.deficitThresholdYuan) || config.deficitThresholdYuan < 0) {
    throw new Error(
      `invalid-outside-node-config:deficitThresholdYuan:${String(config.deficitThresholdYuan)}`,
    );
  }
  if (!Number.isFinite(config.maxDeficitExportBoost) || config.maxDeficitExportBoost < 1) {
    throw new Error(
      `invalid-outside-node-config:maxDeficitExportBoost:${String(config.maxDeficitExportBoost)}`,
    );
  }
  if (
    !Number.isFinite(config.maxDeficitPriceElasticity) ||
    config.maxDeficitPriceElasticity < 0 ||
    config.maxDeficitPriceElasticity > 0.5
  ) {
    throw new Error(
      `invalid-outside-node-config:maxDeficitPriceElasticity:${String(config.maxDeficitPriceElasticity)}`,
    );
  }
  if (!Number.isFinite(config.maxTouristsPerCycle) || config.maxTouristsPerCycle < 0) {
    throw new Error(
      `invalid-outside-node-config:maxTouristsPerCycle:${String(config.maxTouristsPerCycle)}`,
    );
  }
  if (!Number.isFinite(config.maxMigrantsPerCycle) || config.maxMigrantsPerCycle < 0) {
    throw new Error(
      `invalid-outside-node-config:maxMigrantsPerCycle:${String(config.maxMigrantsPerCycle)}`,
    );
  }
  return config;
}

export function resolveOutsideWorldNodeConfig(
  manifest: Pick<OpenSocietyManifest, 'townDefinition'>,
  override?: Partial<OutsideWorldNodeConfig>,
): OutsideWorldNodeConfig {
  const federation = manifest.townDefinition?.civ?.trade?.federation;
  const defaultScale =
    federation?.outsideValveScale !== undefined && Number.isFinite(federation.outsideValveScale)
      ? federation.outsideValveScale
      : federation?.townCount !== undefined && Number.isFinite(federation.townCount)
        ? computeOutsideValveScale(federation.townCount)
        : defaultOutsideScaleForDefinition(manifest.townDefinition?.id);
  const config: OutsideWorldNodeConfig = {
    version: OUTSIDE_WORLD_NODE_VERSION,
    outsideScale: override?.outsideScale ?? defaultScale,
    wavePeriodMs: override?.wavePeriodMs ?? DEFAULT_WAVE_PERIOD_MS,
    touristCadenceIntervalMs:
      override?.touristCadenceIntervalMs ?? DEFAULT_TOURIST_CADENCE_INTERVAL_MS,
    touristCadenceOffsetMs: override?.touristCadenceOffsetMs ?? DEFAULT_TOURIST_CADENCE_OFFSET_MS,
    autoEmitTourists: override?.autoEmitTourists ?? false,
    deficitThresholdYuan: override?.deficitThresholdYuan ?? DEFAULT_DEFICIT_THRESHOLD_YUAN,
    maxDeficitExportBoost: override?.maxDeficitExportBoost ?? DEFAULT_MAX_DEFICIT_EXPORT_BOOST,
    maxDeficitPriceElasticity:
      override?.maxDeficitPriceElasticity ?? DEFAULT_MAX_DEFICIT_PRICE_ELASTICITY,
    maxTouristsPerCycle: override?.maxTouristsPerCycle ?? DEFAULT_MAX_TOURISTS_PER_CYCLE,
    maxMigrantsPerCycle: override?.maxMigrantsPerCycle ?? DEFAULT_MAX_MIGRANTS_PER_CYCLE,
  };
  return validateOutsideWorldNodeConfig(config);
}
