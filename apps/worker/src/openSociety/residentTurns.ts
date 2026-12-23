import type { OpenSocietyState, ResidentTurn } from './types';

/**
 * A resident's latest finished turn. The resident record names it (`lastFinishedTurnId`); a town
 * whose journal was written before that field existed still refers to its finished turn as
 * `activeTurnId` until the next one begins, so it is found there.
 */
export function lastFinishedTurn(
  state: Pick<OpenSocietyState, 'residents' | 'turns'>,
  actorId: string,
): ResidentTurn | undefined {
  const resident = state.residents[actorId];
  if (resident === undefined) return undefined;
  if (resident.lastFinishedTurnId !== undefined) return state.turns[resident.lastFinishedTurnId];
  const active =
    resident.activeTurnId === undefined ? undefined : state.turns[resident.activeTurnId];
  return active !== undefined && active.status !== 'running' ? active : undefined;
}

/** Since when a resident has not read what was said to them, by their last finished turn. */
export const unreadSince = (last: ResidentTurn | undefined): number =>
  last?.unreadSince ?? last?.startedAt ?? 0;

/** The driver session a resident's next wake resumes, read as `lastFinishedTurn` is. */
export function residentSessionId(
  state: Pick<OpenSocietyState, 'residents' | 'turns'>,
  actorId: string,
): string | undefined {
  return state.residents[actorId]?.sessionId ?? lastFinishedTurn(state, actorId)?.sessionId;
}
