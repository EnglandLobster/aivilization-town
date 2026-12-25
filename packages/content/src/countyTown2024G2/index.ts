/** `county-town-2024-g2`: the first generation-2 definition and the generation-2 clauses. */
export * from './gen2';
export * from './circumstances';
export * from './definition';
export * from './fishbowl';
export * from './labour';
export { fishbowlFirmMonths, type FirmMonth } from './rentCalibration';
export * from './living';
export * from './useSpace';
export * from './commons';
export * from './ebike';
export * from './standingCrops';
export * from './stateOwned';
export * from './outwork';
export * from './onlineTrade';
export * from './growthClock';
export * from './industry';
export * from './valueLevel';
export * from './townMap';
export * from './transfers';
export * from './households';
export * from './endowments';
export * from './marketCalendar';
export * from './townRules';
export * from './leisure';
export {
  COUNTY_HOUSING_MAX_TIER,
  COUNTY_RESIDENTIAL_SLEEP_MULTIPLIERS,
  COUNTY_RESIDENTIAL_TIER_LABELS,
  COUNTY_RESIDENTIAL_UPGRADE_COSTS,
  COUNTY_RESIDENTIAL_UPGRADE_TERMS,
  COUNTY_RESIDENTIAL_UPKEEP_COSTS,
} from './base/housing';
export { applyCountyFounding, COUNTY_DEFAULT_SEED, type CountyOpening } from './base';
