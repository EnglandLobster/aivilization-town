/**
 * Block Ⅱ's `metro-town-2024-v4` clause: district administration (the CBD and west residential
 * district offices; RFC W4 §9 开局宪制, D13).
 *
 * Owned by block Ⅱ. `METRO_V4_DISTRICT_ADMIN` stays `undefined` while the Wave 0 skeleton seam pins
 * the metro profile with every W4 key off; the filled clause is `metroV4DistrictAdminClause`.
 */
import type { W4MetroTerms } from '@aivilization/world';
import type { MetroV4OpeningSector } from '../calibration/openingSector';

export const METRO_V4_DISTRICT_ADMIN: Pick<W4MetroTerms, 'districtAdmin'> | undefined = undefined;

/** The two district offices; the component ids match the scoped institutions in `w3Adapt`. */
export const METRO_V4_DISTRICT_OFFICES = [
  {
    officeId: 'office-district-cbd',
    componentId: 'institution-district-cbd',
    districtId: 'district-cbd',
  },
  {
    officeId: 'office-district-west',
    componentId: 'institution-district-west',
    districtId: 'district-west-residential',
  },
] as const;

export function metroV4DistrictAdminClause(
  sector: MetroV4OpeningSector,
): Pick<W4MetroTerms, 'districtAdmin'> {
  const residents = Object.keys(sector.residentDistricts).sort();
  return {
    districtAdmin: {
      version: 'district-administration-v1',
      offices: METRO_V4_DISTRICT_OFFICES.map((office) => {
        // The opening holder: the first registered resident of the district (seats otherwise vacant
        // until an election by the district's residents).
        const holder = residents.find((id) => sector.residentDistricts[id] === office.districtId);
        return {
          ...office,
          acts: ['plot-permit', 'service-roster', 'service-fee', 'bus-stop'],
          seats: 3,
          ...(holder === undefined ? {} : { openingHolderIds: [holder] }),
        };
      }),
    },
  };
}
