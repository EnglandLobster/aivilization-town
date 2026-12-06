import type { OpenSocietyState } from '../types';

/**
 * Stage 1 checkpoint hook. `nextBodyBoundary` is the instant at which a pending signal or a
 * predicted body-threshold crossing must be handled; Track 2 implements it. Without the interrupt
 * policy it returns `undefined`, so scheduling and advance-time targets are unchanged.
 *
 * `planResidentRound` calls it per resident; `advanceTime` calls it for the whole state.
 */
export function nextBodyBoundary(_state: OpenSocietyState, _actorId?: string): number | undefined {
  void _state;
  void _actorId;
  return undefined;
}

/**
 * The next safe point at which a running activity may hand control back (Track 2). Not used in
 * Wave 0; it is exported so both the body executor and the interrupt hook can share one rule.
 */
export function nextCheckpointAt(
  _state: OpenSocietyState,
  _actorId: string,
  _now: number,
): number | undefined {
  void _state;
  void _actorId;
  void _now;
  return undefined;
}
