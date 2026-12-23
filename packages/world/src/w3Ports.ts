/**
 * The ten W3 cross-context ports (integration point, RFC W3 §7 W3.2).
 *
 * The three W3 blocks must not answer another context's question themselves:
 * - what is a custody account's balance (`authority`/`economy`)?
 * - what is a judicial auction's current ask or sale (`authority`)?
 * - what is an insolvency procedure's state and is individual recovery suspended (`credit`)?
 * - who is the registered holder of a claim (`credit`)?
 * - which constitution components are current and may be amended (`governance`)?
 * - does a change pass the higher law (`governance`)?
 * - what is the land fund's balance and account (`economy`/`premises`)?
 * - is this property held by a party and free of liens (`premises`)?
 * - which district is this place in and how far are two places (`world` spatial)?
 * - can this composite specification execute under the current law (`knowledge`/`materials`)?
 *
 * The interfaces are frozen here; `w3PortBindings.ts` composes each block's real binding over
 * committed state.
 */
import type { JudicialAuctionReading } from '@aivilization/authority';
import type { InsolvencyProcedureRecord, InsolvencyStatus } from '@aivilization/credit';
import type { ConstitutionComponentKind } from '@aivilization/governance';
import type { CompositeInventionSpec } from '@aivilization/knowledge';
import type { PropertyRecord } from '@aivilization/premises';

export type DistrictOfPlaceRequest = {
  readonly placeId: string;
};

export type DistrictDistanceRequest = {
  readonly fromLocationId: string;
  readonly toLocationId: string;
};

export type DistrictMapPort = {
  districtOfPlace(request: DistrictOfPlaceRequest): string | undefined;
  /** The committed distance in metres, or undefined when no route is known. */
  distanceM(request: DistrictDistanceRequest): number | undefined;
};
