/**
 * Whose a place is, who has it on a lease, and who trades in it: three things, each read from its own
 * record. Letting asks only the first (and, for a bed in an inn, who keeps the inn): a firm in the
 * town's shop is a tenant there, or was, and never its landlord.
 */
import {
  isLetByNumber,
  type ServiceAssetRef,
  type ServiceUseRightGrant,
} from '@aivilization/services';
import type { ShopfrontTerms } from '@aivilization/premises';
import {
  BUILDERS_PARTY,
  builtPlaces,
  enterprisePartyId,
  firmAt,
  propertyRegistryOf,
  serviceStateOf,
  settlementOf,
  TOWN_PARTY,
  type TownDefinition,
  type WorldProjection,
} from '@aivilization/world';
import { personOfParty } from '../agreements/agreementPolicy';

/** Somebody who may let a place: the account its rent goes to, and who signs for that account. */
export type Letter = {
  readonly holderId: string;
  readonly personId: string;
  /** Where it is on the map. */
  readonly locationId?: string;
};

/** Whose an asset is; several, of a yard with homes of several families; none: it is not to let. */
export function ownersOf(
  world: WorldProjection,
  definition: Pick<TownDefinition, 'society'> | undefined,
  shopfronts: readonly ShopfrontTerms[],
  asset: ServiceAssetRef,
): readonly Letter[] {
  if (settlementOf(world)?.flats[asset.id] !== undefined)
    return [{ holderId: BUILDERS_PARTY, personId: BUILDERS_PARTY, locationId: asset.id }];
  const places = [
    ...(definition?.society.housing.assignment.permit?.homes ?? []),
    ...builtPlaces(world),
  ];
  // One house may be held by several families, each with a title to their part.
  const parcels = new Set([
    asset.id,
    ...places.filter((one) => one.locationId === asset.id).map(({ parcelId }) => parcelId),
  ]);
  const titles = Object.values(propertyRegistryOf(world).records)
    .filter(
      (record) =>
        record.propertyId === asset.id ||
        (record.rightKind === 'building-title' && parcels.has(record.parcelId)),
    )
    .map((record): Letter => {
      const holderId =
        world.enterprises[record.holderId] === undefined
          ? record.holderId
          : enterprisePartyId(record.holderId);
      const locationId = places.find((one) => one.parcelId === record.parcelId)?.locationId;
      return {
        holderId,
        personId: personOfParty(world, holderId),
        ...(locationId === undefined ? {} : { locationId }),
      };
    });
  if (titles.length > 0) return titles;
  return shopfronts.some(({ placeId }) => placeId === asset.id)
    ? [
        {
          holderId: TOWN_PARTY,
          personId: personOfParty(world, TOWN_PARTY),
          locationId: asset.id,
        },
      ]
    : [];
}

/** The firm that keeps an inn: it lets the beds of a place it is in, whoever's the house is. */
export function innkeeperOf(world: WorldProjection, placeId: string): Letter | undefined {
  const firm =
    world.locations[placeId]?.kind === 'residence' &&
    builtPlaces(world).every(({ locationId }) => locationId !== placeId)
      ? firmAt(world, placeId)
      : undefined;
  if (firm === undefined) return undefined;
  const holderId = enterprisePartyId(firm.enterpriseId);
  return { holderId, personId: personOfParty(world, holderId), locationId: placeId };
}

/** The leases of a whole place that run at some time from `from` on, the first to end first. */
export const wholeLeasesOf = (
  world: WorldProjection,
  placeId: string,
  from: number,
): readonly ServiceUseRightGrant[] =>
  Object.values(serviceStateOf(world).useRights)
    .filter(
      (one) =>
        one.status === 'active' &&
        one.locationId === placeId &&
        !isLetByNumber(one) &&
        one.to > from,
    )
    .sort((a, b) => a.to - b.to);
