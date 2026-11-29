import {
  emptyPremisesState,
  applyPremisesEvent,
  PREMISES_POLICY,
  PUBLIC_LAND_USE_POLICY,
  PREMISES_FACILITY_USE_POLICY,
  PREMISES_OPEN_RESIDENCE_POLICY,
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
  for (let district = 1; district <= districts; district += 1)
    for (const site of districtConstructionSites(w, district))
      premises = applyPremisesEvent(premises, { type: 'ConstructionSiteRegistered', site });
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
