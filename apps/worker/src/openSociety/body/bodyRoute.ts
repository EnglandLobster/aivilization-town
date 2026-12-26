import {
  bestWay,
  hasOwnedEbike,
  noWay,
  secondsOnFoot,
  trafficOf,
  waysFor,
  type Way,
  type WorldProjection,
} from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import type { ActivityStage, BodyLeg, BodyStopReason, TravelRule } from './bodyTypes';

/**
 * Going somewhere, for the body executor: one step, which sets out by the way the resident's rule
 * leads to and is over when they are there. The way itself, with every walk, wait and ride in it,
 * is found by the town's one way-finding (`packages/traffic`) at the moment they leave.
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
  readonly reason: BodyStopReason;
  readonly facts: Readonly<Record<string, unknown>>;
};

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

/** Milliseconds on foot from one place to another as the streets are; undefined when disconnected. */
export function walkMsBetween(
  world: WorldProjection,
  from: string | null | undefined,
  to: string,
): number | undefined {
  const seconds = secondsOnFoot(world, from)(to);
  return seconds === undefined ? undefined : seconds * 1000;
}

/** Whether the resident owns a usable electric bike (durable lot or inventory, ebike-mobility-v1). */
export function hasActiveEbike(state: OpenSocietyState, actorId: string): boolean {
  const terms = state.ebikes;
  if (terms === undefined) return false;
  return hasOwnedEbike(state.world.agents[actorId], terms.commodity, state.world.clock.now);
}

/**
 * The way somebody goes by the rule they wrote, from where they are or from another place: what
 * they asked for, or the way that costs least time and money. Who asked for the bus where none goes
 * now, or for more than they would pay, goes without it.
 */
export function wayBy(
  state: OpenSocietyState,
  actorId: string,
  to: string,
  travel: TravelRule,
  from?: string,
): Way | RouteFailure {
  const { world } = state;
  const traffic = trafficOf(world);
  const fail = (reason: BodyStopReason): RouteFailure => ({ ok: false, reason, facts: { to } });
  if (travel.mode === 'ebike' && !hasActiveEbike(state, actorId)) return fail('ebike-unavailable');
  if (traffic === undefined) return fail('route-unavailable');
  const ways = waysFor(world, {
    agentId: actorId,
    to,
    ebike: state.ebikes,
    ...(from === undefined ? {} : { from }),
  });
  const { mode } = travel;
  const maxCents = Math.min(travel.maxFare ?? Infinity, world.agents[actorId]?.balance ?? 0);
  const by = mode === 'auto' ? undefined : mode === 'transit' ? 'bus' : mode;
  const way =
    bestWay(traffic, ways, { ...(by === undefined ? {} : { by }), maxCents }) ??
    (mode === 'transit' ? bestWay(traffic, ways, { maxCents }) : undefined);
  return way ?? fail(noWay(ways, by, maxCents) as BodyStopReason);
}

/** Compile one `go` leg: set out, and be there. */
export function compileGo(
  state: OpenSocietyState,
  actorId: string,
  legIndex: number,
  leg: Extract<BodyLeg, { kind: 'go' }>,
  origin: string | undefined,
  step: number,
): { ok: true; plan?: BodyStepPlan; done?: true } | RouteFailure {
  const here: string = state.world.agents[actorId]?.locationId ?? '';
  if (here === leg.to) return { ok: true, done: true };
  if (step === 0 && origin !== undefined && here !== origin)
    return { ok: false, reason: 'state-drifted', facts: { origin, here } };
  const way = wayBy(state, actorId, leg.to, leg.travel);
  if ('ok' in way) return way;
  return {
    ok: true,
    plan: {
      leg: legIndex,
      step,
      name: 'world.move',
      arguments: {
        targetLocationId: leg.to,
        // What they asked for; which way that comes to is found when they leave.
        ...(leg.travel.mode === 'auto' || (leg.travel.mode === 'transit' && way.by !== 'bus')
          ? {}
          : { by: way.by }),
        ...(leg.travel.maxFare === undefined ? {} : { maxFareCents: leg.travel.maxFare }),
      },
      completesLeg: false,
      stage: way.by === 'ebike' ? 'riding' : 'walking',
    },
  };
}
