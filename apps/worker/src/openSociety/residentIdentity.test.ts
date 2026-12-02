import { expect, test } from 'vitest';
import { arrivedResidentIds } from './residentIdentity';
import type { ResidentIdentity } from './types';

test('arrivals stay in arrival order when serials outgrow the series width', () => {
  // A two-digit series: the hundredth arrival is `resident-100`, which sorts before
  // `resident-98` as text. The key order of the table must not matter either.
  const identity = (id: string) => ({ id }) as ResidentIdentity;
  const arrivedResidents = Object.fromEntries(
    ['resident-100', 'resident-99', 'resident-07', 'resident-101', 'resident-98'].map((id) => [
      id,
      identity(id),
    ]),
  );
  expect(arrivedResidentIds({ arrivedResidents })).toEqual([
    'resident-07',
    'resident-98',
    'resident-99',
    'resident-100',
    'resident-101',
  ]);
  expect(arrivedResidentIds({})).toEqual([]);
});
