/**
 * Fact-only travel time lines for menus and shortage rows: from where the resident stands now,
 * how long it takes to walk to a place and (when the town runs a bus line or transit network) how
 * long riding takes. It never reorders, recommends or hides a place.
 */
import { asLocationId } from '@aivilization/sim-core';
import { countAgentsAtLocation, countTransitReservations } from '@aivilization/world';
import { upcomingPublicTransitDepartures, nextDepartureAt } from '@aivilization/society';
import { cityLineFor, hasCityLines } from '../body/cityLines';
import { chooseTransitPair, ebikeMsBetween, walkMsBetween } from '../body/bodyRoute';
import type { QueryContext } from './queryContext';

/** People board when the town next moves them, on its grid, not the second they reach the stop. */
function atStopAt(c: QueryContext, at: number): number {
  const quantum = c.manifest.policy.wakeGrid?.quantumMs ?? 1;
  return Math.ceil(at / quantum) * quantum;
}

function transitMs(c: QueryContext, here: string, destination: string): number | undefined {
  const w = c.state.world;
  const now = w.clock.now;
  if (hasCityLines(w)) {
    const route = cityLineFor(w, here, destination, (from, to) => walkMsBetween(w, from, to));
    // Who cannot pay the fare walks.
    if ('facts' in route || (w.agents[c.actorId]?.balance ?? 0) < (route.line.farePerSegment ?? 0))
      return undefined;
    const walkTo = walkMsBetween(w, here, route.fromStopId);
    const walkFrom = walkMsBetween(w, route.toStopId, destination);
    if (walkTo === undefined || walkFrom === undefined) return undefined;
    // The bus they catch is the first one after they have walked to the stop.
    const departsAt = nextDepartureAt(route.line, atStopAt(c, now + walkTo));
    return departsAt - now + (route.line.rideSeconds ?? 0) * 1000 + walkFrom;
  }
  if (w.publicTransit === undefined) return undefined;
  const pair = chooseTransitPair(c.state, c.actorId, destination, now, here);
  if ('ok' in pair) return undefined;
  const atStop = atStopAt(c, now + pair.walkToStopMs);
  const next = upcomingPublicTransitDepartures(w.publicTransit, pair.fromStopId, atStop)[0];
  return Math.max(atStop, next?.at ?? atStop) - now + pair.rideMs + pair.walkFromStopMs;
}

export function travelMinutesFrom(
  c: QueryContext,
  destination: string,
): {
  readonly walkMinutes?: number;
  readonly ebikeMinutes?: number;
  readonly transitMinutes?: number;
} {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const here = agent?.locationId ?? undefined;
  if (here === undefined || here === destination || w.locations[destination] === undefined)
    return {};
  const walkMs = walkMsBetween(w, here, destination);
  const ebikeTerms = c.state.ebikes;
  const ebikeMs =
    walkMs === undefined || ebikeTerms === undefined
      ? undefined
      : ebikeMsBetween(w, here, destination, ebikeTerms.speedMPerSecond);
  const rideMs = transitMs(c, here, destination);
  return {
    ...(walkMs === undefined ? {} : { walkMinutes: Math.max(1, Math.round(walkMs / 60_000)) }),
    ...(ebikeMs === undefined ? {} : { ebikeMinutes: Math.max(1, Math.round(ebikeMs / 60_000)) }),
    ...(rideMs === undefined ? {} : { transitMinutes: Math.max(1, Math.round(rideMs / 60_000)) }),
  };
}
