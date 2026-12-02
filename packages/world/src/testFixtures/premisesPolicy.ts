import { createPremisesPolicy } from '@aivilization/premises';

/**
 * Test fixture: the v0 town's premises calibration (its definition's `premises.policy`), restated
 * because world sources, fixtures included, may not import the content package.
 */
export const FIXTURE_PREMISES_POLICY = createPremisesPolicy({
  maxSites: 1000,
  maxProjects: 5000,
  maxProjectsPerController: 100,
  maxFloorArea: 2000,
  maxWorkers: 30,
  maxReservations: 20,
  maxShiftMs: 8 * 3600000,
  settlementIntervalMs: 60000,
  areaPerOccupant: 4,
  maxStoragePerArea: 100,
  baseMaterialsPerArea: { Wood: 1 },
  fixtureMaterials: {
    workstations: { 'Iron Ingot': 1 },
    careStations: { 'Iron Ingot': 1, 'Copper Ingot': 1 },
    teachingStations: { Book: 1 },
    storageUnits: { Wood: 0.01 },
  },
  workMsPerArea: 60000,
  fixtureWorkMs: {
    workstations: 60000,
    careStations: 120000,
    teachingStations: 60000,
    storageUnits: 100,
  },
  energyPerWorkHour: 10,
  satietyPerWorkHour: 5,
  maintenanceFraction: 0.25,
  refitFraction: 0.1,
  demolitionWorkFraction: 0.5,
  salvageFraction: 0.5,
  wearIntervalMs: 86400000,
  wearPerInterval: 1,
});
