import { asLocationId, refusal } from '@aivilization/sim-core';
import {
  hasOwnedEbike,
  travelSecondsFrom,
  TOWN_WALKING_SPEED_M_PER_SECOND,
  type WorldProjection,
} from '@aivilization/world';
import { upcomingPublicTransitDepartures } from '@aivilization/society';
import type {
  ActivityStage,
  BodyLeg,
  BodyStopReason,
  BoundLegTerms,
  TravelRule,
} from './bodyTypes';
import type { OpenSocietyState } from '../types';
import { cityLineBetween, cityLineFor, hasCityLines } from './cityLines';

/**
 * Route compilation for the body executor. A `go` leg is either a plain walk or a stop-to-stop
 * transit ride with walking at both ends. The stop pair is chosen deterministically (shortest
 * estimated door-to-door time, ties by stop ID) and never re-chosen: once bound, the exact stops
 * live in `BoundLegTerms.exact` and every later step follows them.
 */
export type BodyStepPlan = {
  readonly leg: number;
  readonly step: number;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  /** The leg ends when this step succeeds (the door has been reached). */
  readonly completesLeg: boolean;
  readonly stage: ActivityStage;
};
type RouteFailure = {
  readonly ok: false;
  readonly reason: Extract<
    BodyStopReason,
    | 'route-unavailable'
    | 'price-out-of-bounds'
    | 'seats-full'
    | 'service-suspended'
    | 'departure-cancelled'
    | 'state-drifted'
    | 'ebike-unavailable'
  >;
  readonly facts: Readonly<Record<string, unknown>>;
};

const locationId = (id: string) => asLocationId(id);

/**
 * Where a body plan written now starts: the destination of a journey already underway (the body
 * cannot act before it arrives there), otherwise where the resident stands. Planning from the
 * stale origin while travelling makes the bound origin wrong the moment the journey arrives.
 */
export function bodyPlanningLocation(state: OpenSocietyState, actorId: string): string | undefined {
  const travel = state.world.transitByAgent?.[actorId];
  if (travel !== undefined) return travel.toLocationId;
  return state.world.agents[actorId]?.locationId ?? undefined;
}

/** Uncongested walking milliseconds from one place to another; undefined when disconnected. */
export function walkMsBetween(
  world: WorldProjection,
  from: string | null | undefined,
  to: string,
): number | undefined {
  if (from === undefined || from === null) return undefined;
  if (from === to) return 0;
  if (!world.locations[from] || !world.locations[to]) return undefined;
  const seconds = travelSecondsFrom(world.locations, locationId(from)).get(locationId(to));
  return seconds === undefined ? undefined : seconds * 1000;
}

/** Whether the resident owns a usable electric bike (durable lot or inventory, ebike-mobility-v1). */
export function hasActiveEbike(state: OpenSocietyState, actorId: string): boolean {
  const terms = state.ebikes;
  if (terms === undefined) return false;
  return hasOwnedEbike(state.world.agents[actorId], terms.commodity, state.world.clock.now);
}

/** Uncongested electric-bike milliseconds over the same road network (same route, faster speed). */
export function ebikeMsBetween(
  world: WorldProjection,
  from: string | null | undefined,
  to: string,
  speedMPerSecond: number,
): number | undefined {
  const walkMs = walkMsBetween(world, from, to);
  if (walkMs === undefined) return undefined;
  if (walkMs === 0) return 0;
  return Math.max(1, Math.ceil((walkMs * TOWN_WALKING_SPEED_M_PER_SECOND) / speedMPerSecond));
}

type TransitChoice = {
  readonly fromStopId: string;
  readonly toStopId: string;
  readonly walkToStopMs: number;
  readonly rideMs: number;
  readonly walkFromStopMs: number;
  readonly fare: number;
};

/**
 * The stop pair with the shortest estimated door-to-door time at the terms in force, ties by the
 * pair's ID string. Seat availability and suspension are not part of the choice: they are checked
 * when the ride would be booked, so the same pair is used whether or not the service runs.
 */
export function chooseTransitPair(
  state: OpenSocietyState,
  actorId: string,
  destination: string,
  now: number,
  fromLocationId?: string,
): TransitChoice | RouteFailure {
  const world = state.world;
  const transit = world.publicTransit;
  if (!transit && hasCityLines(world)) {
    // The town's bus lines: walk to this district's stop, ride to the destination's, walk on.
    const here = fromLocationId ?? world.agents[actorId]?.locationId ?? undefined;
    const route = cityLineFor(world, here, destination, (a, b) => walkMsBetween(world, a, b));
    if ('facts' in route)
      return { ok: false, reason: refusal('route-unavailable'), facts: route.facts };
    const walkToStopMs = walkMsBetween(world, here, route.fromStopId);
    const walkFromStopMs = walkMsBetween(world, route.toStopId, destination);
    if (walkToStopMs === undefined || walkFromStopMs === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { to: destination, here } };
    return {
      fromStopId: route.fromStopId,
      toStopId: route.toStopId,
      walkToStopMs,
      rideMs: (route.line.rideSeconds ?? 0) * 1000,
      walkFromStopMs,
      fare: route.line.farePerSegment,
    };
  }
  if (!transit) {
    return {
      ok: false,
      reason: refusal('route-unavailable'),
      facts: { transit: 'not-in-this-town' },
    };
  }
  const here: string = fromLocationId ?? world.agents[actorId]?.locationId ?? '';
  if (!world.locations[destination]) {
    return { ok: false, reason: refusal('route-unavailable'), facts: { to: destination } };
  }
  const speed = transit.current.terms.speedFactor;
  let best: (TransitChoice & { readonly key: string; readonly totalMs: number }) | undefined;
  for (const fromStopId of transit.stops) {
    const walkToStopMs = walkMsBetween(world, here, fromStopId);
    if (walkToStopMs === undefined) continue;
    const waitMs = Math.max(
      0,
      (upcomingPublicTransitDepartures(transit, fromStopId, now)[0]?.at ?? now) - now,
    );
    for (const toStopId of transit.stops) {
      if (toStopId === fromStopId) continue;
      const rideWalkSeconds = transitWalkSeconds(world, fromStopId, toStopId);
      const walkFromStopMs = walkMsBetween(world, toStopId, destination);
      if (rideWalkSeconds === undefined || walkFromStopMs === undefined) continue;
      const rideMs = Math.ceil(rideWalkSeconds / speed) * 1000;
      const totalMs = walkToStopMs + waitMs + rideMs + walkFromStopMs;
      const key = `${fromStopId}|${toStopId}`;
      if (
        best === undefined ||
        totalMs < best.totalMs ||
        (totalMs === best.totalMs && key < best.key)
      )
        best = {
          fromStopId,
          toStopId,
          walkToStopMs,
          rideMs,
          walkFromStopMs,
          fare: transit.current.terms.fare,
          key,
          totalMs,
        };
    }
  }
  if (!best)
    return { ok: false, reason: refusal('route-unavailable'), facts: { to: destination, here } };
  return {
    fromStopId: best.fromStopId,
    toStopId: best.toStopId,
    walkToStopMs: best.walkToStopMs,
    rideMs: best.rideMs,
    walkFromStopMs: best.walkFromStopMs,
    fare: best.fare,
  };
}

function transitWalkSeconds(world: WorldProjection, fromStopId: string, toStopId: string) {
  if (!world.locations[fromStopId] || !world.locations[toStopId]) return undefined;
  return travelSecondsFrom(world.locations, locationId(fromStopId)).get(locationId(toStopId));
}

/** Whether a travel rule walks or rides here and now, by the rule the resident wrote. */
export function travelModeAt(
  state: OpenSocietyState,
  actorId: string,
  to: string,
  travel: TravelRule,
  fromLocationId?: string,
): 'walk' | 'ebike' | 'transit' | RouteFailure {
  if (travel.mode === 'walk') return 'walk';
  if (travel.mode === 'ebike') {
    if (state.ebikes === undefined || !hasActiveEbike(state, actorId))
      return {
        ok: false,
        reason: refusal('ebike-unavailable'),
        facts: {
          to,
          ...(state.ebikes === undefined ? { ebikes: 'not-in-this-town' } : { owned: false }),
        },
      };
    const world = state.world;
    const here = fromLocationId ?? world.agents[actorId]?.locationId;
    if (ebikeMsBetween(world, here, to, state.ebikes.speedMPerSecond) === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { to } };
    return 'ebike';
  }
  if (travel.mode === 'transit') return 'transit';
  const world = state.world;
  const here = fromLocationId ?? world.agents[actorId]?.locationId;
  const walkMs = walkMsBetween(world, here, to);
  if (walkMs === undefined)
    return { ok: false, reason: refusal('route-unavailable'), facts: { to } };
  // ebike-mobility-v1: auto rides an owned bike before choosing between walking and transit.
  if (hasActiveEbike(state, actorId)) return 'ebike';
  if (walkMs <= travel.walkUpToMinutes * 60_000) return 'walk';
  // Auto only rides when a bus route actually exists; with the resident's own walk fallback a
  // place outside the bus network (for example a farm in the same district) is walked instead of
  // failing the whole plan for want of a bus stop.
  if (travel.ifUnavailable === 'walk') {
    const pair = chooseTransitPair(state, actorId, to, world.clock.now, here ?? undefined);
    if ('ok' in pair) return 'walk';
  }
  return 'transit';
}

const boundStop = (bound: BoundLegTerms | null, key: string): string | undefined => {
  const value = bound?.exact[key];
  return typeof value === 'string' ? value : undefined;
};

/**
 * Compile one `go` leg into its remaining steps. Steps are stable: 0) be at the boarding stop,
 * 1) ride, 2) be at the destination. A phase already satisfied is skipped without a call. Seat
 * availability and service are checked at the ride, and `ifUnavailable` is the resident's own
 * declared fallback to walking.
 */
export function compileGo(
  state: OpenSocietyState,
  actorId: string,
  legIndex: number,
  leg: Extract<BodyLeg, { kind: 'go' }>,
  bound: BoundLegTerms | null,
  step: number,
  policy: { readonly maxWalkLegMs: number },
): { ok: true; plan?: BodyStepPlan; done?: true } | RouteFailure {
  const world = state.world;
  const here: string = world.agents[actorId]?.locationId ?? '';
  const boundOrigin = typeof bound?.exact.origin === 'string' ? bound.exact.origin : undefined;
  if (step === 0 && boundOrigin !== undefined && here !== boundOrigin)
    return {
      ok: false,
      reason: 'state-drifted',
      facts: { origin: boundOrigin, here },
    };
  const boundMode = typeof bound?.exact.mode === 'string' ? bound.exact.mode : undefined;
  const mode =
    boundMode === 'walk' || boundMode === 'transit' || boundMode === 'ebike'
      ? boundMode
      : travelModeAt(state, actorId, leg.to, leg.travel);
  if (typeof mode === 'object') return mode;
  if (mode === 'ebike') {
    if (step > 0 && here === leg.to) return { ok: true, done: true };
    if (state.ebikes === undefined || !hasActiveEbike(state, actorId))
      return {
        ok: false,
        reason: refusal('ebike-unavailable'),
        facts: {
          to: leg.to,
          ...(state.ebikes === undefined ? { ebikes: 'not-in-this-town' } : { owned: false }),
        },
      };
    const ms = ebikeMsBetween(world, here, leg.to, state.ebikes.speedMPerSecond);
    if (ms === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { to: leg.to } };
    if (ms > policy.maxWalkLegMs)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { ebikeLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, to: leg.to },
      };
    if (here === leg.to) return { ok: true, done: true };
    return {
      ok: true,
      plan: {
        leg: legIndex,
        step,
        name: 'world.move',
        arguments: { targetLocationId: leg.to, reason: 'ebike' },
        completesLeg: false,
        stage: 'riding',
      },
    };
  }
  if (mode === 'walk') {
    if (step > 0 && here === leg.to) return { ok: true, done: true };
    const ms = walkMsBetween(world, here, leg.to);
    if (ms === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { to: leg.to } };
    if (ms > policy.maxWalkLegMs)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { walkLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, to: leg.to },
      };
    if (here === leg.to) return { ok: true, done: true };
    return {
      ok: true,
      plan: {
        leg: legIndex,
        step,
        name: 'world.move',
        arguments: { targetLocationId: leg.to },
        completesLeg: false,
        stage: 'walking',
      },
    };
  }
  const fromStopId = boundStop(bound, 'fromStopId');
  const toStopId = boundStop(bound, 'toStopId');
  if (fromStopId === undefined || toStopId === undefined)
    return { ok: false, reason: refusal('route-unavailable'), facts: { missing: 'bound-stops' } };
  const cityLine = world.publicTransit ? undefined : cityLineBetween(world, fromStopId, toStopId);
  if (!world.publicTransit && cityLine === undefined)
    return {
      ok: false,
      reason: refusal('route-unavailable'),
      facts: { transit: 'not-in-this-town' },
    };
  if (step === 0) {
    if (here === fromStopId) return compileGo(state, actorId, legIndex, leg, bound, 1, policy);
    const ms = walkMsBetween(world, here, fromStopId);
    if (ms === undefined)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { fromStopId, here },
      };
    if (ms > policy.maxWalkLegMs)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { walkLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, fromStopId },
      };
    return {
      ok: true,
      plan: {
        leg: legIndex,
        step: 0,
        name: 'world.move',
        arguments: { targetLocationId: fromStopId },
        completesLeg: false,
        stage: 'walking',
      },
    };
  }
  if (step === 1 && here !== fromStopId) {
    // Boarding takes its origin from where the resident actually stands. Never send a ride from a
    // different stop: walk back to the bound boarding stop (within the same length guard) or hand it
    // back when that is impossible.
    const ms = walkMsBetween(world, here, fromStopId);
    if (ms === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { fromStopId, here } };
    if (ms > policy.maxWalkLegMs)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { walkLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, fromStopId, here },
      };
    if (ms === 0) return compileGo(state, actorId, legIndex, leg, bound, 1, policy);
    return {
      ok: true,
      plan: {
        leg: legIndex,
        step: 0,
        name: 'world.move',
        arguments: { targetLocationId: fromStopId },
        completesLeg: false,
        stage: 'walking',
      },
    };
  }
  const unavailable = step === 1 ? transitUnavailable(state, fromStopId, leg, toStopId) : undefined;
  if (unavailable) {
    const ifUnavailable =
      leg.travel.mode === 'transit' || leg.travel.mode === 'auto'
        ? leg.travel.ifUnavailable
        : undefined;
    if (ifUnavailable === 'walk') {
      // The authorized fallback is still a walk: it must obey the same route-duration bound.
      const ms = walkMsBetween(world, here, leg.to);
      if (ms === undefined)
        return { ok: false, reason: refusal('route-unavailable'), facts: { to: leg.to, here } };
      if (ms > policy.maxWalkLegMs)
        return {
          ok: false,
          reason: refusal('route-unavailable'),
          facts: { walkLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, to: leg.to },
        };
      return {
        ok: true,
        plan: {
          leg: legIndex,
          step,
          name: 'world.move',
          arguments: { targetLocationId: leg.to },
          completesLeg: false,
          stage: 'walking',
        },
      };
    }
    return unavailable;
  }
  if (step === 1)
    return {
      ok: true,
      plan:
        cityLine === undefined
          ? {
              leg: legIndex,
              step: 1,
              name: 'transit.ride',
              arguments: { toStopId },
              completesLeg: false,
              stage: 'waiting-transit',
            }
          : {
              leg: legIndex,
              step: 1,
              name: 'feature.invoke',
              arguments: {
                operation: 'transit-line.board',
                payload: JSON.stringify({ lineId: cityLine.lineId }),
              },
              completesLeg: false,
              stage: 'waiting-transit',
            },
    };
  if (step === 2) {
    if (here === leg.to) return { ok: true, done: true };
    // A refunded departure leaves the rider at the boarding stop with the reservation released;
    // the ride the resident bound never happened, so hand that back instead of silently walking.
    if (here === fromStopId && here !== toStopId)
      return {
        ok: false,
        reason: 'departure-cancelled',
        facts: { fromStopId, toStopId, to: leg.to, here },
      };
    // After a booked ride the only correct place is the bound alighting stop (or the destination
    // if it coincides with it). Anywhere else is state drift, never a silent completion.
    if (here !== toStopId && here !== leg.to)
      return {
        ok: false,
        reason: 'state-drifted',
        facts: { fromStopId, toStopId, to: leg.to, here },
      };
    const ms = walkMsBetween(world, here, leg.to);
    if (ms === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { to: leg.to, here } };
    if (ms > policy.maxWalkLegMs)
      return {
        ok: false,
        reason: refusal('route-unavailable'),
        facts: { walkLegMs: ms, maxWalkLegMs: policy.maxWalkLegMs, to: leg.to },
      };
    return {
      ok: true,
      plan: {
        leg: legIndex,
        step: 2,
        name: 'world.move',
        arguments: { targetLocationId: leg.to },
        completesLeg: true,
        stage: 'walking',
      },
    };
  }
  return { ok: true, done: true };
}

/** Why the bound transit leg cannot board now, or undefined when it can. */
function transitUnavailable(
  state: OpenSocietyState,
  fromStopId: string,
  leg: Extract<BodyLeg, { kind: 'go' }>,
  toStopId?: string,
): RouteFailure | undefined {
  const transit = state.world.publicTransit;
  if (!transit) {
    // The town's bus lines: the fare within the resident's bound; seats are checked at booking.
    const line =
      toStopId === undefined ? undefined : cityLineBetween(state.world, fromStopId, toStopId);
    if (line === undefined)
      return { ok: false, reason: refusal('route-unavailable'), facts: { fromStopId, toStopId } };
    if (
      (leg.travel.mode === 'transit' || leg.travel.mode === 'auto') &&
      line.farePerSegment > leg.travel.maxFare
    )
      return {
        ok: false,
        reason: 'price-out-of-bounds',
        facts: { fare: line.farePerSegment, maxFare: leg.travel.maxFare },
      };
    return undefined;
  }
  const terms = transit.current.terms;
  if (leg.travel.mode === 'transit' || leg.travel.mode === 'auto') {
    if (terms.fare > leg.travel.maxFare)
      return {
        ok: false,
        reason: 'price-out-of-bounds',
        facts: { fare: terms.fare, maxFare: leg.travel.maxFare },
      };
  }
  if (terms.headwayMinutes === 0)
    return { ok: false, reason: 'service-suspended', facts: { terms } };
  const departures = upcomingPublicTransitDepartures(transit, fromStopId, state.world.clock.now);
  if (!departures.some((departure) => departure.seatsFree > 0))
    return {
      ok: false,
      reason: 'seats-full',
      facts: {
        departures: departures.map((departure) => ({ ...departure })),
        seats: terms.seats,
      },
    };
  return undefined;
}
