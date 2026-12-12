import { roundCents } from '@aivilization/economy';
import { mayOperatePremises } from './access';
import type { PremisesAccess, PremisesBuilding, PremisesState } from './model';
export const PREMISES_FACILITY_USE_POLICY = {
  version: 'premises-facility-use-v1',
  materialUnitsPerStorageUnit: 1,
  workstationsPerProduction: 1,
} as const;
export type PremisesFacilityUsePolicy = typeof PREMISES_FACILITY_USE_POLICY;
/**
 * town-facilities-v1: a service happens only where its physical stations are, each station serves
 * one person at a time, and a resident-built building's stations serve exactly as a seeded place's.
 * A building's controller may post a price per hour of station time for people who do not operate
 * it; using the station is accepting that price.
 */
export const TOWN_FACILITIES_POLICY = {
  version: 'town-facilities-v1',
  maxUsePricePerHour: 1_000_000,
} as const;
export type TownFacilitiesPolicy = typeof TOWN_FACILITIES_POLICY;
export function assertTownFacilitiesPolicy(p: TownFacilitiesPolicy) {
  if (
    p.version !== TOWN_FACILITIES_POLICY.version ||
    p.maxUsePricePerHour !== TOWN_FACILITIES_POLICY.maxUsePricePerHour ||
    Object.keys(p).length !== 2
  )
    throw Error('invalid-town-facilities-policy');
}
export type FacilityStation = 'careStations' | 'teachingStations' | 'workstations';
/** Explicit bootstrap assets at a pre-existing location, never inferred from its name or social use. */
export type ServiceFacilityEndowment = {
  readonly locationId: string;
  readonly careStations: number;
  readonly teachingStations: number;
  /** Counted only under town-facilities-v1; absent is none. */
  readonly workstations?: number;
  readonly source: 'scenario-seed' | 'authorized-extension';
  readonly sourceId: string;
};
const buildingAt = (s: PremisesState, locationId: string) =>
  Object.values(s.buildings).find((b) => b.locationId === locationId);
export function premisesServiceFacilityCapacity(
  s: PremisesState,
  locationId: string,
  kind: 'careStations' | 'teachingStations',
): number {
  const b = buildingAt(s, locationId);
  if (b) return b.status === 'operational' && b.condition > 0 ? b.blueprint.fixtures[kind] : 0;
  return s.serviceFacilityEndowments?.[locationId]?.[kind] ?? 0;
}
/** Valid price terms on a building; a collective names the common account that receives them. */
export function validUsePrice(s: PremisesState, a: PremisesAccess): boolean {
  if (a.usePricePerHour === undefined) return a.usePriceAccountId === undefined;
  return (
    !!s.townFacilities &&
    Number.isFinite(a.usePricePerHour) &&
    a.usePricePerHour > 0 &&
    a.usePricePerHour <= s.townFacilities.maxUsePricePerHour &&
    (a.usePriceAccountId === undefined ||
      /^[A-Za-z0-9][A-Za-z0-9_:-]{0,95}$/.test(a.usePriceAccountId))
  );
}
/** What a user owes for station time here: the posted price, except for whoever operates it. */
export function premisesUseCharge(
  b: PremisesBuilding | undefined,
  userId: string,
  durationSeconds: number,
): number {
  const price = b?.access.usePricePerHour;
  if (!b || price === undefined || mayOperatePremises(b, userId)) return 0;
  return roundCents((price * durationSeconds) / 3600);
}
export type StationUseDecision =
  | { readonly accepted: false; readonly reason: 'no-station' | 'all-stations-busy' }
  | {
      readonly accepted: true;
      readonly building?: PremisesBuilding;
      readonly capacity: number;
      readonly charge: number;
    };
/**
 * Whether one more person can use a station of this kind here now, and at what price. `inUse` is
 * the number of stations the world counts as held at the place.
 */
export function decideStationUse(input: {
  readonly state: PremisesState;
  readonly locationId: string;
  readonly kind: FacilityStation;
  readonly inUse: number;
  readonly userId: string;
  readonly durationSeconds: number;
}): StationUseDecision {
  const s = input.state,
    capacity =
      input.kind === 'workstations'
        ? (premisesWorkstationCapacity(s, input.locationId) ?? 0)
        : premisesServiceFacilityCapacity(s, input.locationId, input.kind);
  if (capacity <= 0) return { accepted: false, reason: 'no-station' };
  if (input.inUse >= capacity) return { accepted: false, reason: 'all-stations-busy' };
  const building = buildingAt(s, input.locationId);
  return {
    accepted: true,
    ...(building ? { building } : {}),
    capacity,
    charge:
      input.kind === 'workstations'
        ? 0
        : premisesUseCharge(building, input.userId, input.durationSeconds),
  };
}
export function assertPremisesFacilityUsePolicy(p: PremisesFacilityUsePolicy) {
  if (
    p.version !== PREMISES_FACILITY_USE_POLICY.version ||
    p.materialUnitsPerStorageUnit !== 1 ||
    p.workstationsPerProduction !== 1
  )
    throw Error('invalid-premises-facility-use-policy');
}
/** Physical storage remains present even when people may not enter or operate the building. */
export function premisesStorageCapacity(s: PremisesState, locationId: string): number | undefined {
  if (!s.facilityUsePolicy) return undefined;
  const b = buildingAt(s, locationId);
  return b
    ? b.status === 'demolished'
      ? 0
      : b.blueprint.fixtures.storageUnits * s.facilityUsePolicy.materialUnitsPerStorageUnit
    : undefined;
}
export function premisesWorkstationCapacity(
  s: PremisesState,
  locationId: string,
): number | undefined {
  if (!s.facilityUsePolicy) return undefined;
  const b = buildingAt(s, locationId);
  if (b)
    return b.status === 'operational' && b.condition > 0 ? b.blueprint.fixtures.workstations : 0;
  // Under town-facilities-v1 a seeded place has only the workstations it was endowed with.
  return s.townFacilities
    ? (s.serviceFacilityEndowments?.[locationId]?.workstations ?? 0)
    : undefined;
}
