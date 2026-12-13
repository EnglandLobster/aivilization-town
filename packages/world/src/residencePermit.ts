/**
 * `residence-permit-v1`: who may make a residence their home. A resident may move into a residence
 * only with a right to live there, and the world checks it on every change of residence, whatever
 * path asked for it:
 * - a building title (`property-transfer-v1`) on a home parcel in that residence, which the world
 *   reads from its own property registry and the definition's home map;
 * - a tenancy in force, or registered family living there: records the world does not keep (the
 *   resident agreements and the household registry), so the application supplies them through
 *   `ResidencePermitPort`. Without the port only a title counts (fail closed).
 *
 * Pure reads; no clock, randomness or I/O.
 */
import type { ResidencePermitTerms } from '@aivilization/society';
import { propertyShareOf } from '@aivilization/premises';
import { propertyRegistryOf } from './handlers/property';
import type { WorldProjection } from './projection';

export type ResidencePermitBasis = {
  readonly basis: 'title' | 'tenancy' | 'family';
  /** The record the right rests on: a property id, an agreement id or a family record id. */
  readonly ref: string;
  /** Who it comes from: the landlord of a tenancy, the family member living there. */
  readonly through?: string;
};

/** The application's records the world does not keep: a tenancy in force, registered family. */
export type ResidencePermitPort = (
  agentId: string,
  locationId: string,
) => ResidencePermitBasis | undefined;

/** The building titles a party holds on homes, with the residence each home is in. */
export function homeTitlesOf(
  projection: WorldProjection,
  terms: ResidencePermitTerms,
  holderId: string,
): readonly {
  readonly propertyId: string;
  readonly parcelId: string;
  readonly locationId: string;
}[] {
  const records = propertyRegistryOf(projection).records;
  const homeOf = new Map(terms.homes.map((home) => [home.parcelId, home.locationId]));
  for (const location of Object.values(projection.locations)) {
    if (location.kind !== 'residence' || !location.source?.startsWith('built-stock:')) continue;
    const parcelId = location.source.slice('built-stock:'.length).split(':')[0];
    if (parcelId !== undefined && parcelId !== '' && !homeOf.has(parcelId))
      homeOf.set(parcelId, location.locationId);
  }
  return (
    Object.values(records)
      // A co-owner holds a title too (按份共有): any share lets them live in the home.
      .filter(
        (record) => record.rightKind === 'building-title' && propertyShareOf(record, holderId) > 0,
      )
      .flatMap((record) => {
        const locationId = homeOf.get(record.parcelId);
        return locationId === undefined
          ? []
          : [{ propertyId: record.propertyId, parcelId: record.parcelId, locationId }];
      })
      .sort((a, b) => (a.propertyId < b.propertyId ? -1 : a.propertyId > b.propertyId ? 1 : 0))
  );
}

/** The right `agentId` has to live in `locationId`, or undefined when they have none. */
export function residencePermitBasis(input: {
  readonly projection: WorldProjection;
  readonly terms: ResidencePermitTerms;
  readonly agentId: string;
  readonly locationId: string;
  readonly port?: ResidencePermitPort;
}): ResidencePermitBasis | undefined {
  const title = homeTitlesOf(input.projection, input.terms, input.agentId).find(
    (home) => home.locationId === input.locationId,
  );
  if (title !== undefined) return { basis: 'title', ref: title.propertyId };
  return input.port?.(input.agentId, input.locationId);
}
