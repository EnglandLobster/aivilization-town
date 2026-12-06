import type { OpenSocietyState } from '../types';
import { nextDailyAfter, parseClockMinutes, routineDayLength } from './routineSpec';

/**
 * The next clock-based routine boundary strictly after now: a sleep `at` time or a commute
 * `leaveAt`. Condition-triggered routines return nothing here by design.
 *
 * This lives in its own module (rather than `routineSignals.ts`) so the interrupt checkpoint code
 * can read it without importing the signal sources: `attention -> checkpoints -> signals` and
 * `routineScheduler -> attention` would otherwise form an import cycle. `routineSignals.ts`
 * re-exports it for the historical import path.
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
