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

export const COUNTY_V2_PREMISES_TERMS: CountyV2PremisesTerms = deepFreeze({
  policy: {
    maxSites: 400,
    maxProjects: 800,
    maxProjectsPerController: 40,
    maxFloorArea: 3_000,
    maxWorkers: 60,
    maxReservations: 40,
    maxShiftMs: 8 * 3_600_000,
    settlementIntervalMs: 60_000,
    areaPerOccupant: 4,
    maxStoragePerArea: 120,
    // A brick-and-timber county building: bricks, cement, boards and steel by floor area.
    baseMaterialsPerArea: { 砖: 4, 水泥: 0.2, 板材: 0.3, 钢材: 0.05 },
    fixtureMaterials: {
      workstations: { 工具: 0.1, 板材: 0.05, 五金件: 0.02 },
      careStations: { 药品: 0.01, 工具: 0.02 },
      teachingStations: { 日用品: 0.01, 板材: 0.02 },
      storageUnits: { 板材: 0.01 },
    },
    workMsPerArea: 120_000,
    fixtureWorkMs: {
      workstations: 120_000,
      careStations: 180_000,
      teachingStations: 120_000,
      storageUnits: 1_000,
    },
    energyPerWorkHour: 10,
    satietyPerWorkHour: 5,
    maintenanceFraction: 0.2,
    refitFraction: 0.1,
    demolitionWorkFraction: 0.5,
    salvageFraction: 0.5,
    wearIntervalMs: 30 * DAY_MS,
    wearPerInterval: 1,
  },
  sites: {
    placeKinds: ['production', 'market', 'food', 'residence', 'social', 'education', 'healthcare'],
    usableFloorArea: 900,
    accessTravelMs: 240_000,
  },
  facilities: [
    { placeKind: 'production', workstations: 40, careStations: 0, teachingStations: 0 },
    { placeKind: 'market', workstations: 16, careStations: 0, teachingStations: 0 },
    { placeKind: 'food', workstations: 20, careStations: 0, teachingStations: 0 },
    { placeKind: 'healthcare', workstations: 0, careStations: 6, teachingStations: 0 },
    { placeKind: 'education', workstations: 0, careStations: 0, teachingStations: 20 },
    { placeKind: 'social', workstations: 6, careStations: 0, teachingStations: 0 },
  ],
});

export const COUNTY_V2_CAPACITY_TERMS: CountyV2CapacityTerms = deepFreeze({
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

/** A mixed street: ground-floor shops under homes, old brick beside a new frame. */
export const COUNTY_V2_BUILT_STOCK: CountyV2BuiltStockTerms = deepFreeze({
  version: 'built-stock-v1',
  specs: [
    {
      // Rural self-built brick house: about 1,039 元/㎡ at the county reference prices,
      // inside the 1,000–1,500 元/㎡ rural self-build band (2026-12-14 calibration):
      // bricks ~350/sqm (no longer 3,200/sqm); the model has no separate rebar, sand, doors,
      // windows or labour line, so the other materials stand for those missing inputs.
      specId: 'old-brick',
      materialCosts: { 砖: 0.35, 水泥: 0.45, 板材: 0.5, 修缮耗材: 0.05 },
      maxFloors: 2,
      maxFloorAreaM2: 260,
      designLifeMs: 40 * YEAR_MS,
    },
    {
      // Frame house: about 1,216 元/㎡ (steel 25 kg/sqm at the county 5.4 元/kg price).
      specId: 'new-frame',
      materialCosts: { 砖: 0.35, 水泥: 0.55, 板材: 0.5, 钢材: 25, 修缮耗材: 0.05 },
      maxFloors: 4,
      maxFloorAreaM2: 460,
      designLifeMs: 70 * YEAR_MS,
    },
    {
      // Workshop shed: about 1,087 元/㎡.
      specId: 'workshop-shed',
      materialCosts: { 砖: 0.25, 板材: 0.65, 钢材: 18, 修缮耗材: 0.05 },
      maxFloors: 1,
      maxFloorAreaM2: 800,
      designLifeMs: 30 * YEAR_MS,
    },
  ],
});

/** One metered and one flat-rate connection per carrier; a short published rationing order. */
export const COUNTY_V2_UTILITY: CountyV2UtilityTerms = deepFreeze({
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

export const COUNTY_V2_WASTE: CountyV2WasteTerms = deepFreeze({
  version: 'waste-stock-v1',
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

export const COUNTY_V2_ENVIRONMENT_FIELD = deepFreeze({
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

/** Presence services: four commercial formats, priced by the slot the definition sells. */
export const COUNTY_V2_PRESENCE_SERVICES = deepFreeze({
  version: 'presence-service-v2' as const,
  services: [
    {
      version: 'presence-service-v2' as const,
      serviceId: 'tea-seat',
      processId: 'brew-tea',
      slotKind: 'seat-slot' as const,
      slotDurationMs: 3_600_000,
      capacity: 30,
      price: 600,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'tavern-seat',
      processId: 'pour-wine',
      slotKind: 'seat-slot' as const,
      slotDurationMs: 3_600_000,
      capacity: 20,
      price: 1200,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'court-hour',
      processId: 'court-hour',
      slotKind: 'seat-slot' as const,
      slotDurationMs: 3_600_000,
      capacity: 4,
      price: 3200,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'inn-bed-night',
      processId: 'lodge-night',
      slotKind: 'bed-night' as const,
      slotDurationMs: DAY_MS,
      capacity: 12,
      price: 13_800,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'barber-chair',
      processId: 'haircut',
      slotKind: 'personal-service' as const,
      slotDurationMs: 1_800_000,
      capacity: 2,
      price: 2600,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'repair-bench',
      processId: 'repair-appliance',
      slotKind: 'personal-service' as const,
      slotDurationMs: 3_600_000,
      capacity: 2,
      price: 6500,
    },
    {
      version: 'presence-service-v2' as const,
      serviceId: 'class-seat',
      processId: 'class-hour',
      slotKind: 'personal-service' as const,
      slotDurationMs: 3_600_000,
      capacity: 20,
      price: 4500,
    },
  ],
});

export const COUNTY_V2_PREMISES_SOURCE = source;
