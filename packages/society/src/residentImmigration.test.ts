import { expect, test } from 'vitest';
import {
  RESIDENT_IMMIGRATION_VERSION,
  decideResidentArrivals,
  type ResidentImmigrationPolicy,
} from './residentImmigration';

const policy = (
  maxArrivalsPerInterval: number,
  maxPopulation: number,
): ResidentImmigrationPolicy => ({
  version: RESIDENT_IMMIGRATION_VERSION,
  intervalMs: 86_400_000,
  maxArrivalsPerInterval,
  maxPopulation,
});
const dwellings = [
  { locationId: 'b', vacant: 2 },
  { locationId: 'a', vacant: 2 },
  { locationId: 'c', vacant: 3 },
];

test('arrivals are the smallest of the three limits, and say which one bound', () => {
  expect(decideResidentArrivals(policy(2, 100), { population: 10, dwellings })).toMatchObject({
    arrivals: 2,
    vacancy: 7,
    limitedBy: 'max-arrivals',
  });
  expect(decideResidentArrivals(policy(20, 100), { population: 10, dwellings })).toMatchObject({
    arrivals: 7,
    limitedBy: 'vacancy',
  });
  expect(decideResidentArrivals(policy(20, 13), { population: 10, dwellings })).toMatchObject({
    arrivals: 3,
    limitedBy: 'max-population',
  });
  expect(decideResidentArrivals(policy(20, 5), { population: 10, dwellings }).arrivals).toBe(0);
  expect(
    decideResidentArrivals(policy(20, 100), {
      population: 10,
      dwellings: [{ locationId: 'a', vacant: 0 }],
    }),
  ).toEqual({ population: 10, vacancy: 0, arrivals: 0, limitedBy: 'vacancy', placements: [] });
});

test('each newcomer takes a home in the place with the most free slots, ties by place', () => {
  expect(decideResidentArrivals(policy(5, 100), { population: 0, dwellings }).placements).toEqual([
    'c',
    'a',
    'b',
    'c',
    'a',
  ]);
});

test('the policy is validated', () => {
  expect(() => decideResidentArrivals(policy(-1, 10), { population: 0, dwellings })).toThrow(
    'invalid-resident-immigration-policy',
  );
  expect(() =>
    decideResidentArrivals({ ...policy(1, 10), intervalMs: 0 }, { population: 0, dwellings }),
  ).toThrow('invalid-resident-immigration-policy');
});
