import { formatYuan, getSpotPrice } from '@aivilization/economy';
import { resolveAgentRegion, resolveMarketPool, type WorldProjection } from '@aivilization/world';
import type { OpenSocietyState } from '../types';
import { sortedResidentIds } from '../interrupts/sortedResidents';
import type { InterruptSource } from '../interrupts/interruptTypes';
import { ownedFoodSource } from './routineScheduler';
import type { RoutineSpec } from './routineTypes';
import { nextRoutineBoundary } from './routineBoundary';

export { nextRoutineBoundary };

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
    const day =
      input.clock.dayLengthMs === undefined ? undefined : Math.floor(at / input.clock.dayLengthMs);
    const signals: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];
    // scale-engine-v3 E6: with the due indexes, only the residents that may hold a routine.
    for (const residentId of input.indexes?.routineHolders(state, input.effects) ??
      sortedResidentIds(state.residents)) {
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
            key: `food-out:${routine.id}:day-${day ?? 'unknown'}`,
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
    const day =
      input.clock.dayLengthMs === undefined ? undefined : Math.floor(at / input.clock.dayLengthMs);
    const signals: {
      residentId: string;
      signal: {
        key: string;
        detectedAt: number;
        summary: string;
        sourceIds: readonly string[];
      };
    }[] = [];
    for (const residentId of input.indexes?.routineHolders(state, input.effects) ??
      sortedResidentIds(state.residents)) {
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
            key: `self-condition:${routine.id}:${routine.spec.crosses}:day-${day ?? 'unknown'}`,
            detectedAt: at,
            summary: `${routine.spec.commodity} is ${formatYuan(price)}, at or ${routine.spec.crosses} your line ${formatYuan(routine.spec.value)} for a ${routine.spec.side} decision. The routine only reports the crossing; it does not trade.`,
            sourceIds: [routine.id],
          },
        });
      }
    }
    return signals;
  },
};

/**
 * The next clock-based routine boundary lives in `routineBoundary.ts` and is re-exported above.
 */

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
    case 'buy':
      return `keep ${spec.commodity}: below ${spec.whenBelow}, buy up to ${spec.upTo} at no more than ${formatYuan(spec.maxUnitPrice)} a unit${spec.orSamePlace ? ', or another counter of it at the same place' : ''}${spec.supplierId === undefined ? '' : `, only from supplier ${spec.supplierId}`}`;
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
