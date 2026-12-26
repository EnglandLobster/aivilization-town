/**
 * How long it takes a resident to get to a place now, each way they have, and what it costs: from
 * where they stand, by the streets as they are this hour. It never reorders, recommends or hides a
 * place.
 */
import {
  EMPTY_ROADS,
  secondsOnFoot,
  trafficOf,
  walkFrom,
  waysFor,
  type Way,
} from '@aivilization/world';
import type { QueryContext } from './queryContext';

const minutes = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

export type TravelMinutes = {
  readonly walkMinutes?: number;
  readonly ebikeMinutes?: number;
  readonly transitMinutes?: number;
  readonly transitFareCents?: number;
  /** On foot when the streets are empty, where they are slower now. */
  readonly usualWalkMinutes?: number;
};

/** Minutes on foot from where they stand; none from or to a place that is not on a street. */
export function walkMinutesTo(c: QueryContext, destination: string): number | undefined {
  const w = c.state.world;
  const here = w.agents[c.actorId]?.locationId;
  if (here === destination) return undefined;
  const seconds = secondsOnFoot(w, here)(destination);
  return seconds === undefined ? undefined : minutes(seconds);
}

export function travelMinutesFrom(c: QueryContext, destination: string): TravelMinutes {
  const w = c.state.world;
  const agent = w.agents[c.actorId];
  const here = agent?.locationId ?? undefined;
  const traffic = trafficOf(w);
  const doors = traffic?.streets.doors;
  if (here === undefined || here === destination || traffic === undefined) return {};
  const [from, to] = [doors?.[here], doors?.[destination]];
  if (from === undefined || to === undefined) return {};
  const ways = waysFor(w, { agentId: c.actorId, to: destination, ebike: c.state.ebikes });
  const by = (one: Way['by']) => ways.find((way) => way.by === one);
  const [walk, ebike, bus] = [by('walk'), by('ebike'), by('bus')];
  const usual = minutes(walkFrom({ ...traffic, roads: EMPTY_ROADS }, from)(to));
  // Who cannot pay the fare walks.
  const rides = bus !== undefined && bus.cents <= (agent?.balance ?? 0);
  return {
    ...(walk === undefined ? {} : { walkMinutes: minutes(walk.seconds) }),
    ...(ebike === undefined ? {} : { ebikeMinutes: minutes(ebike.seconds) }),
    ...(rides ? { transitMinutes: minutes(bus.seconds), transitFareCents: bus.cents } : {}),
    ...(walk !== undefined && minutes(walk.seconds) > usual ? { usualWalkMinutes: usual } : {}),
  };
}
