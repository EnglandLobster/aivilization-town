/**
 * Who holds each home when a g2 town opens (`opening-tenure-v1`, owner decision 2026-12-13).
 *
 * The county opening wrote every home and shop as a lease of public land and no title anywhere, so
 * nothing could be sold or mortgaged, and its residence leases recorded a rent no one collected.
 * Here the opening is read as it is written:
 * - a household whose opening says it rents lives under a real tenancy with its real landlord
 *   (the fishbowl's h12 rents her room from h14; the two months she owes are that tenancy's
 *   arrears), and the landlord holds the home's title;
 * - every other home is the household's own: its building title is registered to the household's
 *   head (the first partner, else the eldest adult), and its public residence lease is gone;
 * - a firm's land stays leased from the town, which now collects that rent at each due instant;
 *   the opening months are staggered (each lease came into force on its own day), so the first
 *   rents fall due across the first month rather than all on day 30.
 *
 * Generation-2 only: generation-1 definitions keep their openings byte for byte.
 */
import { createSeededRandom } from '@aivilization/sim-core';
import type { ResidencePermitTerms } from '@aivilization/society';
import type { OpeningTenancy, OpeningTenureTerms, TownDefinition } from '@aivilization/world';
import type { CountyOpening } from './base';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Target share of working-age adults living in rented (non-owned) homes at opening. */
export const G2_OPENING_TENANT_ADULT_SHARE = 0.33;
/** Monthly rent bounds in cents (300–600 yuan/month, county-town rental level). */
export const G2_OPENING_MIN_RENT_CENTS = 30_000;
export const G2_OPENING_MAX_RENT_CENTS = 60_000;

/** The home parcel of a household in the county openings. */
export const homeParcelOf = (householdId: string) => `parcel-h-${householdId}`;

/** The household's head: its first partner, else its eldest adult, else its first member. */
function headOf(opening: CountyOpening, householdId: string): string {
  const household = opening.households.find((entry) => entry.householdId === householdId)!;
  if (household.partnerIds !== undefined) return household.partnerIds[0];
  const adults = household.memberIds
    .map((id) => opening.residents.find((resident) => resident.id === id)!)
    .filter((resident) => resident.lifeStage === 'adult' || resident.lifeStage === 'elder')
    .sort((a, b) => b.ageDays - a.ageDays || a.id.localeCompare(b.id));
  return adults[0]?.id ?? household.memberIds[0]!;
}

/**
 * Deterministically select the tenant households for a generation-2 opening (single source of
 * truth shared between cash-tier calibration and `opening-tenure-v1` leases).
 *
 * Priority: households with fewest enterprise owners first (so firm owners stay homeowners in
 * 150/300 bands), then households with unemployed working-age adults, then seeded random order,
 * stopping once tenant-household working-age adults reach `targetAdultShare` (default ~33%).
 */
export function g2OpeningTenantHouseholds(
  opening: CountyOpening,
  seed: string,
  targetAdultShare: number = G2_OPENING_TENANT_ADULT_SHARE,
): ReadonlySet<string> {
  const residentById = new Map(opening.residents.map((resident) => [resident.id, resident]));
  const ownerIds = new Set(opening.enterprises.map((enterprise) => enterprise.ownerId));
  const isWorkingAdult = (id: string) => {
    const r = residentById.get(id);
    return r !== undefined && r.lifeStage === 'adult' && !r.retired;
  };
  const totalAdults = opening.residents.filter((r) => r.lifeStage === 'adult' && !r.retired).length;
  const targetAdults = Math.round(totalAdults * targetAdultShare);
  if (targetAdults <= 0 || opening.households.length <= 1) return new Set();

  const rng = createSeededRandom(`${seed}:g2-tenants:${opening.n}`);
  const ranked = opening.households
    .map((household) => {
      const members = household.memberIds;
      const ownerCount = members.filter((id) => ownerIds.has(id)).length;
      const workingAdults = members.filter(isWorkingAdult);
      const unemployedCount = workingAdults.filter(
        (id) => residentById.get(id)?.job === null,
      ).length;
      return {
        householdId: household.householdId,
        ownerCount,
        adultCount: workingAdults.length,
        unemployedCount,
        tie: rng.nextFloat(),
      };
    })
    .filter((entry) => entry.adultCount > 0)
    .sort(
      (a, b) =>
        a.ownerCount - b.ownerCount ||
        b.unemployedCount - a.unemployedCount ||
        a.tie - b.tie ||
        a.householdId.localeCompare(b.householdId, 'en'),
    );

  // Always keep at least one household as a homeowner landlord pool.
  const maxTenants = Math.max(1, opening.households.length - 1);
  const selected = new Set<string>();
  let tenantAdults = 0;
  for (const entry of ranked) {
    if (selected.size >= maxTenants) break;
    if (tenantAdults >= targetAdults) break;
    if (
      tenantAdults > 0 &&
      Math.abs(tenantAdults + entry.adultCount - targetAdults) >
        Math.abs(tenantAdults - targetAdults) + 1
    )
      continue;
    selected.add(entry.householdId);
    tenantAdults += entry.adultCount;
  }
  return selected;
}

/**
 * Build real, balanced, conserved monthly rental tenancies (`OpeningTenancy[]`) for the tenant
 * households of a generation-2 opening. Landlords are real homeowner heads (preferring firm
 * owners) from other households; rents are 300–600 yuan/month with staggered first due dates.
 */
export function buildG2OpeningTenancies(
  opening: CountyOpening,
  seed: string,
): readonly OpeningTenancy[] {
  const tenantHouseholds = g2OpeningTenantHouseholds(opening, seed);
  if (tenantHouseholds.size === 0) return [];
  const residentById = new Map(opening.residents.map((resident) => [resident.id, resident]));
  const ownerIds = new Set(opening.enterprises.map((enterprise) => enterprise.ownerId));
  const homeownerHouseholds = opening.households
    .filter((household) => !tenantHouseholds.has(household.householdId))
    .sort((a, b) => {
      const aHasOwner = a.memberIds.some((id) => ownerIds.has(id)) ? 0 : 1;
      const bHasOwner = b.memberIds.some((id) => ownerIds.has(id)) ? 0 : 1;
      return aHasOwner - bHasOwner || a.householdId.localeCompare(b.householdId, 'en');
    });
  if (homeownerHouseholds.length === 0) return [];
  const landlords = homeownerHouseholds.map((household) => {
    const ownerMember = household.memberIds.find((id) => ownerIds.has(id));
    return ownerMember ?? headOf(opening, household.householdId);
  });

  const rng = createSeededRandom(`${seed}:g2-tenancy-terms:${opening.n}`);
  const tenants = opening.households
    .filter((household) => tenantHouseholds.has(household.householdId))
    .sort((a, b) => a.householdId.localeCompare(b.householdId, 'en'));

  return tenants.map((household, index) => {
    const landlordId = landlords[index % landlords.length]!;
    // Prefer a non-owner working-age adult in the tenant household as the named lessee.
    const lesseeCandidate = household.memberIds.find((id) => {
      const r = residentById.get(id);
      return r !== undefined && r.lifeStage === 'adult' && !r.retired && !ownerIds.has(id);
    });
    const tenantId = lesseeCandidate ?? headOf(opening, household.householdId);
    // Whole 50-yuan increments in 300–600 yuan/month.
    const steps = Math.round((G2_OPENING_MAX_RENT_CENTS - G2_OPENING_MIN_RENT_CENTS) / 5_000) + 1;
    const monthlyRent = G2_OPENING_MIN_RENT_CENTS + Math.floor(rng.nextFloat() * steps) * 5_000;
    // Stagger first rent due across days 3–27 so rent pressure appears steadily in month one.
    // Six monthly payments plus the stay deed = 7 legs, within agreements-v1's leg limit.
    const firstDueAt = (3 + ((index * 5) % 25)) * DAY_MS + 9 * HOUR_MS;
    const months = 6;
    return {
      id: `g2-tn-${household.householdId}`,
      landlordId,
      tenantId,
      parcelId: homeParcelOf(household.householdId),
      locationId: household.residenceLocationId,
      monthlyRent,
      firstDueAt,
      until: firstDueAt + (months - 1) * 30 * DAY_MS + DAY_MS,
    };
  });
}

/** The definition with the opening's tenure: titles, tenancies, the town's land rent collected. */
export function withOpeningTenure(
  definition: TownDefinition,
  opening: CountyOpening,
  tenancies: readonly OpeningTenancy[],
  /** The calibrated monthly rent of a firm's land lease, by lessee; absent: the opening's. */
  landRents: ReadonlyMap<string, number> = new Map(),
): TownDefinition {
  const landlordOf = new Map(tenancies.map((tenancy) => [tenancy.parcelId, tenancy.landlordId]));
  const titles = opening.households
    .map((household) => {
      const parcelId = homeParcelOf(household.householdId);
      return {
        parcelId,
        holderId: landlordOf.get(parcelId) ?? headOf(opening, household.householdId),
      };
    })
    .sort((a, b) => a.parcelId.localeCompare(b.parcelId));
  const permit: ResidencePermitTerms = {
    version: 'residence-permit-v1',
    homes: opening.households
      .map((household) => ({
        parcelId: homeParcelOf(household.householdId),
        locationId: household.residenceLocationId,
      }))
      .sort((a, b) => a.parcelId.localeCompare(b.parcelId)),
  };
  const tenure: OpeningTenureTerms = {
    version: 'opening-tenure-v1',
    titles,
    tenancies,
    publicRent: 'collected',
  };
  const land = definition.w1?.land;
  const production = (land?.leases ?? [])
    .filter((lease) => lease.use !== 'residence')
    .sort((a, b) => a.leaseId.localeCompare(b.leaseId));
  const leases = production.map((lease, index) => ({
    ...lease,
    rentPerPeriod: landRents.get(lease.lesseeId) ?? lease.rentPerPeriod,
    due: {
      ...lease.due,
      firstDueAt: (1 + ((index * 3) % 28)) * DAY_MS + 9 * HOUR_MS,
    },
  }));
  // The rents people can hear of are the ones somebody pays: these tenancies and these leases, not
  // the county's monitoring rents the base definition opens its districts with.
  const placeOfFirm = new Map(opening.enterprises.map((firm) => [firm.id, firm.placeId]));
  const districts = definition.w3?.districts;
  const paid = [
    ...tenancies.map(({ id, locationId, monthlyRent }) => ({ id, locationId, monthlyRent })),
    ...leases.map(({ leaseId, lesseeId, rentPerPeriod }) => ({
      id: leaseId,
      locationId: placeOfFirm.get(lesseeId),
      monthlyRent: rentPerPeriod,
    })),
  ];
  const openingRents = paid.flatMap(({ id, locationId, monthlyRent }) => {
    const district = districts?.districts.find(
      ({ placeIds }) => locationId !== undefined && placeIds.includes(locationId),
    );
    return district === undefined || locationId === undefined
      ? []
      : [
          {
            factId: `rent-${id}`,
            districtId: district.districtId,
            placeId: locationId,
            monthlyRent,
            at: 0,
            source: 'opening-slice' as const,
          },
        ];
  });
  return {
    ...definition,
    ...(definition.w3 === undefined || districts === undefined
      ? {}
      : { w3: { ...definition.w3, districts: { ...districts, openingRents } } }),
    society: {
      ...definition.society,
      housing: {
        ...definition.society.housing,
        assignment: { ...definition.society.housing.assignment, permit },
      },
    },
    ...(definition.w1 === undefined || land === undefined
      ? {}
      : {
          w1: {
            ...definition.w1,
            land: {
              ...land,
              // Homes are titles now; the town's land leases are the firms'. Each came into force
              // on its own day: the first rent falls due on day 2, 5, 8 … at 09:00.
              leases,
            },
          },
        }),
    gen2: { ...definition.gen2!, tenure },
  };
}
