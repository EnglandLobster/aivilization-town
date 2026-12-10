import { describe, expect, test } from 'vitest';
import {
  decideEncounterRecords,
  emptyEncounterRecall,
  encounterFragments,
  recordSighting,
} from './index';

const terms = { version: 'encounter-recall-v1' as const, maxFragments: 2 };

describe('encounter recall', () => {
  test('a bounded look records one fact per person present and none for the resident itself', () => {
    const records = decideEncounterRecords({
      residentId: 'r-a',
      placeId: 'tea-house',
      at: 10,
      presentIds: ['r-c', 'r-a', 'r-b', 'r-d'],
      maxRecords: 2,
    });
    expect(records.map((record) => record.otherId)).toEqual(['r-b', 'r-c']);
  });

  test('a count and a date, never a score', () => {
    let state = emptyEncounterRecall();
    state = recordSighting(state, {
      residentId: 'r-a',
      otherId: 'r-b',
      placeId: 'tea-house',
      at: 10,
    });
    state = recordSighting(state, { residentId: 'r-a', otherId: 'r-b', placeId: 'inn', at: 20 });
    state = recordSighting(state, {
      residentId: 'r-a',
      otherId: 'r-c',
      placeId: 'tea-house',
      at: 15,
    });
    const fragments = encounterFragments(state, 'r-a', terms);
    expect(fragments.map((fragment) => fragment.otherId)).toEqual(['r-b', 'r-c']);
    expect(fragments[0]).toMatchObject({ metCount: 2, lastSeenAt: 20, lastPlaceId: 'inn' });
    expect(fragments[0] && Object.keys(fragments[0])).toEqual([
      'version',
      'residentId',
      'otherId',
      'metCount',
      'lastSeenAt',
      'lastPlaceId',
    ]);
  });

  test('one resident cannot read another resident memory', () => {
    let state = emptyEncounterRecall();
    state = recordSighting(state, {
      residentId: 'r-a',
      otherId: 'r-b',
      placeId: 'tea-house',
      at: 10,
    });
    expect(encounterFragments(state, 'r-b', terms)).toEqual([]);
  });
});
