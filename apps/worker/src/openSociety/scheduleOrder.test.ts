/**
 * schedule-order-v1, the scheduler's same-instant ordering port: no policy keeps the historical
 * order byte for byte; a seeded shuffle is a fresh, reproducible permutation per instant.
 */
import { expect, test } from 'vitest';
import { sameInstantOrderOf } from './scheduleOrder';
import type { ResidentRuntimeState } from './types';

const due = Array.from(
  { length: 12 },
  (_, index) =>
    ({
      actorId: `r${String(index + 1).padStart(2, '0')}`,
      lastTurnOrdinal: index < 6 ? 0 : 5,
    }) as unknown as ResidentRuntimeState,
);
const ids = (list: readonly ResidentRuntimeState[]) => list.map((resident) => resident.actorId);

test('default: longest-waiting first, ties by id; reversed breaks ties the other way', () => {
  expect(ids(sameInstantOrderOf({})(due, 0))).toEqual(ids(due));
  const reversed = sameInstantOrderOf({
    scheduleOrder: { version: 'schedule-order-v1', order: 'reversed', seed: 's' },
  })(due, 0);
  expect(ids(reversed)).toEqual([
    ...ids(due.slice(0, 6)).reverse(),
    ...ids(due.slice(6)).reverse(),
  ]);
});

test('seeded shuffle: reproducible per seed and instant, a different order at another instant', () => {
  const shuffle = (seed: string) =>
    sameInstantOrderOf({
      scheduleOrder: { version: 'schedule-order-v1', order: 'seeded-shuffle', seed },
    });
  const first = ids(shuffle('a')(due, 300_000));
  expect(ids(shuffle('a')(due, 300_000))).toEqual(first);
  expect([...first].sort()).toEqual(ids(due));
  expect(first).not.toEqual(ids(due));
  expect(ids(shuffle('a')(due, 600_000))).not.toEqual(first);
  expect(ids(shuffle('b')(due, 300_000))).not.toEqual(first);
});
