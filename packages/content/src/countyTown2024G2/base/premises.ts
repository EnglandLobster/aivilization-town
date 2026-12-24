/**
 * `county-town-2024-v2` premises, built stock, utility network, waste and fields.
 *
 * The mixed street is data: a parcel may hold a building whose ground floor is commercial and whose
 * upper floors are residential, and the old brick and new frame specs give a real rent gradient.
 * Water and electricity are network goods with one metered and one flat-rate connection of each;
 * waste is a bad-thing stock collected on a fixed route; the field terms are bounded and do not
 * diffuse. All of it is definition data for the mechanisms the domain packages own.
 */
import { deepFreeze } from '../../deepFreeze';
import type {
  CountyV2BuiltStockTerms,
  CountyV2CapacityTerms,
  CountyV2PremisesTerms,
  CountyV2UtilityTerms,
  CountyV2WasteTerms,
} from './types';

const source =
  'county-town-2024-v2 calibration (county construction, utility and sanitation survey)';
const DAY_MS = 86_400_000;
const YEAR_MS = 365 * DAY_MS;

export const COUNTY_CAPACITY_TERMS: CountyV2CapacityTerms = deepFreeze({
  version: 'premises-capacity-v2',
  facilities: [
    {
      kind: '田',
      role: 'production',
      capacity: {
        semantics: 'area-season',
        areaSqm: 120_000,
        seasons: ['spring', 'summer', 'autumn', 'winter'],
      },
    },
    {
      kind: '灶',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 6, slotMs: 3_600_000 },
    },
    {
      kind: '磨坊',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 3_600_000 },
    },
    {
      kind: '砖窑',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 24 * 3_600_000 },
    },
    {
      kind: '水泥窑',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 2, slotMs: 24 * 3_600_000 },
    },
    {
      kind: '织机',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 4, slotMs: 3_600_000 },
    },
    {
      kind: '维修台',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 3_600_000 },
    },
    {
      kind: '堂食座位',
      role: 'food',
      capacity: { semantics: 'time-slot', slots: 48, slotMs: 1_800_000 },
    },
    {
      kind: '柜台',
      role: 'market',
      capacity: { semantics: 'time-slot', slots: 6, slotMs: 3_600_000 },
    },
    {
      kind: '诊室',
      role: 'healthcare',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 1_800_000 },
    },
    {
      kind: '教室',
      role: 'education',
      capacity: { semantics: 'time-slot', slots: 4, slotMs: 2_700_000 },
    },
    {
      kind: '住宅',
      role: 'residence',
      capacity: { semantics: 'time-slot', slots: 10, slotMs: DAY_MS },
    },
    {
      kind: '仓库',
      role: 'production',
      capacity: { semantics: 'storage', maxQuantity: 200_000, maxKinds: 40 },
    },
  ],
});

/**
 * What a square metre takes (rural self-build prices, 2024: 1,000–1,500 元 all in). Work, by the
 * trade's quota for ordinary hands, helpers included: about two working days for a brick house,
 * a little more for a frame, one for a shed. Two days at the county's ordinary 168 元 are the
 * 350 元 a crew that brings no material charges.
 */
const WORKDAY_MS = 8 * 3_600_000;
export const COUNTY_BUILT_STOCK: CountyV2BuiltStockTerms = deepFreeze({
  version: 'built-stock-v1',
  specs: [
    {
      specId: 'old-brick',
      materialCosts: { 砖: 0.35, 水泥: 0.45, 板材: 0.5, 修缮耗材: 0.05 },
      workMsPerSqm: 2 * WORKDAY_MS,
      maxFloors: 2,
      maxFloorAreaM2: 260,
      designLifeMs: 40 * YEAR_MS,
    },
    {
      specId: 'new-frame',
      materialCosts: { 砖: 0.35, 水泥: 0.55, 板材: 0.5, 钢材: 25, 修缮耗材: 0.05 },
      workMsPerSqm: 2.25 * WORKDAY_MS,
      maxFloors: 4,
      maxFloorAreaM2: 460,
      designLifeMs: 70 * YEAR_MS,
    },
    {
      specId: 'workshop-shed',
      materialCosts: { 砖: 0.25, 板材: 0.65, 钢材: 18, 修缮耗材: 0.05 },
      workMsPerSqm: WORKDAY_MS,
      maxFloors: 1,
      maxFloorAreaM2: 800,
      designLifeMs: 30 * YEAR_MS,
    },
  ],
});

/** One metered and one flat-rate connection per carrier; a short published rationing order. */
export const COUNTY_UTILITY: CountyV2UtilityTerms = deepFreeze({
  version: 'utility-network-v1',
  carriers: [
    { commodity: '电', storable: false, lossRate: 0.035 },
    { commodity: '水', storable: false, lossRate: 0.06 },
  ],
  assets: [
    {
      assetId: 'grid-county-seat',
      areaId: 'county-seat',
      carrier: '电',
      capacity: 18_000,
      connectionPoints: 240,
      condition: 0.92,
    },
    {
      assetId: 'water-county-seat',
      areaId: 'county-seat',
      carrier: '水',
      capacity: 4_000,
      connectionPoints: 200,
      condition: 0.88,
    },
  ],
  connections: [
    {
      connectionId: 'conn-electric-metered',
      accountId: 'e-mill',
      carrier: '电',
      mode: 'metered',
      meterId: 'meter-electric-mill',
    },
    {
      connectionId: 'conn-electric-flat',
      accountId: 'hh-metro',
      carrier: '电',
      mode: 'flat-rate',
      monthlyPrice: 18_000,
    },
    {
      connectionId: 'conn-water-metered',
      accountId: 'e-noodle',
      carrier: '水',
      mode: 'metered',
      meterId: 'meter-water-noodle',
    },
    {
      connectionId: 'conn-water-flat',
      accountId: 'hh-chen',
      carrier: '水',
      mode: 'flat-rate',
      monthlyPrice: 3500,
    },
  ],
  meters: [
    {
      meterId: 'meter-electric-mill',
      connectionId: 'conn-electric-metered',
      lastReading: 0,
      lastReadAt: 0,
    },
    {
      meterId: 'meter-water-noodle',
      connectionId: 'conn-water-metered',
      lastReading: 0,
      lastReadAt: 0,
    },
  ],
  rationing: [
    {
      ruleId: 'ration-electric',
      carrier: '电',
      priorityOrder: ['healthcare', 'residence', 'food', 'production', 'market'],
      publishedAt: 0,
    },
    {
      ruleId: 'ration-water',
      carrier: '水',
      priorityOrder: ['healthcare', 'residence', 'food', 'production', 'market'],
      publishedAt: 0,
    },
  ],
});

export const COUNTY_WASTE: CountyV2WasteTerms = deepFreeze({
  version: 'waste-stock-v1',
  // Counted in kilograms. A county's collection runs at some 0.5 t a worker's day, sweeping and
  // loading included: 60 kg an hour. One person throws out about a kilogram a day.
  collection: { occupationName: '环卫工', perHour: 60 },
  stocks: [
    {
      version: 'waste-stock-v1',
      locationId: 'county-market',
      commodity: '垃圾',
      quantity: 18,
      kind: 'bad-thing',
      since: 0,
    },
    {
      version: 'waste-stock-v1',
      locationId: 'county-noodle-shop',
      commodity: '垃圾',
      quantity: 6,
      kind: 'bad-thing',
      since: 0,
    },
  ],
});

export const COUNTY_ENVIRONMENT_FIELD = deepFreeze({
  version: 'environment-field-v1' as const,
  doseResponses: [
    {
      fieldKind: 'pollution' as const,
      threshold: 0.2,
      maxEffect: 0.35,
      diffusion: 'none' as const,
    },
    { fieldKind: 'noise' as const, threshold: 0.3, maxEffect: 0.25, diffusion: 'none' as const },
    {
      fieldKind: 'waste-pile' as const,
      threshold: 0.15,
      maxEffect: 0.3,
      diffusion: 'none' as const,
    },
  ],
});
