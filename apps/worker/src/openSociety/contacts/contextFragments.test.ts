import { describe, expect, test } from 'vitest';
import type { OpenSocietyState } from '../types';
import {
  residentSelfContextFragments,
  RESIDENT_SELF_ENCOUNTER_FRAGMENTS,
} from '../contextDelivery';

const stateWith = (sightings: Record<string, unknown>): OpenSocietyState =>
  ({ w2b: { families: { encounters: { sightings } } } }) as unknown as OpenSocietyState;

describe('resident self context fragments', () => {
  test('a town without encounter memory shows none', () => {
    expect(residentSelfContextFragments({} as OpenSocietyState, 'r-a')).toEqual([]);
  });

  test('only the resident own memory is shown, bounded, with a count and a date', () => {
    const state = stateWith({
      'r-a': {
        'r-b': { metCount: 3, lastSeenAt: 20, lastPlaceId: 'tea-house' },
        'r-c': { metCount: 1, lastSeenAt: 10 },
      },
      'r-b': { 'r-a': { metCount: 9, lastSeenAt: 99 } },
    });
    const fragments = residentSelfContextFragments(state, 'r-a');
    expect(fragments.map((fragment) => fragment.values['otherId'])).toEqual(['r-b', 'r-c']);
    expect(fragments[0]?.feature).toBe('encounter-recall-v1');
    expect(fragments[0]?.values).toEqual({
      otherId: 'r-b',
      metCount: 3,
      lastSeenAt: 20,
      lastPlaceId: 'tea-house',
    });
    expect(fragments.every((fragment) => !('score' in fragment.values))).toBe(true);
    expect(residentSelfContextFragments(state, 'r-b')[0]?.values['metCount']).toBe(9);
    expect(RESIDENT_SELF_ENCOUNTER_FRAGMENTS).toBe(5);
  });

  test('more sightings than the delivery bound are truncated', () => {
    const own: Record<string, unknown> = {};
    for (let index = 0; index < 8; index += 1)
      own[`r-${index}`] = { metCount: 1, lastSeenAt: index };
    expect(residentSelfContextFragments(stateWith({ 'r-a': own }), 'r-a')).toHaveLength(5);
  });
});
