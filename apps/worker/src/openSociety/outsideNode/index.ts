/**
 * Outside World Node 0 (`outside-world-node-v1`): unified retirable boundary valve module.
 */
export {
  BASE_INDUSTRIAL_RAW_MATERIALS,
  clampOutsideScale,
  DEFAULT_DEFICIT_THRESHOLD_YUAN,
  DEFAULT_MAX_DEFICIT_EXPORT_BOOST,
  DEFAULT_MAX_DEFICIT_PRICE_ELASTICITY,
  DEFAULT_MAX_MIGRANTS_PER_CYCLE,
  DEFAULT_MAX_TOURISTS_PER_CYCLE,
  DEFAULT_TOURIST_CADENCE_INTERVAL_MS,
  DEFAULT_TOURIST_CADENCE_OFFSET_MS,
  DEFAULT_WAVE_PERIOD_MS,
  defaultOutsideScaleForDefinition,
  DEMAND_WAVE_THEMES,
  OUTSIDE_SCALE_FIFTY_TOWN,
  OUTSIDE_SCALE_HUNDRED_TOWN,
  OUTSIDE_SCALE_MAX,
  OUTSIDE_SCALE_MIN,
  OUTSIDE_SCALE_SINGLE_TOWN,
  OUTSIDE_SCALE_TEN_TOWN,
  OUTSIDE_SCALE_THREE_TOWN,
  OUTSIDE_SCALE_TWENTY_TOWN,
  OUTSIDE_WORLD_NODE_VERSION,
  resolveOutsideWorldNodeConfig,
  TOURIST_EXCLUDED_COMMODITIES,
  validateOutsideWorldNodeConfig,
  type DemandWaveTheme,
  type OutsideWorldNodeConfig,
} from './config';
export {
  computeOutsideBalanceOfPayments,
  emptyOutsideBopBucket,
  foldOutsideBopWorldEvent,
  OUTSIDE_BOP_FOLD_VERSION,
  type OutsideBalanceOfPayments,
  type OutsideBalanceOfPaymentsWindow,
  type OutsideBopBucket,
  type OutsideBopFold,
} from './bopFold';
export {
  activeExportOverridesForState,
  computeOutsideDemandWaves,
  type DemandWaveItem,
  type OutsideDemandWavesSnapshot,
  type RawMaterialFloorItem,
} from './demandWaves';
export {
  computePopulationValve,
  evaluateMigrantArrivalGate,
  planOutsideNodeTouristEvent,
  type MigrantArrivalGateResult,
  type PopulationValveSnapshot,
} from './populationValve';
export {
  advanceOutsideWorldNodeCadence,
  enumerateOutsideNodeBoundaries,
  OUTSIDE_NODE_CADENCE_INTERVAL_MS,
} from './cadence';
export {
  buildOutsideWorldSnapshot,
  outsideWorldGovView,
  outsideWorldMarketView,
} from './querySummary';
