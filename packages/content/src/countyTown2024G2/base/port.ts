/**
 * `county-town-2024-v2` port v3 terms: every v2 good is traded at the prefecture freight terminal,
 * 35 km from the county gate, with a mean-reverting reference path, a two-sided markup, a unit
 * weight and a daily depth. Depth is set so no chain can be pumped against the port and every
 * process input has a source; the calibration reads the same terms.
 */
import type { OutsidePortTerms, PortGoodTerms } from '@aivilization/economy';
import { deepFreeze } from '../../deepFreeze';
import { COUNTY_CATALOG_GOOD_SPECS, type CountyV2GoodSpec } from './catalog';

export const COUNTY_PORT_DISTANCE_KM = 35;
/**
 * Cents per kilogram-kilometre, to the port and between towns alike: 0.65 元 a tonne-kilometre, tax
 * included, for a lorry load over 25 km (浙江省交通工程管理中心《质监与造价》2024 年第 7 期, the
 * reference freight of building materials). What lorries were paid that year on the road lay
 * between 0.3 and 0.6.
 */
export const COUNTY_FREIGHT_PER_KG_KM = 0.065;
export const COUNTY_PORT_IMPORT_MARKUP = 0.12;
export const COUNTY_PORT_EXPORT_DISCOUNT = 0.12;

function portGood(spec: CountyV2GoodSpec): PortGoodTerms {
  return {
    commodity: spec.name,
    unitWeightKg: Math.max(0.001, spec.unitWeightKg),
    path: {
      referencePrice: spec.referencePrice,
      meanReversion: 0.15,
      volatility: 0.02,
      min: Math.max(1, spec.referencePrice * 0.5),
      max: spec.referencePrice * 2,
    },
    importMarkup: COUNTY_PORT_IMPORT_MARKUP,
    exportDiscount: COUNTY_PORT_EXPORT_DISCOUNT,
    dailyImportDepth: spec.dailyImportDepth,
    dailyExportDepth: spec.dailyExportDepth,
  };
}

/** Goods collected from outside now and then, a few kinds at a time. */
const COLLECTED_KINDS: OutsidePortTerms['buying']['kinds'] = [
  { id: 'fuel', label: '外地燃料与能源采购潮', commodities: ['柴油', '电', '原木', '板材'] },
  {
    id: 'clothing',
    label: '外地服装纺织集中采购潮',
    commodities: ['成衣', '鞋', '棉布', '日化用品'],
  },
  {
    id: 'food',
    label: '外地熟食食品补货潮',
    commodities: ['熟食', '面粉', '挂面', '食用油', '豆腐', '猪肉'],
  },
  {
    id: 'building',
    label: '外地建材工程采购潮',
    commodities: ['砖', '水泥', '砂石', '板材', '钢材'],
  },
  {
    id: 'crops',
    label: '外地农产粮油收购潮',
    commodities: ['稻谷', '大米', '小麦', '大豆', '蔬菜', '鸡蛋'],
  },
  {
    id: 'hardware',
    label: '外地五金家电采购潮',
    commodities: ['五金件', '家具', '工具', '家电', '电动车'],
  },
];

/**
 * Who comes when a town's money runs off: people passing through, visitors from the city, those
 * back to see their family. A day of theirs in town: they eat, take food and local produce along
 * and buy the small things of every day. (A trip of somebody from the country came to 667 元 in
 * 2024, travel and nights included: 中国旅游研究院《中国国内旅游发展年度报告 2024》; how a day of it
 * divides here is reasoned, not measured.) Nobody comes to such a town for a fridge.
 */
const VISITORS_SPEND: OutsidePortTerms['rescue']['spending'] = [
  { what: '吃喝', cents: 6_000, commodities: ['一碗面', '熟食', '茶水', '酒水'], madeFood: true },
  {
    what: '带走的吃食和土产',
    cents: 6_000,
    commodities: ['大米', '面粉', '挂面', '食用油', '豆腐', '猪肉', '鸡蛋', '蔬菜', '茶叶', '白酒'],
  },
  { what: '日常用的', cents: 4_000, commodities: ['日用品', '日化用品', '成衣', '鞋'] },
];

export const COUNTY_PORT: OutsidePortTerms = deepFreeze({
  version: 'outside-port',
  currency: 'CNY',
  portDistanceKm: COUNTY_PORT_DISTANCE_KM,
  // As between towns (`civilization2024G2/map.ts`).
  lorryKmPerHour: 40,
  freightPerKgKm: COUNTY_FREIGHT_PER_KG_KM,
  goods: COUNTY_CATALOG_GOOD_SPECS.map(portGood),
  drift: { days: 5, most: 0.3 },
  buying: {
    hours: 12,
    kindsAtOnce: 2,
    kindsAtOnceInRescue: 3,
    moreDepth: 0.35,
    dearer: 0.08,
    kinds: COLLECTED_KINDS,
  },
  // Trade that carries off a two-hundredth of the town's money a day would empty it within a year.
  rescue: {
    drainShare: 0.005,
    visitors: 12,
    atMinute: 15 * 60,
    mostOverReference: 0.35,
    spending: VISITORS_SPEND,
  },
  weaning: { step: 0.25, rounds: 2, ownShare: 0.8, takenShare: 0.5, needHeld: 0.8 },
});

export function countyV2PortGood(commodity: string): PortGoodTerms {
  const good = COUNTY_PORT.goods.find((candidate) => candidate.commodity === commodity);
  if (good === undefined) throw new Error(`unknown-county-v2-good:${commodity}`);
  return good;
}
