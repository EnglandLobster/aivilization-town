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
import type { ResidencePermitTerms } from '@aivilization/society';
import type { OpeningTenancy, OpeningTenureTerms, TownDefinition } from '@aivilization/world';
import type { CountyV2Opening } from '../countyTown2024V2';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The home parcel of a household in the county openings. */
export const homeParcelOf = (householdId: string) => `parcel-h-${householdId}`;

/** The household's head: its first partner, else its eldest adult, else its first member. */
function headOf(opening: CountyV2Opening, householdId: string): string {
  const household = opening.households.find((entry) => entry.householdId === householdId)!;
  if (household.partnerIds !== undefined) return household.partnerIds[0];
  const adults = household.memberIds
    .map((id) => opening.residents.find((resident) => resident.id === id)!)
    .filter((resident) => resident.lifeStage === 'adult' || resident.lifeStage === 'elder')
    .sort((a, b) => b.ageDays - a.ageDays || a.id.localeCompare(b.id));
  return adults[0]?.id ?? household.memberIds[0]!;
}

/** The definition with the opening's tenure: titles, tenancies, the town's land rent collected. */
export function withOpeningTenure(
  definition: TownDefinition,
  opening: CountyV2Opening,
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
  return {
    ...definition,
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
              leases: production.map((lease, index) => ({
                ...lease,
                rentPerPeriod: landRents.get(lease.lesseeId) ?? lease.rentPerPeriod,
                due: {
                  ...lease.due,
                  firstDueAt: (1 + ((index * 3) % 28)) * DAY_MS + 9 * HOUR_MS,
                },
              })),
            },
          },
        }),
    gen2: { ...definition.gen2!, tenure },
  };
}
