import { createHash } from 'node:crypto';
import type { OpenAgentPolicy } from '@aivilization/agent-runtime';
import type { ResidentRuntimeState } from './types';

/**
 * The scheduler's same-instant ordering port: residents due at one instant, in the order the
 * runner's free slots take them (and so the order their decisions commit in). The scheduler asks
 * this port and nothing else; an ordering is a founding-time town policy (`schedule-order-v1`),
 * recorded in the manifest, so a replay of the journal never depends on it.
 *
 * - default (no policy): longest-waiting first (`lastTurnOrdinal`), ties by actor id. After the
 *   first wake this is a rotation, but with similar wake cycles it carries the opening id order on.
 * - `seeded-shuffle`: a fresh permutation per instant, keyed by the seed, the instant and the actor
 *   id; no id is permanently first, and the same seed gives the same order.
 * - `reversed`: longest-waiting first, ties by descending actor id (the id-order control).
 */
export type SameInstantOrder = (
  due: readonly ResidentRuntimeState[],
  now: number,
) => ResidentRuntimeState[];

const longestWaiting: SameInstantOrder = (due) =>
  [...due].sort(
    (a, b) => a.lastTurnOrdinal - b.lastTurnOrdinal || a.actorId.localeCompare(b.actorId),
  );

const reversedTies: SameInstantOrder = (due) =>
  [...due].sort(
    (a, b) => a.lastTurnOrdinal - b.lastTurnOrdinal || b.actorId.localeCompare(a.actorId),
  );

function seededShuffle(seed: string): SameInstantOrder {
  return (due, now) =>
    due
      .map((resident) => ({
        resident,
        key: createHash('sha256').update(`${seed}\n${now}\n${resident.actorId}`).digest('hex'),
      }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((entry) => entry.resident);
}

/** The ordering a town's policy names. */
export function sameInstantOrderOf(
  policy: Pick<OpenAgentPolicy, 'scheduleOrder'>,
): SameInstantOrder {
  const order = policy.scheduleOrder;
  if (order === undefined) return longestWaiting;
  if (order.order === 'seeded-shuffle') return seededShuffle(order.seed);
  return reversedTies;
}
