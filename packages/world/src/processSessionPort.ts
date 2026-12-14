/**
 * The real `ProcessSessionPort` implementation (W1 Track A).
 *
 * `createInMemoryProcessSessionPort` in `ports.ts` is the test double. This module builds the same
 * calendar from committed process sessions and committed dining reservations, and exposes it to
 * another context (dining, Track B) without that context importing the process aggregate. A
 * session that occupies several station lanes appears as one request per lane; releasing the
 * session id releases all its lanes.
 *
 * Every occupancy is rebuilt from the committed projection: a port created after a reopen sees
 * exactly the sessions and meals the journal holds, never a handler-local `Map`.
 */
import type { ProcessV2State } from '@aivilization/materials';
import type { WorldProjection } from './projection';
import { activeFactorySessions, factoryStateOf } from './industryFactoryModel';
import type { ProcessSessionPort, ProcessSessionRequest } from './ports';

const overlaps = (a: { from: number; to: number }, b: { from: number; to: number }): boolean =>
  a.from < b.to && b.from < a.to;

/** One request per occupied lane, so a multi-lane session is exclusive on every lane. */
export function processSessionRequests(state: ProcessV2State): readonly ProcessSessionRequest[] {
  return Object.values(state.sessions)
    .filter((session) => session.status === 'active')
    .flatMap((session) =>
      Array.from({ length: session.slots }, (_, lane) => ({
        sessionId: `${session.sessionId}#${session.siteSlot + lane}`,
        processId: session.processId,
        stationId: session.stationId,
        actorId: session.actorId,
        slot: session.siteSlot + lane,
        from: session.startedAt,
        to: session.endsAt,
        ...(session.toolBatchIds.length === 0 ? {} : { toolBatchIds: [...session.toolBatchIds] }),
      })),
    );
}

/** The seat and kitchen lanes a committed served meal holds for its interval. */
export function diningReservationRequests(
  projection: WorldProjection,
): readonly ProcessSessionRequest[] {
  return Object.values(projection.w1Dining?.reservations ?? {}).map((reservation) => ({
    sessionId: reservation.sessionId,
    processId: reservation.processId,
    stationId: reservation.stationId,
    actorId: reservation.actorId,
    slot: reservation.slot,
    from: reservation.from,
    to: reservation.to,
  }));
}

/** Active factory batch sessions, one request per occupied lane on the shared calendar. */
export function factorySessionRequests(
  projection: WorldProjection,
): readonly ProcessSessionRequest[] {
  return activeFactorySessions(factoryStateOf(projection)).flatMap((session) => {
    const toolBatchIds =
      session.evaluation.kind === 'recipe'
        ? session.evaluation.toolWear.map((wear) => wear.batchId)
        : session.evaluation.evaluation.toolWear.map((wear) => wear.batchId);
    return Array.from({ length: session.slots }, (_, lane) => ({
      sessionId: `factory:${session.sessionId}#${session.siteSlot + lane}`,
      processId: session.lineId,
      stationId: session.stationId,
      actorId: session.workerId,
      slot: session.siteSlot + lane,
      from: session.startedAt,
      to: session.endsAt,
      ...(toolBatchIds.length === 0 ? {} : { toolBatchIds }),
    }));
  });
}

/** A deterministic calendar pre-loaded with committed sessions and dining reservations. */
export function createProjectedProcessSessionPort(
  initial: readonly ProcessSessionRequest[] = [],
): ProcessSessionPort & {
  register(request: ProcessSessionRequest): void;
  reset(): void;
} {
  const sessions = new Map<string, ProcessSessionRequest>();
  const calendar = (): ProcessSessionPort => ({
    request: (request) => {
      for (const active of sessions.values()) {
        if (!overlaps(active, request)) continue;
        if (active.actorId === request.actorId) return { accepted: false, reason: 'actor-busy' };
        if (active.stationId === request.stationId && active.slot === request.slot)
          return { accepted: false, reason: 'station-slot-taken' };
        if (
          request.toolBatchIds !== undefined &&
          active.toolBatchIds !== undefined &&
          active.toolBatchIds.some((batch) => request.toolBatchIds!.includes(batch))
        )
          return { accepted: false, reason: 'tool-busy' };
      }
      sessions.set(request.sessionId, request);
      return { accepted: true };
    },
    release: (sessionId) => {
      sessions.delete(sessionId);
      for (const id of [...sessions.keys()])
        if (id.startsWith(`${sessionId}#`)) sessions.delete(id);
    },
    activeSessions: () => [...sessions.values()],
  });
  const port = calendar();
  const register = (request: ProcessSessionRequest): void => {
    sessions.set(request.sessionId, request);
  };
  for (const request of initial) register(request);
  return {
    ...port,
    register,
    reset: () => sessions.clear(),
  };
}

/** The port a world handler gives another context for the current committed state. */
export function processSessionPortForState(state: ProcessV2State): ProcessSessionPort {
  return createProjectedProcessSessionPort(processSessionRequests(state));
}

/** Both kinds of committed occupancy: process sessions and served-meal reservations. */
export function processSessionPortForWorld(world: WorldProjection): ProcessSessionPort {
  return createProjectedProcessSessionPort([
    ...(world.materials?.processV2 === undefined
      ? []
      : processSessionRequests(world.materials.processV2)),
    ...factorySessionRequests(world),
    ...diningReservationRequests(world),
  ]);
}
