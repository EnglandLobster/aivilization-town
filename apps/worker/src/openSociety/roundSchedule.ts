import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { OpenSocietyState, ResidentRuntimeState } from './types';

/**
 * The one scheduling decision every runner shares (`run`, the daemon, partition execution): who
 * acts in the next round, or how far the clock moves first. Everyone in a round decides on the
 * world at the same simulated instant; the clock moves only between rounds.
 *
 * With `resident-wake-grid-v1`, opportunities start only at multiples of the quantum. A resident
 * whose wake falls between grid instants is due at the next one, and when nobody is due the clock
 * moves straight to the next instant at which someone is (the ends of activities and reminders
 * passed on the way are booked by `advanceTime` at that instant). A resident gets at most one
 * opportunity per instant (a turn handed back after a provider failure does not count), so a
 * frozen clock cannot loop and no post-round cadence is needed.
 *
 * Without the policy this is the historical schedule: due from the exact wake time, the clock
 * moved to the exact next wake, and callers charge `postRoundAdvanceMs` after each round.
 */
export type ResidentRoundPlan =
  /** `actorIds`: at most `limit` of the `due` residents, longest-waiting first. */
  | { readonly kind: 'round'; readonly actorIds: readonly string[]; readonly due: number }
  | { readonly kind: 'advance'; readonly deltaMs: number }
  /** Nothing will ever wake anyone: no resident in the world, reminder or activity ahead. */
  | { readonly kind: 'idle' };

const MAX_ADVANCE_MS = 86_400_000;

/**
 * Whether the resident already had their opportunity at the current instant. A turn still marked
 * running was interrupted (callers never plan while their own turns run) and stays due, because
 * beginTurn resumes it; a turn handed back after a provider failure does not count.
 */
function hadOpportunityNow(state: OpenSocietyState, resident: ResidentRuntimeState): boolean {
  // beginTurn names turns `turn-${ordinal}-${actorId}` with the ordinal it records here.
  const last = state.turns[`turn-${resident.lastTurnOrdinal}-${resident.actorId}`];
  return last?.startedAt === state.world.clock.now && last.status !== 'running' && !last.requeued;
}

/** Residents who may start an opportunity now, longest-waiting first. */
export function dueResidents(state: OpenSocietyState, policy: OpenAgentPolicy): string[] {
  const now = state.world.clock.now;
  const grid = policy.wakeGrid;
  if (grid !== undefined && now % grid.quantumMs !== 0) return [];
  return Object.values(state.residents)
    .filter(
      (resident) =>
        resident.nextWakeAt <= now &&
        state.world.agents[resident.actorId] !== undefined &&
        (grid === undefined || !hadOpportunityNow(state, resident)),
    )
    .sort((a, b) => a.lastTurnOrdinal - b.lastTurnOrdinal || a.actorId.localeCompare(b.actorId))
    .map((resident) => resident.actorId);
}

export function planResidentRound(
  state: OpenSocietyState,
  policy: OpenAgentPolicy,
  limit: number,
): ResidentRoundPlan {
  const due = dueResidents(state, policy);
  if (due.length > 0) return { kind: 'round', actorIds: due.slice(0, limit), due: due.length };
  const now = state.world.clock.now;
  const quantum = policy.wakeGrid?.quantumMs;
  const align = (at: number) => (quantum === undefined ? at : Math.ceil(at / quantum) * quantum);
  let next = Infinity;
  const consider = (at: number) => {
    if (Number.isSafeInteger(at) && at > now && at < next) next = at;
  };
  for (const resident of Object.values(state.residents)) {
    if (state.world.agents[resident.actorId] === undefined) continue;
    // On the grid, someone who already acted at this instant is next due at a later one.
    consider(
      quantum === undefined
        ? resident.nextWakeAt
        : align(Math.max(resident.nextWakeAt, hadOpportunityNow(state, resident) ? now + 1 : now)),
    );
  }
  for (const reminder of Object.values(state.reminders))
    if (!reminder.done) consider(align(reminder.at));
  for (const activity of Object.values(state.world.activityTimeByAgent))
    consider(align(activity.availableAt));
  return next === Infinity
    ? { kind: 'idle' }
    : { kind: 'advance', deltaMs: Math.min(MAX_ADVANCE_MS, next - now) };
}

/** Simulated time charged after each round: only in towns without a wake grid (historical). */
export function postRoundAdvanceMs(policy: OpenAgentPolicy): number | undefined {
  return policy.wakeGrid === undefined
    ? Math.min(policy.opportunityCadenceMs ?? 1000, MAX_ADVANCE_MS)
    : undefined;
}
