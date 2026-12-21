/**
 * Differentiated town resource & industry endowments for `civilization-2024-g2-v2` (3×100) and
 * `civilization-2024-g2-x10` (10×100).
 *
 * Legacy `civilization-2024-g2` stays untouched so historical definitions and opening-transcript
 * equality tests keep their bytes. For `v2` and `x10`, each member town receives complementary
 * local port reference prices (scaling `min`/`max` proportionally so `assertPortReferencePricePath`
 * stays exact and `importMarkup`/`exportDiscount` keep single-town port arbitrage impossible) and
 * export/import depth bias matching its real county role:
 *   - `lingkou` (resource-energy): energy/fuel/building/primary agri inputs cheap & abundant;
 *     light-industry apparel/retail scarce.
 *   - `hewan` (light-manufacturing): textiles/garments/food-processing/hardware cheap & abundant;
 *     fuel/power/primary agri raw materials scarce.
 *   - `chengguan` (commerce-hub): retail/services/logistics/hospitality cheap & abundant; primary
 *     agri/mining/building raw materials scarce.
 */
import type { PortGoodTerms } from '@aivilization/economy';
import { computeOutsideValveScale, type TownDefinition } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { CIV_G2_TOWN_ARCHETYPES } from './blueprints';
import {
  CIVILIZATION_2024_G2_V2_ID,
  CIVILIZATION_2024_G2_X10_ID,
  CIV_G2_X10_TOWNS,
  type CivG2CoreTownId,
  type CivG2TownId,
} from './namespace';

export type CivG2EndowmentKind = 'resource-energy' | 'light-manufacturing' | 'commerce-hub';

export type CivG2EndowmentProfile = {
  readonly kind: CivG2EndowmentKind;
  readonly label: string;
  readonly description: string;
  readonly abundantGoods: readonly string[];
  readonly scarceGoods: readonly string[];
  /** Multiplier applied to local port reference price for abundant goods (< 1.0). */
  readonly abundantPriceMultiplier: number;
  /** Multiplier applied to local port reference price for scarce goods (> 1.0). */
  readonly scarcePriceMultiplier: number;
  /** Multiplier applied to daily export depth for abundant goods (> 1.0). */
  readonly abundantExportDepthMultiplier: number;
  /** Multiplier applied to daily import depth for scarce goods (> 1.0). */
  readonly scarceImportDepthMultiplier: number;
};

export const CIV_G2_ARCHETYPE_TO_ENDOWMENT: Readonly<Record<CivG2CoreTownId, CivG2EndowmentKind>> =
  deepFreeze({
    lingkou: 'resource-energy',
    hewan: 'light-manufacturing',
    chengguan: 'commerce-hub',
  });

export const CIV_G2_ENDOWMENT_PROFILES: Readonly<
  Record<CivG2EndowmentKind, CivG2EndowmentProfile>
> = deepFreeze({
  'resource-energy': {
    kind: 'resource-energy',
    label: '能源建材与农林原料产地',
    description: '电力/燃料/建材/初级农林产出充沛、本地原料成本占优，但日用百货与服装轻工紧缺。',
    abundantGoods: [
      '柴油',
      '电',
      '原木',
      '砂石',
      '黏土',
      '砖',
      '水泥',
      '钢材',
      '板材',
      '稻谷',
      '小麦',
      '蔬菜',
      '大豆',
      '种子',
      '化肥',
    ],
    scarceGoods: ['成衣', '鞋', '棉布', '日用品', '日化用品', '家电', '家具', '药品', '熟食'],
    abundantPriceMultiplier: 0.82,
    scarcePriceMultiplier: 1.22,
    abundantExportDepthMultiplier: 1.35,
    scarceImportDepthMultiplier: 1.25,
  },
  'light-manufacturing': {
    kind: 'light-manufacturing',
    label: '轻工纺织与食品加工重镇',
    description: '服装纺织、面粉熟食加工厂与熟练工集中，依赖外镇燃料电力与农产原料。',
    abundantGoods: [
      '棉布',
      '成衣',
      '鞋',
      '面粉',
      '挂面',
      '熟食',
      '日化用品',
      '家具',
      '五金件',
      '修缮耗材',
      '工具',
      '电动车',
    ],
    scarceGoods: [
      '柴油',
      '电',
      '稻谷',
      '小麦',
      '蔬菜',
      '大豆',
      '原木',
      '砂石',
      '黏土',
      '生猪',
      '棉花',
    ],
    abundantPriceMultiplier: 0.82,
    scarcePriceMultiplier: 1.22,
    abundantExportDepthMultiplier: 1.35,
    scarceImportDepthMultiplier: 1.25,
  },
  'commerce-hub': {
    kind: 'commerce-hub',
    label: '县域商贸物流与公共服务枢纽',
    description: '零售百货、餐饮住宿、搬运货运与商贸流通强，本地初级农矿原料偏少。',
    abundantGoods: [
      '日用品',
      '药品',
      '包装耗材',
      '运输服务',
      '食用油',
      '豆腐',
      '猪肉',
      '家电',
      '茶叶',
      '白酒',
    ],
    scarceGoods: [
      '原木',
      '砂石',
      '黏土',
      '砖',
      '水泥',
      '钢材',
      '柴油',
      '稻谷',
      '小麦',
      '棉花',
      '板材',
    ],
    abundantPriceMultiplier: 0.85,
    scarcePriceMultiplier: 1.2,
    abundantExportDepthMultiplier: 1.35,
    scarceImportDepthMultiplier: 1.25,
  },
});

export type CivG2TownEndowment = CivG2EndowmentProfile & {
  readonly townId: CivG2TownId;
  readonly archetype: CivG2CoreTownId;
  readonly outsideScale: number;
};

/** Default `outsideScale` for a civilization preset. */
export function civG2OutsideScaleOf(civilizationId: string): number {
  if (civilizationId === CIVILIZATION_2024_G2_X10_ID) return computeOutsideValveScale(10);
  if (civilizationId === CIVILIZATION_2024_G2_V2_ID) return computeOutsideValveScale(3);
  return 1.0;
}

/** Deterministic small per-town jitter in `x10` so towns sharing an archetype still differ. */
function townPriceTilt(townId: CivG2TownId, civilizationId: string): number {
  if (civilizationId !== CIVILIZATION_2024_G2_X10_ID) return 0;
  const idx = CIV_G2_X10_TOWNS.findIndex((t) => t.townId === townId);
  if (idx < 3) return 0;
  // Spread added towns cleanly in [-0.04, +0.04].
  return (((idx - 3) % 5) - 2) * 0.02;
}

export function civG2EndowmentOf(
  townId: CivG2TownId,
  civilizationId: string = CIVILIZATION_2024_G2_V2_ID,
): CivG2TownEndowment {
  const archetype = CIV_G2_TOWN_ARCHETYPES[townId];
  const kind = CIV_G2_ARCHETYPE_TO_ENDOWMENT[archetype];
  const profile = CIV_G2_ENDOWMENT_PROFILES[kind];
  const tilt = townPriceTilt(townId, civilizationId);
  return deepFreeze({
    ...profile,
    townId,
    archetype,
    outsideScale: civG2OutsideScaleOf(civilizationId),
    abundantPriceMultiplier:
      Math.round((profile.abundantPriceMultiplier + tilt * 0.5) * 1000) / 1000,
    scarcePriceMultiplier: Math.round((profile.scarcePriceMultiplier + tilt * 0.5) * 1000) / 1000,
  });
}

function roundPositive(value: number): number {
  return Math.max(1, Math.round(value * 100) / 100);
}

/**
 * Applies local endowment price/depth differentiation to `w1.port.goods` for `v2` and `x10`
 * member towns only. Legacy `civilization-2024-g2` definitions are returned unchanged.
 */
export function applyCivG2PortEndowment(
  definition: TownDefinition,
  townId: CivG2TownId,
  civilizationId: string,
): TownDefinition {
  if (
    civilizationId !== CIVILIZATION_2024_G2_V2_ID &&
    civilizationId !== CIVILIZATION_2024_G2_X10_ID
  ) {
    return definition;
  }
  const w1 = definition.w1;
  if (w1 === undefined) return definition;

  const endowment = civG2EndowmentOf(townId, civilizationId);
  const abundant = new Set(endowment.abundantGoods);
  const scarce = new Set(endowment.scarceGoods);

  const goods: PortGoodTerms[] = w1.port.goods.map((good) => {
    const isAbundant = abundant.has(good.commodity);
    const isScarce = scarce.has(good.commodity);
    if (!isAbundant && !isScarce) return good;
    const priceMult = isAbundant
      ? endowment.abundantPriceMultiplier
      : endowment.scarcePriceMultiplier;
    const ref = roundPositive(good.path.referencePrice * priceMult);
    const min = Math.min(ref, roundPositive(good.path.min * priceMult));
    const max = Math.max(ref, roundPositive(good.path.max * priceMult));
    return {
      ...good,
      path: {
        ...good.path,
        referencePrice: ref,
        min,
        max,
      },
      dailyExportDepth: isAbundant
        ? Math.max(1, Math.round(good.dailyExportDepth * endowment.abundantExportDepthMultiplier))
        : good.dailyExportDepth,
      dailyImportDepth: isScarce
        ? Math.max(1, Math.round(good.dailyImportDepth * endowment.scarceImportDepthMultiplier))
        : good.dailyImportDepth,
    };
  });

  return deepFreeze({
    ...definition,
    w1: {
      ...w1,
      port: {
        ...w1.port,
        goods,
      },
    },
  });
}
