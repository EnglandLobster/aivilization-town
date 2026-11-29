import {
  emptyPremisesState,
  applyPremisesEvent,
  PREMISES_POLICY,
  PUBLIC_LAND_USE_POLICY,
  PREMISES_FACILITY_USE_POLICY,
  PREMISES_OPEN_RESIDENCE_POLICY,
  TOWN_FACILITIES_POLICY,
  type ServiceFacilityEndowment,
} from '@aivilization/premises';
import { applyMaterialCommit, MATERIAL_RESERVATIONS_POLICY } from '@aivilization/materials';
import { townDistrictLocationId, townLocations } from '@aivilization/content';
import type { WorldProjection } from '@aivilization/world';
export const CONSTRUCTION_SITE_SEED_VERSION = 'explicit-construction-sites-v1';
const SITE_PARENTS = townLocations
  .filter((l) => l.kind === 'production' || l.kind === 'social')
  .map((l) => l.locationId)
  .sort();
/** New manifest geometry only; no old world is silently given land, goods or buildings. */
export function seedOpenPremises(
  w: WorldProjection,
  facilityUse = true,
  districts = 1,
  openResidence = false,
  townFacilities = false,
) {
  if (!w.materials) throw Error('materials-required-for-premises');
  let premises = emptyPremisesState(PREMISES_POLICY, PUBLIC_LAND_USE_POLICY);
  if (facilityUse)
    premises = applyPremisesEvent(premises, {
      type: 'PremisesFacilityUseEnabled',
      policy: PREMISES_FACILITY_USE_POLICY,
    });
  if (openResidence)
    premises = applyPremisesEvent(premises, {
      type: 'PremisesOpenResidenceEnabled',
      policy: PREMISES_OPEN_RESIDENCE_POLICY,
    });
  if (townFacilities) {
    if (!facilityUse) throw Error('town-facilities-require-facility-use');
    premises = applyPremisesEvent(premises, {
      type: 'PremisesTownFacilitiesEnabled',
      policy: TOWN_FACILITIES_POLICY,
    });
  }
  for (let district = 1; district <= districts; district += 1) {
    for (const site of districtConstructionSites(w, district))
      premises = applyPremisesEvent(premises, { type: 'ConstructionSiteRegistered', site });
    if (townFacilities)
      for (const endowment of districtFacilityEndowments(w, district))
        premises = applyPremisesEvent(premises, { type: 'ServiceFacilityEndowed', endowment });
  }
  const materials = w.materials.reservations
    ? w.materials
    : applyMaterialCommit(w.materials, [
        { type: 'MaterialReservationsEnabled', policy: MATERIAL_RESERVATIONS_POLICY },
      ]).state;
  return { premises, materials };
}
/**
 * Each district's open land: one site at its square and one at its production place. District k's
 * sites depend only on k, so a district added later gets the same land.
 */
export function districtConstructionSites(w: WorldProjection, district: number) {
  return SITE_PARENTS.map((parent, i) => {
    const l = w.locations[townDistrictLocationId(parent, district)];
    if (l?.connections === undefined) throw Error('construction-site-parent-location-missing');
    return {
      id: townDistrictLocationId(`public-site-${i + 1}`, district),
      parentLocationId: l.locationId,
      usableFloorArea: 400,
      occupiedFloorArea: 0,
      reservedFloorArea: 0,
      accessTravelMs: 60000,
      revision: 1,
      source: 'scenario-seed' as const,
      sourceId: CONSTRUCTION_SITE_SEED_VERSION,
    };
  });
}

/**
 * The stations each district's seeded places start with under town-facilities-v1, sized against
 * the district's 40 residents (town-districts-v1) and each place's room capacity: the clinic (room
 * for 20) has 5 care stations, one per 8 residents; the school (40) has 20 teaching stations, one
 * per 2; the workshop (45) has 15 processing workstations, one per 2.7, beside its 16 gathering
 * slots. Enough for a 40-resident district to work in shifts from day one; a district grown toward
 * 100 has one care station per 20, one teaching station per 5 and one workstation per 6.7, and more
 * capacity has to be built.
 */
export const TOWN_FACILITY_ENDOWMENT = {
  clinic: { careStations: 5, teachingStations: 0, workstations: 0 },
  school: { careStations: 0, teachingStations: 20, workstations: 0 },
  workshop: { careStations: 0, teachingStations: 0, workstations: 15 },
} as const;
export function districtFacilityEndowments(
  w: WorldProjection,
  district: number,
): ServiceFacilityEndowment[] {
  return Object.entries(TOWN_FACILITY_ENDOWMENT).map(([place, stations]) => {
    const locationId = townDistrictLocationId(place, district);
    if (!w.locations[locationId]) throw Error('town-facility-place-missing');
    return {
      locationId,
      ...stations,
      source: 'scenario-seed' as const,
      sourceId: TOWN_FACILITIES_POLICY.version,
    };
  });
}
