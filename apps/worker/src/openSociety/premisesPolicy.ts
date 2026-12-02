import {
  emptyPremisesState,
  applyPremisesEvent,
  createPremisesPolicy,
  PUBLIC_LAND_USE_POLICY,
  PREMISES_FACILITY_USE_POLICY,
  PREMISES_OPEN_RESIDENCE_POLICY,
  TOWN_FACILITIES_POLICY,
  type PremisesTerms,
  type ServiceFacilityEndowment,
} from '@aivilization/premises';
import { applyMaterialCommit, MATERIAL_RESERVATIONS_POLICY } from '@aivilization/materials';
import type { TownSettlement, WorldProjection } from '@aivilization/world';
export const CONSTRUCTION_SITE_SEED_VERSION = 'explicit-construction-sites-v1';
/** New manifest geometry only; no old world is silently given land, goods or buildings. */
export function seedOpenPremises(
  w: WorldProjection,
  options: {
    readonly facilityUse: boolean;
    readonly openResidence: boolean;
    readonly townFacilities: boolean;
  },
  settlements: readonly TownSettlement[],
  terms: PremisesTerms,
) {
  if (!w.materials) throw Error('materials-required-for-premises');
  const { facilityUse, openResidence, townFacilities } = options;
  let premises = emptyPremisesState(createPremisesPolicy(terms.policy), PUBLIC_LAND_USE_POLICY);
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
  for (const settlement of settlements) {
    for (const site of settlementConstructionSites(w, settlement, terms))
      premises = applyPremisesEvent(premises, { type: 'ConstructionSiteRegistered', site });
    if (townFacilities)
      for (const endowment of settlementFacilityEndowments(w, settlement, terms))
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
 * A settlement's open land (`premises.sites`): one site at each of its places of the site kinds, in
 * template-ID order (v0: its square and its production place). A settlement's sites depend only on
 * that settlement, so one added later gets the same land.
 */
export function settlementConstructionSites(
  w: WorldProjection,
  settlement: TownSettlement,
  terms: PremisesTerms,
) {
  const kinds = new Set(terms.sites.placeKinds);
  return settlement.places
    .filter(({ location }) => kinds.has(location.kind))
    .sort((a, b) => (a.templateId < b.templateId ? -1 : a.templateId > b.templateId ? 1 : 0))
    .map(({ location }, i) => {
      const l = w.locations[location.locationId];
      if (l?.connections === undefined) throw Error('construction-site-parent-location-missing');
      return {
        id: settlement.localId(`public-site-${i + 1}`),
        parentLocationId: l.locationId,
        usableFloorArea: terms.sites.usableFloorArea,
        occupiedFloorArea: 0,
        reservedFloorArea: 0,
        accessTravelMs: terms.sites.accessTravelMs,
        revision: 1,
        source: 'scenario-seed' as const,
        sourceId: CONSTRUCTION_SITE_SEED_VERSION,
      };
    });
}

/**
 * The stations a settlement's places start with under town-facilities-v1 (`premises.facilities`):
 * each place of a listed kind gets that kind's stations, in the listed order.
 */
export function settlementFacilityEndowments(
  w: WorldProjection,
  settlement: TownSettlement,
  terms: PremisesTerms,
): ServiceFacilityEndowment[] {
  return terms.facilities.flatMap(({ placeKind, careStations, teachingStations, workstations }) =>
    settlement.places
      .filter(({ location }) => location.kind === placeKind)
      .map(({ location }) => {
        if (!w.locations[location.locationId]) throw Error('town-facility-place-missing');
        return {
          locationId: location.locationId,
          careStations,
          teachingStations,
          workstations,
          source: 'scenario-seed' as const,
          sourceId: TOWN_FACILITIES_POLICY.version,
        };
      }),
  );
}
