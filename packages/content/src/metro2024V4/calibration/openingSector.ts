/**
 * The `metro-town-2024-v4` opening sector generator (block Ⅱ calibration, RFC W4 §9 规模表).
 *
 * Pure and seeded: the same (N, seed) always yields the same firms. It lays out, over the places
 * and residents the Wave 0 skeleton generates:
 *
 * - one operator per public facility (each clinic, hospital, school, vocational college and research
 *   institute), staffed in the facility tier's occupation and stocked with its consumables;
 * - ordinary firms in the remaining non-residential places (one unit per firm, cycling the places
 *   when the scale table asks for more firms than places), up to the table's enterprise count;
 * - the table's number of multi-branch chains (2–4 branches each, across districts, the first being
 *   the head), each with the stock its head holds to supply its branches;
 * - the opening registration of every non-residential holding (one per firm unit and branch), at
 *   its floor area times the district's floor price: the value the property-holding tax reads.
 *
 * Owners and staff are distinct residents drawn in a seeded order; nobody holds two opening jobs.
 * Data only: the world founds these records through the ordinary enterprise state.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import type { MetroOpeningEnterprise, W4MetroTerms } from '@aivilization/world';
import { deepFreeze } from '../../deepFreeze';
import { metroV4Opening } from '../opening';
import { metroV4ScaleRow, type MetroV4Size } from '../scale';
import { METRO_V4_DISTRICTS, metroV4Places, type MetroV4DistrictId } from '../spatial';
import {
  METRO_V4_CHAIN_OPENING,
  METRO_V4_FACILITY_OPERATORS,
  METRO_V4_FIRM_CASH_BAND,
  METRO_V4_FIRM_OCCUPATION,
  METRO_V4_FLOOR_PRICE_PER_M2,
  METRO_V4_UNIT_AREA_M2,
} from './parameters';

/** One opening registration (the tax clause's own record type, reached through `world`). */
export type MetroV4HoldingRegistration = NonNullable<
  NonNullable<W4MetroTerms['tax']>['openingRegister']
>[number];

export type MetroV4OpeningNetwork = {
  readonly enterpriseId: string;
  readonly branches: readonly { readonly branchId: string; readonly placeId: string }[];
};

export type MetroV4OpeningSector = {
  readonly n: MetroV4Size;
  readonly seed: string;
  readonly enterprises: readonly MetroOpeningEnterprise[];
  readonly networks: readonly MetroV4OpeningNetwork[];
  readonly register: readonly MetroV4HoldingRegistration[];
  /** Resident → district, as the skeleton housed them (the district offices read it). */
  readonly residentDistricts: Readonly<Record<string, MetroV4DistrictId>>;
};

const draw = (seed: string, key: string): number =>
  Number.parseInt(canonicalJsonDigest({ seed, key }).slice(0, 8), 16);

/** The opening sector of one (N, seed). */
export function metroV4OpeningSector(n: MetroV4Size, seed: string): MetroV4OpeningSector {
  const row = metroV4ScaleRow(n);
  const places = metroV4Places(n);
  const residents = metroV4Opening(n, seed).residents;
  const districtOf = new Map(places.map((place) => [place.locationId, place.districtId]));
  const typeOf = new Map(places.map((place) => [place.locationId, place.type]));
  // A seeded order of residents per district: owners and staff are taken from the front.
  const pool = new Map<MetroV4DistrictId, string[]>();
  for (const district of METRO_V4_DISTRICTS) pool.set(district.districtId, []);
  for (const resident of [...residents].sort(
    (a, b) => draw(seed, a.id) - draw(seed, b.id) || a.id.localeCompare(b.id, 'en'),
  ))
    pool.get(resident.districtId)!.push(resident.id);
  const take = (districtId: MetroV4DistrictId): string | undefined => {
    const own = pool.get(districtId)!;
    if (own.length > 0) return own.shift();
    // A district with nobody left draws from the largest remaining pool (a commute, not a move).
    const fallback = [...pool.entries()].sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], 'en'),
    )[0];
    return fallback?.[1].shift();
  };

  const enterprises: MetroOpeningEnterprise[] = [];
  const register: MetroV4HoldingRegistration[] = [];
  const holding = (enterpriseId: string, placeId: string, suffix = ''): void => {
    const districtId = districtOf.get(placeId)!;
    const area = METRO_V4_UNIT_AREA_M2[typeOf.get(placeId)!] ?? 100;
    const holdingId = `holding:${enterpriseId}${suffix}`;
    register.push({
      holdingId,
      holderId: enterpriseId,
      placeId,
      residential: false,
      value: area * METRO_V4_FLOOR_PRICE_PER_M2[districtId],
      valueFactId: `opening-registration:${holdingId}`,
    });
  };

  // 1. One operator per public facility.
  for (const place of places) {
    const operator = METRO_V4_FACILITY_OPERATORS[place.type];
    if (operator === undefined) continue;
    const staff: string[] = [];
    for (let index = 0; index < operator.staff; index += 1) {
      const id = take(place.districtId);
      if (id !== undefined) staff.push(id);
    }
    if (staff.length === 0) continue;
    const enterpriseId = `mtv4-e-${place.locationId}`;
    enterprises.push({
      enterpriseId,
      name: place.name,
      ownerId: staff[0]!,
      occupationName: operator.occupation,
      placeId: place.locationId,
      balance: operator.balance,
      inventory: { ...operator.stock },
      employeeIds: staff,
    });
    holding(enterpriseId, place.locationId);
  }

  // 2. Ordinary firms in the non-residential places that carry a firm occupation.
  const firmPlaces = places.filter((place) => METRO_V4_FIRM_OCCUPATION[place.type] !== undefined);
  const ordinaryCount = Math.max(0, row.enterprises - enterprises.length);
  const ordinary: MetroOpeningEnterprise[] = [];
  for (let index = 0; index < ordinaryCount && firmPlaces.length > 0; index += 1) {
    const place = firmPlaces[index % firmPlaces.length]!;
    const owner = take(place.districtId);
    if (owner === undefined) break;
    const staff = [owner];
    const extra = draw(seed, `staff:${index}`) % 3;
    for (let k = 0; k < extra; k += 1) {
      const id = take(place.districtId);
      if (id !== undefined) staff.push(id);
    }
    const enterpriseId = `mtv4-e${String(index + 1).padStart(3, '0')}`;
    const band = METRO_V4_FIRM_CASH_BAND;
    ordinary.push({
      enterpriseId,
      name: `${place.name}${index < firmPlaces.length ? '' : index + 1}`,
      ownerId: owner,
      occupationName: METRO_V4_FIRM_OCCUPATION[place.type]!,
      placeId: place.locationId,
      // Drawn in whole yuan inside the band, recorded in cents.
      balance:
        band.minimum + 100 * (draw(seed, `cash:${index}`) % ((band.maximum - band.minimum) / 100)),
      inventory: {},
      employeeIds: staff,
    });
    holding(enterpriseId, place.locationId);
  }

  // 3. Multi-branch chains: retail firms of the old core, CBD or south, branching across districts.
  const chainTypes = new Set(['面馆', '日杂店', '超市', '食堂']);
  const heads = ordinary
    .filter((firm) => chainTypes.has(typeOf.get(firm.placeId)!))
    .slice(0, row.multiBranchEnterprises);
  const usedBranchPlaces = new Set<string>();
  const networks: MetroV4OpeningNetwork[] = [];
  const retailPlaces = firmPlaces.filter((place) => chainTypes.has(place.type));
  heads.forEach((head, chainIndex) => {
    const branchCount = 2 + (chainIndex % 3);
    const headDistrict = districtOf.get(head.placeId)!;
    const branches = [{ branchId: `${head.enterpriseId}-head`, placeId: head.placeId }];
    usedBranchPlaces.add(head.placeId);
    for (const place of retailPlaces) {
      if (branches.length >= branchCount) break;
      if (place.districtId === headDistrict || usedBranchPlaces.has(place.locationId)) continue;
      if (branches.some((branch) => districtOf.get(branch.placeId) === place.districtId)) continue;
      usedBranchPlaces.add(place.locationId);
      branches.push({
        branchId: `${head.enterpriseId}-${place.locationId}`,
        placeId: place.locationId,
      });
      holding(head.enterpriseId, place.locationId, `@${place.locationId}`);
    }
    networks.push({ enterpriseId: head.enterpriseId, branches });
  });
  const chainIds = new Set(networks.map((network) => network.enterpriseId));
  for (const firm of ordinary)
    enterprises.push(
      chainIds.has(firm.enterpriseId)
        ? {
            ...firm,
            balance: METRO_V4_CHAIN_OPENING.balance,
            inventory: { ...METRO_V4_CHAIN_OPENING.stock },
          }
        : firm,
    );

  return deepFreeze({
    n,
    seed,
    enterprises,
    networks,
    register,
    residentDistricts: Object.fromEntries(
      residents.map((resident) => [resident.id, resident.districtId]),
    ),
  });
}
