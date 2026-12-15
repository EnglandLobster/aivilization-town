/**
 * `street-footfall-v1`: daily counts of who walked past a street-front place and who entered it,
 * folded from committed journeys and arrivals only. No formula invents passers-by: a passer is a
 * resident whose committed travel route (`routeLocationIds`, the street-front places the compiled
 * road links visit) includes the place as a through-point; a visitor is a resident whose committed
 * arrival (`AgentLocationChanged`) entered it. Old towns without the map never seed this sidecar,
 * so their projection bytes and replay stay unchanged.
 */
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';

export const STREET_FOOTFALL_POLICY_VERSION = 'street-footfall-v1';
const DAY_MS = 86_400_000;
const KEEP_DAYS = 7;

export type StreetFootfallDay = {
  readonly passersByLocation: Readonly<Record<string, readonly string[]>>;
  readonly visitorsByLocation: Readonly<Record<string, readonly string[]>>;
};

export type StreetFootfallState = {
  readonly policyVersion: typeof STREET_FOOTFALL_POLICY_VERSION;
  /** Keyed by day number (`floor(occurredAt / DAY_MS)`), bounded to the last seven days. */
  readonly days: Readonly<Record<string, StreetFootfallDay>>;
};

export function createStreetFootfallState(): StreetFootfallState {
  return { policyVersion: STREET_FOOTFALL_POLICY_VERSION, days: {} };
}

function addUnique(list: readonly string[] | undefined, agentId: string): readonly string[] {
  if (list === undefined) return [agentId];
  return list.includes(agentId) ? list : [...list, agentId];
}

function dayOf(at: number): number {
  return Math.floor(at / DAY_MS);
}

function withDay(
  state: StreetFootfallState,
  day: number,
  update: (current: StreetFootfallDay) => StreetFootfallDay,
): StreetFootfallState {
  const key = String(day);
  const current = state.days[key] ?? { passersByLocation: {}, visitorsByLocation: {} };
  const next = update(current);
  const days = { ...state.days, [key]: next };
  for (const existing of Object.keys(days))
    if (Number(existing) < day - KEEP_DAYS) delete days[existing];
  return { ...state, days };
}

/** Fold one committed event into the footfall sidecar; returns the same projection when irrelevant. */
export function recordStreetFootfall(
  projection: WorldProjection,
  event: WorldEvent,
): WorldProjection {
  const state = projection.streetFootfall;
  if (state === undefined) return projection;
  if (event.type === 'AgentTravelStarted') {
    const payload = event.payload;
    const route = payload.routeLocationIds;
    const through = route.slice(1, -1);
    if (through.length === 0) return projection;
    const day = dayOf(payload.departedAt ?? event.occurredAt);
    const next = withDay(state, day, (current) => {
      const passersByLocation = { ...current.passersByLocation };
      for (const locationId of through)
        passersByLocation[locationId] = addUnique(passersByLocation[locationId], payload.agentId);
      return { ...current, passersByLocation };
    });
    return { ...projection, streetFootfall: next };
  }
  if (event.type === 'AgentLocationChanged') {
    const payload = event.payload;
    if (
      payload.previousLocationId !== null &&
      payload.previousLocationId === payload.nextLocationId
    )
      return projection;
    if (payload.reason !== 'travel-arrival' && payload.reason !== 'move') return projection;
    const day = dayOf(event.occurredAt);
    const next = withDay(state, day, (current) => {
      const visitorsByLocation = { ...current.visitorsByLocation };
      visitorsByLocation[payload.nextLocationId] = addUnique(
        visitorsByLocation[payload.nextLocationId],
        payload.agentId,
      );
      return { ...current, visitorsByLocation };
    });
    return { ...projection, streetFootfall: next };
  }
  return projection;
}

/** Today's and yesterday's counts at one place, from committed facts only. */
export function streetFootfallAt(
  projection: Pick<WorldProjection, 'streetFootfall'>,
  locationId: string,
  now: number,
): {
  readonly today: { readonly passers: number; readonly visitors: number };
  readonly yesterday: { readonly passers: number; readonly visitors: number };
} {
  const days = projection.streetFootfall?.days ?? {};
  const read = (day: number) => {
    const entry = days[String(day)];
    return {
      passers: entry?.passersByLocation[locationId]?.length ?? 0,
      visitors: entry?.visitorsByLocation[locationId]?.length ?? 0,
    };
  };
  const today = dayOf(now);
  return { today: read(today), yesterday: read(today - 1) };
}
