import { expect, test } from 'vitest';
import { parseAtlas } from '../client/society/atlas/source';

test('refuses mismatched commits and resident words without attribution', () => {
  const frame = {
    schema: 'town-atlas-v1',
    at: 0,
    commit: 1,
    overview: { trades: {}, enterprises: {} },
    people: [],
    sites: [],
    foundingLocations: [],
    keyframes: [{ commit: 1, at: 0 }],
  };
  expect(parseAtlas(frame, 1)).toEqual(frame);
  expect(() => parseAtlas(frame, 0)).toThrow();
  expect(() =>
    parseAtlas(
      { ...frame, resident: { residentId: 'p', day: { quotes: [{ authorId: 'p', text: 'hi' }] } } },
      1,
      'p',
    ),
  ).toThrow('resident-card:quote');
});
