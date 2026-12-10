import { describe, expect, test } from 'vitest';
import {
  assertFieldDiffusionTerms,
  diffusionTotals,
  FIELD_DIFFUSION_SCALE,
  settleFieldDiffusion,
  type FieldDiffusionState,
  type FieldDiffusionTerms,
} from './diffusion';

const DAY = 86_400_000;
const terms: FieldDiffusionTerms = {
  version: 'field-diffusion-v1',
  maximumHops: 4,
  edges: [
    { fromLocationId: 'kiln', toLocationId: 'east', coefficient: 0.3, distanceM: 300 },
    { fromLocationId: 'east', toLocationId: 'centre', coefficient: 0.15, distanceM: 1_800 },
    { fromLocationId: 'east', toLocationId: 'west', coefficient: 0.08, distanceM: 2_700 },
    { fromLocationId: 'centre', toLocationId: 'west', coefficient: 0.2, distanceM: 1_200 },
    { fromLocationId: 'west', toLocationId: 'centre', coefficient: 0.2, distanceM: 1_200 },
  ],
};
const start: FieldDiffusionState = { readings: {}, daySources: {}, settledThrough: 0 };
const sources = () => ({ kiln: 30, east: 12.5, centre: 4 });

describe('field-diffusion-v1 (DF1, conservation, segment equivalence)', () => {
  test('DF1: an outgoing coefficient sum at or above one is refused at founding', () => {
    expect(() => assertFieldDiffusionTerms(terms)).not.toThrow();
    const unstable: FieldDiffusionTerms = {
      ...terms,
      edges: [
        ...terms.edges,
        { fromLocationId: 'east', toLocationId: 'kiln', coefficient: 0.8, distanceM: 300 },
      ],
    };
    expect(() => assertFieldDiffusionTerms(unstable)).toThrow('invalid-field-diffusion:df1:east');
  });

  test('a settled day never amplifies the sources: the reading total equals the source total', () => {
    const settled = settleFieldDiffusion({ terms, state: start, to: DAY, dayMs: DAY, sources });
    expect(settled.steps).toBe(4);
    const totals = diffusionTotals(settled.state);
    expect(totals.sources).toBe(46.5 * FIELD_DIFFUSION_SCALE);
    expect(totals.readings).toBeLessThanOrEqual(totals.sources);
    expect(totals.readings).toBe(totals.sources);
    // The field moved: the kiln lost to the east, the west gained without a source of its own.
    expect(settled.state.readings['kiln']!).toBeLessThan(30 * FIELD_DIFFUSION_SCALE);
    expect(settled.state.readings['west']!).toBeGreaterThan(0);
    for (const value of Object.values(settled.state.readings))
      expect(value).toBeGreaterThanOrEqual(0);
  });

  test('one whole-day settlement equals any segmentation byte for byte', () => {
    const whole = settleFieldDiffusion({ terms, state: start, to: 2 * DAY, dayMs: DAY, sources });
    let state = start;
    for (const to of [3_600_000, DAY / 4 + 1, DAY / 2, DAY - 1, DAY, DAY + 7_200_000, 2 * DAY])
      state = settleFieldDiffusion({ terms, state, to, dayMs: DAY, sources }).state;
    expect(JSON.stringify(state)).toBe(JSON.stringify(whole.state));
    expect(settleFieldDiffusion({ terms, state, to: 2 * DAY, dayMs: DAY, sources }).steps).toBe(0);
  });
});
