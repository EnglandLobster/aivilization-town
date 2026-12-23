import {
  decideStationUse,
  mayEnterPremises,
  mayOperatePremises,
  premisesServiceFacilityCapacity,
  premisesWorkstationCapacity,
  TOWN_FACILITIES_POLICY,
  workRoomOn,
  type FacilityStation,
  type PremisesBuilding,
} from '@aivilization/premises';
import { effectiveController, type ResourcePrincipal } from '@aivilization/authority';
import {
  decideEnterpriseServiceSale,
  enterpriseController,
  type EnterpriseDomainEvent,
} from '@aivilization/enterprise';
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
import { premisesAtLocation, mayEnterWorldPremises, worldPremisesUseUntil } from './premisesAccess';
import { residentCommonAccountEvent } from './residentCommonAccounts';
import { travelSecondsFrom } from './spatial';
import { readTownRule } from './townRules';

/**
 * town-facilities-v1 in the world: where each service can happen, how many of its stations are
 * held right now, the posted price and its payment. Capacity, price and eligibility are decided by
 * `@aivilization/premises`; this module counts the stations the world holds and moves the money.
 */
export const townFacilitiesOn = (w: WorldProjection) => !!w.premises?.townFacilities;

const STATION_NAMES: Readonly<Record<FacilityStation, string>> = {
  careStations: 'care station',
  teachingStations: 'teaching station',
  workstations: 'workstation',
};

/** Stations of a kind held at each place now: one pass over the people or sessions that hold them. */
export function stationOccupancy(w: WorldProjection, kind: FacilityStation): Map<string, number> {
  const held = new Map<string, number>();
  const add = (locationId: string | null | undefined) => {
    if (locationId) held.set(locationId, (held.get(locationId) ?? 0) + 1);
  };
  const now = w.clock.now;
  if (kind === 'careStations') {
    // Treatment holds its station for the activity time it reserved.
    for (const [id, a] of Object.entries(w.activityTimeByAgent))
      if (a.commandType === 'AgentSeeDoctor' && a.availableAt > now) add(w.agents[id]?.locationId);
  } else if (kind === 'teachingStations') {
    const study = w.residentStudy?.process;
    for (const id of Object.values(study?.activeByActor ?? {})) {
      const s = study!.sessions[id];
      if (s?.status === 'active' && s.until > now) add(s.locationId);
    }
  } else {
    for (const p of Object.values(w.materials?.productions ?? {}))
      if (!p.sourceId && p.session && p.session.until > now)
        add(w.materials?.stocks[p.stockId]?.locationId);
    const labor = w.residentLabor?.process;
    for (const id of Object.values(labor?.activeByActor ?? {})) {
      const s = labor!.sessions[id];
      if (s?.status === 'active' && s.until > now && premisesAtLocation(w, s.locationId))
        add(s.locationId);
    }
  }
  return held;
}
export function stationsInUse(w: WorldProjection, locationId: string, kind: FacilityStation) {
  return stationOccupancy(w, kind).get(locationId) ?? 0;
}
/** Under the policy enterprise time-work in a building holds one of its workstations. */
export function laborWorkstationsInUse(w: WorldProjection, locationId: string) {
  if (!townFacilitiesOn(w) || !premisesAtLocation(w, locationId)) return 0;
  const labor = w.residentLabor?.process;
  let n = 0;
  for (const id of Object.values(labor?.activeByActor ?? {})) {
    const s = labor!.sessions[id];
    if (s?.status === 'active' && s.until > w.clock.now && s.locationId === locationId) n++;
  }
  return n;
}
const stationCapacity = (w: WorldProjection, locationId: string, kind: FacilityStation) =>
  !w.premises
    ? 0
    : kind === 'workstations'
      ? (premisesWorkstationCapacity(w.premises, locationId) ?? 0)
      : premisesServiceFacilityCapacity(w.premises, locationId, kind);

/** Places with stations of a kind that this person may use (seeded endowments and buildings). */
function stationPlaces(w: WorldProjection, actorId: string, kind: FacilityStation): string[] {
  const s = w.premises;
  if (!s) return [];
  const places = Object.values(s.serviceFacilityEndowments ?? {})
    .filter((f) => (f[kind] ?? 0) > 0)
    .map((f) => f.locationId);
  for (const b of Object.values(s.buildings))
    if (
      b.blueprint.fixtures[kind] > 0 &&
      (kind === 'workstations' ? mayOperatePremises(b, actorId) : mayEnterPremises(b, actorId))
    )
      places.push(b.locationId);
  return places;
}
/** The nearest of `places` by uncongested travel from the person, preferring ones `free` accepts. */
function nearest(
  w: WorldProjection,
  actorId: string,
  places: readonly string[],
  free: (locationId: string) => boolean = () => true,
): string | undefined {
  const here = w.agents[actorId]?.locationId;
  const seconds = here ? travelSecondsFrom(w.locations, here) : new Map<string, number>();
  const by = (list: readonly string[]) =>
    [...list]
      .filter((id) => seconds.has(asLocationId(id)))
      .sort(
        (a, b) =>
          seconds.get(asLocationId(a))! - seconds.get(asLocationId(b))! || a.localeCompare(b),
      )[0];
  return by(places.filter(free)) ?? by(places);
}
/** No station of this kind where the person is, and the nearest one they may use. */
export function stationRequired(w: WorldProjection, actorId: string, station: FacilityStation) {
  const held = stationOccupancy(w, station);
  const nearestPlaceId = nearest(
    w,
    actorId,
    stationPlaces(w, actorId, station),
    (id) => (held.get(id) ?? 0) < stationCapacity(w, id, station),
  );
  return refusal('station-required', {
    station,
    ...(nearestPlaceId === undefined ? {} : { nearestPlaceId }),
  });
}

export type FacilityCharge = {
  readonly building: PremisesBuilding;
  readonly userId: string;
  readonly kind: FacilityStation;
  readonly durationSeconds: number;
  readonly amount: number;
};
export type StationUse =
  | { readonly accepted: false; readonly reason: RefusalReason }
  | { readonly accepted: true; readonly charge?: FacilityCharge };
/**
 * Whether the person, where they stand, may use a free care or teaching station for this long, and
 * the posted price they accept by doing so. Only called with the policy on.
 */
export function serviceStationUse(
  w: WorldProjection,
  actorId: string,
  kind: 'careStations' | 'teachingStations',
  durationSeconds: number,
): StationUse {
  const a = w.agents[actorId],
    here = a?.locationId;
  const no = () => ({ accepted: false as const, reason: stationRequired(w, actorId, kind) });
  if (!a || !here || w.transitByAgent?.[actorId]) return no();
  if (!mayEnterWorldPremises(w, actorId, here)) return no();
  if (worldPremisesUseUntil(w, actorId, here, 'entry') < w.clock.now + durationSeconds * 1000)
    return no();
  const d = decideStationUse({
    state: w.premises!,
    locationId: here,
    kind,
    inUse: stationsInUse(w, here, kind),
    userId: actorId,
    durationSeconds,
  });
  if (!d.accepted) return no();
  return d.charge > 0 && d.building
    ? {
        accepted: true,
        charge: { building: d.building, userId: actorId, kind, durationSeconds, amount: d.charge },
      }
    : { accepted: true };
}

/** The account the posted price goes to: whatever controls the building, by its own account. */
function payeeAccount(
  w: WorldProjection,
  b: PremisesBuilding,
): { readonly payee: ResourcePrincipal; readonly accountId: string } | undefined {
  const payee = effectiveController(b);
  switch (payee.kind) {
    case 'resident':
      return w.agents[payee.id] ? { payee, accountId: payee.id } : undefined;
    case 'enterprise':
      return w.enterprises[payee.id]?.status === 'active'
        ? { payee, accountId: payee.id }
        : undefined;
    case 'collective': {
      const account = w.commonAccounts?.accounts[b.access.usePriceAccountId ?? ''];
      return account?.collectiveId === payee.id && account.status === 'open'
        ? { payee, accountId: account.id }
        : undefined;
    }
    case 'public':
      return w.treasury === undefined ? undefined : { payee, accountId: 'public-treasury' };
  }
}
export type PremisesFacilityUsePaidPayload = {
  readonly policyVersion: typeof TOWN_FACILITIES_POLICY.version;
  readonly buildingId: string;
  readonly locationId: string;
  readonly userId: string;
  readonly station: FacilityStation;
  readonly durationSeconds: number;
  readonly pricePerHour: number;
  readonly amount: number;
  readonly payee: ResourcePrincipal;
  readonly transaction: AccountingTransaction;
  readonly enterprise?: EnterpriseDomainEvent;
};
/** The one event that pays the posted price, at `offset` in the command's events. */
export function facilityChargeEvent(
  input: {
    readonly command: CommandEnvelope<CoreCommandType, unknown>;
    readonly projection: WorldProjection;
    readonly nextSequence: number;
  },
  offset: number,
  charge: FacilityCharge,
):
  | { readonly accepted: true; readonly event: WorldEvent }
  | { accepted: false; reason: RefusalReason } {
  const w = input.projection,
    b = charge.building,
    to = payeeAccount(w, b);
  if (!to) return { accepted: false, reason: `facility-price-payee-unavailable:${b.id}` };
  if ((w.agents[charge.userId]?.balance ?? 0) < charge.amount)
    return { accepted: false, reason: `facility-price-unaffordable:${charge.amount}` };
  if (to.payee.kind === 'collective') {
    const account = w.commonAccounts!.accounts[to.accountId]!;
    const d = residentCommonAccountEvent({
      projection: w,
      actorId: charge.userId,
      command: {
        type: 'contribute',
        id: account.id,
        expectedRevision: account.revision,
        amount: charge.amount,
        note: `${TOWN_FACILITIES_POLICY.version}: ${STATION_NAMES[charge.kind]} use at ${b.id} for ${charge.durationSeconds} s`,
      },
      authorization: {
        isActiveMember: () => false,
        authorize: () => ({ accepted: false, reason: 'not-used' }),
        unresolvedObligations: () => false,
      },
      requestId: `${input.command.id}:facility`,
      receiptId: `${input.command.id}-facility`,
      simulationId: input.command.simulationId,
      nextSequence: input.nextSequence + offset,
    });
    return d.accepted ? { accepted: true, event: d.events[0]! } : d;
  }
  let enterprise: EnterpriseDomainEvent | undefined;
  if (to.payee.kind === 'enterprise') {
    const d = decideEnterpriseServiceSale({
      enterprise: w.enterprises[to.accountId]!,
      amount: charge.amount,
    });
    if (d.status === 'rejected') return { accepted: false, reason: d.reason };
    enterprise = d.events[0];
  }
  return {
    accepted: true,
    event: makeEvent(input, offset, 'PremisesFacilityUsePaid', {
      policyVersion: TOWN_FACILITIES_POLICY.version,
      buildingId: b.id,
      locationId: b.locationId,
      userId: charge.userId,
      station: charge.kind,
      durationSeconds: charge.durationSeconds,
      pricePerHour: b.access.usePricePerHour ?? 0,
      amount: charge.amount,
      payee: to.payee,
      transaction: createMoneyTransfer({
        transactionId: `${input.command.id}:facility-use`,
        reason: 'premises-facility-use',
        from: economicAccount('agent', charge.userId),
        to: economicAccount(
          to.payee.kind === 'resident'
            ? 'agent'
            : to.payee.kind === 'public'
              ? 'treasury'
              : 'enterprise',
          to.accountId,
        ),
        amount: charge.amount,
      }),
      ...(enterprise ? { enterprise } : {}),
    }),
  };
}

/** Under the policy the outside trader comes only to seeded market places. */
export function outsideMarketRefusal(w: WorldProjection, actorId: string): string | undefined {
  if (!townFacilitiesOn(w)) return undefined;
  const here = w.agents[actorId]?.locationId;
  const isMarket = (id: string) => w.locations[id]?.kind === 'market' && !premisesAtLocation(w, id);
  if (here && !w.transitByAgent?.[actorId] && isMarket(here)) return undefined;
  const found = nearest(
    w,
    actorId,
    Object.keys(w.locations).filter((id) => isMarket(id)),
  );
  return `outside-market-requires-market-place: ${found ? `nearest market at ${found}` : 'no market place'}`;
}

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
  const publicMarket =
    markets.find((location) => !premisesAtLocation(w, location.locationId)) ?? markets[0];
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

/** The map location of a finished building. */
export const builtLocationId = (buildingId: string): string => `built-${buildingId}`;

/** How many people can work at a place: what it holds, less the floors that are homes. */
export function workRoomAt(w: WorldProjection, placeId: string): number | undefined {
  const building = builtAt(w, placeId);
  return building === undefined
    ? (w.locations[placeId]?.capacity ?? undefined)
    : workRoomOn(building.floors, w.premises!.policy.areaPerOccupant);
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
 * without a place works at its owner's home or at the market it trades at; and in the buildings it
 * controls.
 */
export function enterpriseWorkplace(
  w: WorldProjection,
  enterpriseId: string,
  locationId: string,
): 'seeded' | 'building' | undefined {
  if (!premisesAtLocation(w, locationId) && openWorkplaces(w, enterpriseId).includes(locationId))
    return 'seeded';
  if (!townFacilitiesOn(w)) return undefined;
  const b = premisesAtLocation(w, locationId),
    e = w.enterprises[enterpriseId];
  if (!b || !e || b.status !== 'operational' || b.condition <= 0) return undefined;
  if (b.blueprint.fixtures.workstations <= 0) return undefined;
  const controller = effectiveController(b),
    owner = enterpriseController(e);
  return (controller.kind === 'enterprise' && controller.id === enterpriseId) ||
    (controller.kind === owner.kind && controller.id === owner.id)
    ? 'building'
    : undefined;
}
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
/** Where an employee could work for this enterprise, for a refusal. */
export function nearestWorkplace(
  w: WorldProjection,
  actorId: string,
  enterpriseId: string,
): { readonly nearestPlaceId?: string } {
  const held = stationOccupancy(w, 'workstations');
  const places = [
    ...openWorkplaces(w, enterpriseId),
    ...Object.values(w.premises?.buildings ?? {})
      .filter((b) => enterpriseWorkplace(w, enterpriseId, b.locationId) === 'building')
      .map((b) => b.locationId),
  ];
  const found = nearest(
    w,
    actorId,
    places,
    (id) =>
      enterpriseWorkplace(w, enterpriseId, id) === 'seeded' ||
      (held.get(id) ?? 0) < stationCapacity(w, id, 'workstations'),
  );
  return found === undefined ? {} : { nearestPlaceId: found };
}

/** What a place offers under the policy, for reads before walking there. */
export function placeFacilities(
  w: WorldProjection,
  actorId: string,
  occupancy: Readonly<Record<FacilityStation, ReadonlyMap<string, number>>>,
  locationId: string,
) {
  const b = premisesAtLocation(w, locationId);
  const stations = Object.fromEntries(
    (['careStations', 'teachingStations', 'workstations'] as const).flatMap((kind) => {
      const capacity = stationCapacity(w, locationId, kind);
      return capacity > 0
        ? [[kind, { capacity, inUse: occupancy[kind].get(locationId) ?? 0 }]]
        : [];
    }),
  );
  const outsideMarket = w.locations[locationId]?.kind === 'market' && !b;
  if (!Object.keys(stations).length && !outsideMarket) return undefined;
  return {
    ...stations,
    ...(outsideMarket ? { outsideMarket: true } : {}),
    ...(b?.access.usePricePerHour !== undefined
      ? {
          usePricePerHour: b.access.usePricePerHour,
          youPay: !mayOperatePremises(b, actorId),
        }
      : {}),
  };
}
export function allStationOccupancy(w: WorldProjection) {
  return {
    careStations: stationOccupancy(w, 'careStations'),
    teachingStations: stationOccupancy(w, 'teachingStations'),
    workstations: stationOccupancy(w, 'workstations'),
  };
}
