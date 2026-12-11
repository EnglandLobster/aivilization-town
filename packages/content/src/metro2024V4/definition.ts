/**
 * `metro-town-2024-v4`: the W4 five-district metro definition (RFC W4 §9 D14), published at W4.F.
 *
 * One immutable definition per (N, seed); the canonical slice is N = 500 with the default seed and
 * its digest is pinned in `w4Seams.test.ts`. The definition reuses the county v2 catalogue (goods,
 * recipes, occupations, institutions and feature terms: "复用 v3 目录"), lays out the five
 * districts (`spatial.ts`), founds the seeded opening (`opening.ts`) and mounts every block's
 * clauses:
 *
 * - block Ⅱ's W3 adaptation to five districts (`clauses/w3Adapt.ts`) and its `w4.metro` part (tax,
 *   tiered services, branches, district offices, the opening sector);
 * - block Ⅰ's banking calibration (regulator, charter with the two opening CBD banks, window,
 *   deposit insurance, resolution) and insolvency v2 with pledge enforcement;
 * - block Ⅲ's brain tiers and scale engine.
 *
 * It does not mount the county's W1/W2 parts: those describe the county's own parcels, leases,
 * firms and contracts, and a metro W1/W2 (parcels, opening balance sheet, charter kernel subject,
 * visitors, partnerships) is content still to be generated (`specs/SOCIETY_STATUS.md` §22), so the
 * W3 keys that need W1 land/patents stay off here. The housing land-value signal reads residents'
 * own cash, never the outside AMM pools (W3 soak P1-1). Every feature key stays default-off in the
 * registry: only a town founded from this definition enables them.
 */
import type { OpeningCommercialBank } from '@aivilization/credit';
import type { TownDefinition, W4MetroTerms, W4Terms } from '@aivilization/world';
import { countyTownV2DefinitionFor } from '../countyTown2024V2';
import { deepFreeze } from '../deepFreeze';
import { METRO_V4_BANKING_CALIBRATION } from './clauses/banking';
import { METRO_V4_INSOLVENCY_CALIBRATION } from './clauses/insolvency';
import { metroV4FiscalClause } from './clauses/fiscal';
import { METRO_V4_SERVICES_CLAUSE } from './clauses/services';
import { metroV4BranchesClause } from './clauses/branches';
import { metroV4DistrictAdminClause } from './clauses/districtAdmin';
import { metroV4W3Clause } from './clauses/w3Adapt';
import { METRO_V4_BRAIN_TERMS } from './clauses/brainTiers';
import { metroV4OpeningSector, type MetroV4OpeningSector } from './calibration/openingSector';
import { METRO_V4_FLOOR_PRICE_PER_M2, METRO_V4_UNIT_AREA_M2 } from './calibration/parameters';
import { METRO_V4_DEFAULT_SEED, metroV4DefinitionId, metroV4Opening } from './opening';
import { metroV4ScaleRow, type MetroV4Size } from './scale';
import { metroV4Places, metroV4Spatial } from './spatial';

/** Paid-in capital of each opening commercial bank: 2 000 000 yuan (≥ the 500 000 floor). */
export const METRO_V4_OPENING_BANK_CAPITAL_CENTS = 200_000_000;

/**
 * The metro's housing land-value calibration (W3 soak P1-1): the liquidity input is the cash the
 * residents in a region hold (`domestic-cash`), never an outside AMM pool's depth, and one index
 * point adds 0.03 yuan an hour, so a full-index district costs about 1 yuan an hour (≈ 24 yuan a
 * day, under a fifth of the 120–216 yuan opening day wage) instead of the 15–25 yuan an hour the
 * soak recorded.
 */
export const METRO_V4_LAND_VALUE_COEFFICIENT_PER_HOUR = 0.03;

/** Block Ⅱ's `w4.metro` part for one opening sector. */
export function metroV4MetroTerms(sector: MetroV4OpeningSector): W4MetroTerms {
  return {
    ...metroV4FiscalClause(sector),
    ...METRO_V4_SERVICES_CLAUSE,
    ...metroV4BranchesClause(sector),
    ...metroV4DistrictAdminClause(sector),
    openingSector: { version: 'metro-opening-sector-v1', enterprises: sector.enterprises },
  };
}

/**
 * The opening commercial banks: one per CBD bank place, each with one officer who is a CBD
 * resident holding no other opening post (no firm, no district office), taken from the end of
 * the district's opening order so the sector's seeded picks never move.
 */
export function metroV4OpeningBanks(
  n: MetroV4Size,
  seed: string,
  sector: MetroV4OpeningSector,
): readonly OpeningCommercialBank[] {
  const places = metroV4Places(n).filter(
    (place) => place.districtId === 'district-cbd' && place.locationId.startsWith('cbd-bank-'),
  );
  const busy = new Set<string>();
  for (const enterprise of sector.enterprises) {
    busy.add(enterprise.ownerId);
    for (const id of enterprise.employeeIds) busy.add(id);
  }
  const residents = metroV4Opening(n, seed).residents;
  const cbd = residents.filter((resident) => resident.districtId === 'district-cbd');
  // The first registered CBD resident sits in the district office (`clauses/districtAdmin.ts`).
  const free = cbd
    .slice(1)
    .map((resident) => resident.id)
    .filter((id) => !busy.has(id))
    .reverse();
  const banks = places.slice(0, metroV4ScaleRow(n).commercialBanks);
  if (free.length < banks.length) throw new Error('metro-v4-opening-banks:no-free-officer');
  return banks.map((place, index) => ({
    bankId: `mtv4-bank-${String.fromCharCode(97 + index)}`,
    name: `商业银行${'甲乙丙丁'[index] ?? index + 1}`,
    headOfficePlaceId: place.locationId,
    paidInCapitalCents: METRO_V4_OPENING_BANK_CAPITAL_CENTS,
    officerIds: [free[index]!],
  }));
}

/**
 * The opening sector with every opening bank's head office on the property register: a bank holds
 * non-residential premises like any firm, so the fiscal ledger assesses them (paid from its vault).
 */
export function metroV4SectorWithBanks(
  sector: MetroV4OpeningSector,
  banks: readonly OpeningCommercialBank[],
): MetroV4OpeningSector {
  const area = METRO_V4_UNIT_AREA_M2['银行'] ?? 100;
  return {
    ...sector,
    register: [
      ...sector.register,
      ...banks.map((bank) => ({
        holdingId: `holding:${bank.bankId}`,
        holderId: bank.bankId,
        placeId: bank.headOfficePlaceId,
        residential: false,
        value: area * METRO_V4_FLOOR_PRICE_PER_M2['district-cbd'],
        valueFactId: `opening-registration:holding:${bank.bankId}`,
      })),
    ],
  };
}

/** The assembled W4 part of one (N, seed): banking, metro and brain. */
export function metroV4W4Terms(
  n: MetroV4Size,
  seed: string,
  sector: MetroV4OpeningSector = metroV4OpeningSector(n, seed),
): W4Terms {
  const openingBanks = metroV4OpeningBanks(n, seed, sector);
  return {
    banking: {
      ...METRO_V4_BANKING_CALIBRATION,
      bank: {
        ...METRO_V4_BANKING_CALIBRATION.bank,
        openingBanks,
      },
      ...METRO_V4_INSOLVENCY_CALIBRATION,
    },
    metro: metroV4MetroTerms(metroV4SectorWithBanks(sector, openingBanks)),
    brain: METRO_V4_BRAIN_TERMS,
  };
}

/**
 * The metro skeleton for one (N, seed): the catalogue, the five districts and the opening, with no
 * W3/W4 part. Derived test definitions and the engine benchmarks start from here.
 */
export function metroTownV4SkeletonFor(
  n: MetroV4Size,
  seed: string = METRO_V4_DEFAULT_SEED,
): TownDefinition {
  const opening = metroV4Opening(n, seed);
  // The county v2 catalogue: its goods, recipes, occupations, institutions and feature terms. Its
  // W1/W2 parts describe the county's own parcels, leases and firms, so the metro does not mount them.
  const { w1: _w1, w2: _w2, ...catalogue } = countyTownV2DefinitionFor(150);
  void _w1;
  void _w2;
  return deepFreeze({
    ...catalogue,
    id: metroV4DefinitionId(n, seed),
    spatial: metroV4Spatial(n),
    founding: {
      ...catalogue.founding,
      endowment: {
        ...catalogue.founding.endowment,
        treasury: Math.round(n * 9_000),
        bankReserves: Math.round(n * 2_400),
      },
      population: {
        kind: 'explicit',
        residents: opening.residents.map(({ districtId: _districtId, ...resident }) => {
          void _districtId;
          return resident;
        }),
        households: [],
      },
    },
    scale: { capacity: { districtMaxResidents: n, townMaxResidents: n } },
  } satisfies TownDefinition);
}

/** The canonical metro definition for one (N, seed), every block clause mounted. */
export function metroTownV4DefinitionFor(
  n: MetroV4Size,
  seed: string = METRO_V4_DEFAULT_SEED,
): TownDefinition {
  const skeleton = metroTownV4SkeletonFor(n, seed);
  const sector = metroV4OpeningSector(n, seed);
  const w4 = metroV4W4Terms(n, seed, sector);
  const survival = skeleton.society.survival;
  return deepFreeze({
    ...skeleton,
    society: {
      ...skeleton.society,
      survival: {
        ...survival,
        residentialUpkeep: {
          ...survival.residentialUpkeep,
          landValueCoefficientPerHour: METRO_V4_LAND_VALUE_COEFFICIENT_PER_HOUR,
        },
        landValue: { ...survival.landValue, liquiditySource: 'domestic-cash' },
      },
    },
    w3: metroV4W3Clause(n, sector, w4.metro!.tax!.openingAnnualRevenue),
    w4,
  } satisfies TownDefinition);
}
