import { workRoomOn } from '@aivilization/premises';
import { effectiveController, type ResourcePrincipal } from '@aivilization/authority';
import { type EnterpriseDomainEvent } from '@aivilization/enterprise';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  asLocationId,
  type CommandEnvelope,
  type CoreCommandType,
  refusal,
  type RefusalReason,
} from '@aivilization/sim-core';
import { isSiteCrew, sitesOfFirm } from './construction';
import type { WorldProjection } from './projection';
import type { WorldEvent } from './events';
import { makeEvent } from './handlers/shared';
import { travelSecondsFrom } from './spatial';
import { readTownRule } from './townRules';
import type { BuildingPlace } from './w3PropertyEvents';

/**
 * Effective shared attendance fallback for an unplaced home-based micro-enterprise
 * (`enterprise.placeId === undefined`): returns the owner's registered residence without
 * claiming exclusive `placeId` ownership over the shared courtyard.
 */
export function unplacedStartupFallbackPlace(
  w: WorldProjection,
  enterpriseId: string,
): string | undefined {
  const enterprise = w.enterprises[enterpriseId];
  if (enterprise === undefined || enterprise.placeId !== undefined) return undefined;
  const ownerResidence = w.agents[enterprise.ownerAgentId]?.residenceLocationId;
  return ownerResidence !== null && ownerResidence !== undefined && w.locations[ownerResidence]
    ? ownerResidence
    : undefined;
}

/**
 * Single source of truth for an enterprise's effective physical trading / counter-shelf venue.
 * Placed firms trade at their bound `placeId`; unplaced startups (`placeId === undefined`)
 * project onto the town's public market venue (first configured `market.places` rule location,
 * else the first un-premised public market location, else the first `kind === 'market'` location),
 * falling back to the owner's registered residence only if no market venue exists.
 */
export function resolveEnterpriseTradingPlaceId(
  w: WorldProjection,
  enterprise: {
    readonly enterpriseId: string;
    readonly placeId?: string | undefined;
    readonly ownerAgentId: string;
  },
): string | undefined {
  if (enterprise.placeId !== undefined && w.locations[enterprise.placeId] !== undefined) {
    return enterprise.placeId;
  }
  const configuredPlaces = readTownRule(w, 'market.places');
  if (Array.isArray(configuredPlaces)) {
    for (const placeId of configuredPlaces) {
      if (typeof placeId === 'string' && w.locations[placeId] !== undefined) {
        return placeId;
      }
    }
  }
  const markets = Object.values(w.locations)
    .filter((location) => location.kind === 'market')
    .sort((a, b) => a.locationId.localeCompare(b.locationId, 'en'));
  const publicMarket = markets[0];
  if (publicMarket !== undefined) return publicMarket.locationId;
  return unplacedStartupFallbackPlace(w, enterprise.enterpriseId);
}

const builtAt = (w: WorldProjection, placeId: string) =>
  Object.values(w.premises?.builtStock?.buildings ?? {}).find(
    (one) => builtLocationId(one.buildingId) === placeId,
  );

/** The places residents have built, each with the parcel it stands on. */
export const builtPlaces = (
  w: WorldProjection,
): readonly { readonly parcelId: string; readonly locationId: string }[] =>
  Object.values(w.premises?.builtStock?.buildings ?? {}).map(({ parcelId, buildingId }) => ({
    parcelId,
    locationId: builtLocationId(buildingId),
  }));

/** A new place on the map, off a place on a street. */
export function withBuildingPlace(
  projection: WorldProjection,
  place: BuildingPlace,
  source: string,
): WorldProjection {
  const street = projection.locations[place.parentLocationId];
  if (street?.connections === undefined || projection.locations[place.locationId] !== undefined)
    throw new Error(`place-off-the-map:${place.locationId}`);
  const locationId = asLocationId(place.locationId);
  const way = { travelDurationSeconds: place.travelDurationSeconds };
  return {
    ...projection,
    locations: {
      ...projection.locations,
      [locationId]: {
        locationId,
        name: place.name,
        kind: place.kind,
        capacity: place.capacity,
        activityAffinities: [...place.activityAffinities],
        source,
        connections: [{ targetLocationId: street.locationId, ...way }],
        ...(street.regionId === undefined ? {} : { regionId: street.regionId }),
        ...(street.areaId === undefined ? {} : { areaId: street.areaId }),
      },
      [street.locationId]: {
        ...street,
        connections: [...street.connections, { targetLocationId: locationId, ...way }],
      },
    },
  };
}

/** The map location of a finished building. */
export const builtLocationId = (buildingId: string): string => `built-${buildingId}`;

/** How many people can work at a place: what it holds, less the floors that are homes. */
export function workRoomAt(w: WorldProjection, placeId: string): number | undefined {
  const building = builtAt(w, placeId);
  return building === undefined
    ? (w.locations[placeId]?.capacity ?? undefined)
    : workRoomOn(building.floors, w.premises!.areaPerOccupant);
}

/** How many people a firm's workplaces hold: its place of business or its owner's home, and its building sites. */
export function enterpriseWorkRoom(
  w: WorldProjection,
  enterprise: { readonly enterpriseId: string; readonly placeId?: string | undefined },
): number | undefined {
  const placeId = enterprise.placeId ?? unplacedStartupFallbackPlace(w, enterprise.enterpriseId);
  const holds = placeId === undefined ? undefined : workRoomAt(w, placeId);
  return holds === undefined
    ? undefined
    : sitesOfFirm(w, enterprise.enterpriseId)
        .filter((site) => !isSiteCrew(enterprise, site))
        .reduce((sum, site) => sum + site.place.capacity, holds);
}

/**
 * Enterprise time-work happens at the firm's place of business and its building sites; a firm
 * without a place works at its owner's home or at the market it trades at.
 */
export const isEnterpriseWorkplace = (
  w: WorldProjection,
  enterpriseId: string,
  locationId: string,
): boolean => openWorkplaces(w, enterpriseId).includes(locationId);
function openWorkplaces(w: WorldProjection, enterpriseId: string): readonly string[] {
  const enterprise = w.enterprises[enterpriseId];
  if (enterprise === undefined) return [];
  const sites = sitesOfFirm(w, enterpriseId).map((site) => site.place.locationId);
  if (enterprise.placeId !== undefined)
    return w.locations[enterprise.placeId]?.activityAffinities.includes('work')
      ? [...new Set([enterprise.placeId, ...sites])]
      : sites;
  return [
    ...sites,
    unplacedStartupFallbackPlace(w, enterpriseId),
    resolveEnterpriseTradingPlaceId(w, enterprise),
  ].filter((id) => id !== undefined);
}
/** The nearest place to work for this firm, for a refusal. */
export function nearestWorkplace(
  w: WorldProjection,
  actorId: string,
  enterpriseId: string,
): { readonly nearestPlaceId?: string } {
  const here = w.agents[actorId]?.locationId;
  if (!here) return {};
  const seconds = travelSecondsFrom(w.locations, here);
  const nearestPlaceId = [...openWorkplaces(w, enterpriseId)]
    .filter((id) => seconds.has(asLocationId(id)))
    .sort((a, b) => seconds.get(asLocationId(a))! - seconds.get(asLocationId(b))!)[0];
  return nearestPlaceId === undefined ? {} : { nearestPlaceId };
}
