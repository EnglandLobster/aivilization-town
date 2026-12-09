/**
 * The county slice's premises terms: construction calibration, the facility kinds the definition
 * says exist (a field, a stove, a dining seat, a mill, a kiln, a counter, a consultation room, a
 * classroom, a home, a store) mapped to the three closed capacity semantics, and the per-role
 * stations a founded place starts with.
 *
 * Data only. Capacity exclusion and construction belong to `premises`.
 */
import { deepFreeze } from '../deepFreeze';
import type { CountyCapacityTerms, CountyPremisesTerms } from './types';

const source = 'county-town-2024-v1 calibration (county construction and facility survey)';

export const COUNTY_PREMISES_TERMS: CountyPremisesTerms = deepFreeze({
  policy: {
    maxSites: 200,
    maxProjects: 400,
    maxProjectsPerController: 20,
    maxFloorArea: 2_000,
    maxWorkers: 30,
    maxReservations: 20,
    maxShiftMs: 8 * 3_600_000,
    settlementIntervalMs: 60_000,
    areaPerOccupant: 4,
    maxStoragePerArea: 100,
    // A brick-and-timber county building: bricks, cement and boards by floor area.
    baseMaterialsPerArea: { 砖: 4, 水泥: 0.2, 板材: 0.3 },
    fixtureMaterials: {
      workstations: { 工具: 0.1, 板材: 0.05 },
      careStations: { 药品: 0.01, 工具: 0.02 },
      teachingStations: { 日用品: 0.01, 板材: 0.02 },
      storageUnits: { 板材: 0.01 },
    },
    // Two minutes of labour per square metre; a workstation takes two minutes more.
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
    // A facility is maintained once a month; the audit amortises its fixture cost over this.
    wearIntervalMs: 30 * 86_400_000,
    wearPerInterval: 1,
  },
  // Open land at every productive and public place; a site is a plot, not a building.
  sites: {
    placeKinds: ['production', 'market', 'food', 'residence', 'social'],
    usableFloorArea: 600,
    accessTravelMs: 300_000,
  },
  // Founded stations: processing bays, market counters, kitchen stations, clinic rooms and
  // classrooms. A place that has no entry starts with none and can build them.
  facilities: [
    { placeKind: 'production', workstations: 30, careStations: 0, teachingStations: 0 },
    { placeKind: 'market', workstations: 10, careStations: 0, teachingStations: 0 },
    { placeKind: 'food', workstations: 12, careStations: 0, teachingStations: 0 },
    { placeKind: 'healthcare', workstations: 0, careStations: 4, teachingStations: 0 },
    { placeKind: 'education', workstations: 0, careStations: 0, teachingStations: 12 },
    { placeKind: 'social', workstations: 2, careStations: 0, teachingStations: 0 },
  ],
});

/**
 * The data-driven facility kinds (D3): the code knows only `time-slot`, `area-season` and
 * `storage`; the county names what each one is.
 */
export const COUNTY_CAPACITY_TERMS: CountyCapacityTerms = deepFreeze({
  version: 'premises-capacity-v2',
  facilities: [
    {
      kind: '田',
      role: 'production',
      capacity: {
        semantics: 'area-season',
        areaSqm: 60_000,
        seasons: ['spring', 'summer', 'autumn', 'winter'],
      },
    },
    {
      kind: '灶',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 4, slotMs: 3_600_000 },
    },
    {
      kind: '磨坊',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 2, slotMs: 3_600_000 },
    },
    {
      kind: '砖窑',
      role: 'production',
      capacity: { semantics: 'time-slot', slots: 2, slotMs: 24 * 3_600_000 },
    },
    {
      kind: '堂食座位',
      role: 'food',
      capacity: { semantics: 'time-slot', slots: 24, slotMs: 1_800_000 },
    },
    {
      kind: '柜台',
      role: 'market',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 3_600_000 },
    },
    {
      kind: '诊室',
      role: 'healthcare',
      capacity: { semantics: 'time-slot', slots: 2, slotMs: 1_800_000 },
    },
    {
      kind: '教室',
      role: 'education',
      capacity: { semantics: 'time-slot', slots: 3, slotMs: 2_700_000 },
    },
    {
      kind: '住宅',
      role: 'residence',
      capacity: { semantics: 'time-slot', slots: 8, slotMs: 86_400_000 },
    },
    {
      kind: '仓库',
      role: 'production',
      capacity: { semantics: 'storage', maxQuantity: 100_000, maxKinds: 30 },
    },
  ],
});

/** The facility kind a recipe's site capacity maps to; the county uses a time-slot block. */
export const COUNTY_FACILITY_SOURCE = source;
