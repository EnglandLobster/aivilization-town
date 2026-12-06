import { getSpotPrice } from '@aivilization/economy';
import { resolveAgentRegion, resolveMarketPool, type WorldProjection } from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import type { InterruptSource } from '../interrupts/interruptTypes';
import { ownedFoodSource } from './routineScheduler';
import { nextDailyAfter, parseClockMinutes, routineDayLength } from './routineSpec';
import type { RoutineSpec } from './routineTypes';

/**
 * `resident-routines-v1` signal sources for the interrupt hook (T2).
 *
 * Both sources are pure: they read the state (or the state at the end of an advance) and return
 * facts, never advice. The hook owns deduplication, throttling and delivery times, so a source may
 * offer the same signal again; registering them is Wave 2's one-line change to
 * `INTERRUPT_SOURCES_V1`.
 *
 * Wave 2 also connects `nextRoutineBoundary` to `nextBodyBoundary` (it only knows clock-based
 * routine windows; condition-triggered eating and sleeping need the body-threshold prediction that
 * T2 owns).
 */

function spotPrice(
  state: OpenSocietyState,
  residentId: string,
  commodity: string,
): number | undefined {
  const world: WorldProjection = state.world;
  const regionId = resolveAgentRegion({
    projection: world,
    agentLocationId: world.agents[residentId]?.locationId ?? null,
  });
  // A town without regional markets keeps one bare pool per commodity; a regional town keys
  // pools by `<region>::<commodity>`. The agent's own region wins, then the legacy bare key.
  const pool = resolveMarketPool(world, { regionId, commodity }) ?? world.marketPools[commodity];
  if (pool === undefined) return undefined;
  const price = getSpotPrice(pool);
  return Number.isFinite(price) ? price : undefined;
}

const foodRoutine = (spec: RoutineSpec): spec is Extract<RoutineSpec, { kind: 'eat' }> =>
  spec.kind === 'eat';

/** `food-out`: an active eating routine wants a meal and the resident owns no food at all. */
export const foodOutInterruptSource: InterruptSource = {
  type: 'food-out',
  urgency: 'immediate',
  detect(input) {
    const state = input.after ?? input.state;
    const at = input.at;
    const signals: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];
    for (const residentId of Object.keys(state.residents).sort((a, b) =>
      a.localeCompare(b, 'en'),
    )) {
      const resident = state.residents[residentId]!;
      if (resident.deceased !== undefined) continue;
      const agent = state.world.agents[residentId];
      if (agent === undefined) continue;
      for (const routine of resident.routines ?? []) {
        if (routine.status !== 'active' || !foodRoutine(routine.spec)) continue;
        if (agent.physiology.satiety >= routine.spec.whenSatietyBelow) continue;
        if (ownedFoodSource(state, residentId, routine.spec) !== undefined) continue;
        signals.push({
          residentId,
          signal: {
            key: `food-out:${routine.id}`,
            detectedAt: at,
            summary: `Satiety is ${agent.physiology.satiety}, below the routine line ${routine.spec.whenSatietyBelow}, and none of its written food is in your inventory or your own stocks; the routine does not buy, borrow or ask for relief.`,
            sourceIds: [routine.id],
          },
        });
      }
    }
    return signals;
  },
};

/** `self-condition`: a watched price is on or past the line the resident wrote. */
export const selfConditionInterruptSource: InterruptSource = {
  type: 'self-condition',
  urgency: 'next-checkpoint',
  detect(input) {
    const state = input.after ?? input.state;
    const at = input.at;
    const signals: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];
    for (const residentId of Object.keys(state.residents).sort((a, b) =>
      a.localeCompare(b, 'en'),
    )) {
      const resident = state.residents[residentId]!;
      if (resident.deceased !== undefined) continue;
      for (const routine of resident.routines ?? []) {
        if (routine.status !== 'active' || routine.spec.kind !== 'watch') continue;
        const price = spotPrice(state, residentId, routine.spec.commodity);
        if (price === undefined) continue;
        const crossed =
          routine.spec.crosses === 'above'
            ? price >= routine.spec.value
            : price <= routine.spec.value;
        if (!crossed) continue;
        signals.push({
          residentId,
          signal: {
            key: `watch:${routine.id}:${routine.spec.crosses}`,
            detectedAt: at,
            summary: `${routine.spec.commodity} is ${price}, at or ${routine.spec.crosses} your line ${routine.spec.value} for a ${routine.spec.side} decision. The routine only reports the crossing; it does not trade.`,
            sourceIds: [routine.id],
          },
        });
      }
    }
    return signals;
  },
};

/**
 * The next clock-based routine boundary strictly after now: a sleep `at` time or a commute
 * `leaveAt`. Condition-triggered routines return nothing here by design.
 */
export function nextRoutineBoundary(
  state: OpenSocietyState,
  actorId?: string,
  dayLengthMs = routineDayLength(undefined),
): number | undefined {
  if (state.routines === undefined) return undefined;
  const now = state.world.clock.now;
  const ids =
    actorId === undefined
      ? Object.keys(state.residents).sort((a, b) => a.localeCompare(b, 'en'))
      : [actorId];
  let next: number | undefined;
  const consider = (at: number) => {
    if (at > now && (next === undefined || at < next)) next = at;
  };
  for (const id of ids) {
    const resident = state.residents[id];
    if (resident === undefined) continue;
    for (const routine of resident.routines ?? []) {
      if (routine.status !== 'active') continue;
      if (!state.routines.kinds.includes(routine.spec.kind)) continue;
      const spec = routine.spec;
      if (spec.kind === 'commute-work') {
        const leave = parseClockMinutes(spec.leaveAt);
        if (leave !== undefined) consider(nextDailyAfter(now, dayLengthMs, leave).at);
      } else if (spec.kind === 'sleep' && 'at' in spec.trigger) {
        const at = parseClockMinutes(spec.trigger.at);
        if (at !== undefined) consider(nextDailyAfter(now, dayLengthMs, at).at);
      }
    }
  }
  return next;
}

function routineSummary(spec: RoutineSpec): string {
  switch (spec.kind) {
    case 'eat':
      return `eat own ${spec.foods.map((food) => food.commodity).join(' or ')} (${spec.quantityPerMeal}) when satiety is below ${spec.whenSatietyBelow}`;
    case 'sleep':
      return `sleep at your residence until ${spec.until}`;
    case 'commute-work':
      return `leave at ${spec.leaveAt} for ${spec.placeId}, work as ${spec.occupationName} until ${spec.workUntil}${spec.returnHome ? ', then return home' : ''}`;
    case 'watch':
      return `watch ${spec.commodity} ${spec.crosses} ${spec.value} for a ${spec.side} decision`;
    case 'open-shop':
      return 'open the shop (reserved extension)';
  }
}

/** One bounded, factual routine section for a resident's context (Wave 2 wires it into context.ts). */
export function routinesContext(state: OpenSocietyState, actorId: string) {
  if (state.routines === undefined) return undefined;
  const resident = state.residents[actorId];
  if (resident === undefined) return undefined;
  const routines = [...(resident.routines ?? [])];
  return {
    enabled: true as const,
    maxRoutines: state.routines.maxRoutines,
    kinds: state.routines.kinds,
    count: routines.length,
    routines: routines.map((routine) => ({
      id: routine.id,
      revision: routine.revision,
      status: routine.status,
      kind: routine.spec.kind,
      summary: routineSummary(routine.spec),
      origin: routine.origin,
      ...(routine.createdAt === undefined ? {} : { createdAt: routine.createdAt }),
      ...(routine.confirmedAt === undefined ? {} : { confirmedAt: routine.confirmedAt }),
      ...(routine.lastOccurrence === undefined ? {} : { lastOccurrence: routine.lastOccurrence }),
    })),
    listWith: 'routines.list' as const,
    note: 'These are your own standing instructions. They run only while active and only inside their written terms; pausing or cancelling changes future occurrences, never an intent already running.',
  };
}
