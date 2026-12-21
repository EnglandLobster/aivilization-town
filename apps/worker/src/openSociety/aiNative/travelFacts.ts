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
import type { AffordanceContext } from './affordanceContext';

function transitMs(c: AffordanceContext, here: string, destination: string): number | undefined {
  const w = c.state.world;
  const now = w.clock.now;
  if (hasCityLines(w)) {
    const route = cityLineFor(w, here, destination, (from, to) => walkMsBetween(w, from, to));
    if ('facts' in route) return undefined;
    const walkTo = walkMsBetween(w, here, route.fromStopId);
    const walkFrom = walkMsBetween(w, route.toStopId, destination);
    if (walkTo === undefined || walkFrom === undefined) return undefined;
    const wait = Math.max(0, nextDepartureAt(route.line, now) - now);
    return walkTo + wait + (route.line.rideSeconds ?? 0) * 1000 + walkFrom;
  }
  if (w.publicTransit === undefined) return undefined;
  const pair = chooseTransitPair(c.state, c.actorId, destination, now, here);
  if ('ok' in pair) return undefined;
  const next = upcomingPublicTransitDepartures(w.publicTransit, pair.fromStopId, now)[0];
  const wait = next === undefined ? 0 : Math.max(0, next.at - now);
  return pair.walkToStopMs + wait + pair.rideMs + pair.walkFromStopMs;
}

export function travelMinutesFrom(
  c: AffordanceContext,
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

/**
 * Objective presence and capacity fact for a place:
 * - unlimited capacity: "此刻那里没有人" / "此刻那里有 3 人"
 * - limited capacity: "此刻那里有 12/30 人", "此刻那里有 30/30 人（已满）",
 *   "此刻那里有 28/30 人（在途 2 人，已满）", using the same occupancy + transit-reservation
 *   counts that `AgentMoveTo` checks.
 */
export function locationPresenceFact(
  c: AffordanceContext,
  destination: string,
  prefix = '此刻那里',
): string {
  const w = c.state.world;
  const present = Object.values(w.agents).filter(
    (agent) =>
      agent.locationId === destination &&
      w.transitByAgent?.[agent.agentId] === undefined &&
      c.state.residents[agent.agentId]?.deceased === undefined,
  ).length;
  const capacity = w.locations[destination]?.capacity ?? null;
  if (capacity === null) {
    return present === 0 ? `${prefix}没有人` : `${prefix}有 ${present} 人`;
  }
  const locationId = asLocationId(destination);
  const occupied = countAgentsAtLocation(w.agents, locationId);
  const inTransit = countTransitReservations(w.transitByAgent, locationId);
  const used = occupied + inTransit;
  const leaving = Math.max(0, occupied - present);
  const notes: string[] = [];
  if (inTransit > 0) notes.push(`在途 ${inTransit} 人`);
  if (leaving > 0) notes.push(`另有 ${leaving} 人暂占名额`);
  if (used >= capacity) notes.push('已满');
  if (present === 0) {
    return `${prefix}没有人（${[`0/${capacity}`, ...notes].join('，')}）`;
  }
  return `${prefix}有 ${present}/${capacity} 人${notes.length === 0 ? '' : `（${notes.join('，')}）`}`;
}

/**
 * "从你现在的位置：走路约 12 分钟，骑车约 3 分钟，坐车约 6 分钟；此刻那里有 3 人" (or
 * "此刻那里有 30/30 人（已满）" for limited-capacity places). Only facts available.
 */
export function travelFactsFrom(c: AffordanceContext, destination: string): string | undefined {
  const facts = travelMinutesFrom(c, destination);
  const parts: string[] = [];
  if (facts.walkMinutes !== undefined) parts.push(`走路约 ${facts.walkMinutes} 分钟`);
  if (facts.ebikeMinutes !== undefined) parts.push(`骑车约 ${facts.ebikeMinutes} 分钟`);
  if (facts.transitMinutes !== undefined) parts.push(`坐车约 ${facts.transitMinutes} 分钟`);
  if (parts.length === 0) return undefined;
  return `从你现在的位置：${parts.join('，')}；${locationPresenceFact(c, destination)}`;
}

export function travelFactsToPlaces(
  c: AffordanceContext,
  placeIds: readonly string[],
): string | undefined {
  const places = [...new Set(placeIds)].filter(
    (place) => c.state.world.locations[place] !== undefined,
  );
  if (places.length === 0) return undefined;
  const lines = places
    .map((place) => {
      const facts = travelFactsFrom(c, place);
      if (facts === undefined) return undefined;
      const name = c.state.world.locations[place]?.name ?? place;
      return `${name}（${place}）${facts}`;
    })
    .filter((line): line is string => line !== undefined);
  if (lines.length === 0) return undefined;
  return places.length === 1 ? lines[0]! : lines.join('；');
}

/** Convenience for menu lines that carry a destination place. */
export function withTravelFacts(label: string, c: AffordanceContext, place: string | undefined) {
  if (place === undefined) return label;
  const facts = travelFactsFrom(c, place);
  return facts === undefined ? label : `${label}；${facts}`;
}

/** Public-post workplaces for an occupation (from the live public-labor configuration). */
export function publicPostPlacesOf(
  c: AffordanceContext,
  occupationName: string,
): readonly string[] {
  const labor = c.state.world.publicLabor?.configuration;
  if (labor === undefined) return [];
  return (
    labor.occupationPlaces?.[occupationName] ??
    labor.posts?.find((post) => post.occupations.includes(occupationName))?.locationIds ??
    labor.locationIds
  );
}
