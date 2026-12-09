import { describe, expect, test } from 'vitest';
import { exposureDose, MAX_EXPOSURE_HEALTH_DELTA, MAX_EXPOSURE_SLEEP_DELTA } from './exposure';

const response = { fieldKind: 'noise', threshold: 2, maxEffect: 0.5 };

describe('exposure dose-response', () => {
  test('below the threshold there is no effect; the effect is bounded and monotone', () => {
    expect(exposureDose({ reading: 2, ceiling: 10, dwellMs: 86_400_000, response })).toMatchObject({
      effect: 0,
      healthDelta: 0,
      sleepQualityDelta: 0,
    });
    const low = exposureDose({ reading: 4, ceiling: 10, dwellMs: 43_200_000, response });
    const high = exposureDose({ reading: 8, ceiling: 10, dwellMs: 43_200_000, response });
    expect(high.effect).toBeGreaterThan(low.effect);
    expect(high.effect).toBeLessThanOrEqual(0.5);
    expect(high.healthDelta).toBeLessThanOrEqual(MAX_EXPOSURE_HEALTH_DELTA);
    expect(high.sleepQualityDelta).toBeLessThanOrEqual(MAX_EXPOSURE_SLEEP_DELTA);
  });

  test('dwell scales linearly up to one day and saturates', () => {
    const short = exposureDose({ reading: 10, ceiling: 10, dwellMs: 3_600_000, response });
    const long = exposureDose({ reading: 10, ceiling: 10, dwellMs: 86_400_000, response });
    expect(long.healthDelta).toBeCloseTo(short.healthDelta * 24, 9);
    const longer = exposureDose({ reading: 10, ceiling: 10, dwellMs: 2 * 86_400_000, response });
    expect(longer.healthDelta).toBe(long.healthDelta);
    expect(() => exposureDose({ reading: -1, ceiling: 10, dwellMs: 1, response })).toThrow(
      'reading',
    );
  });
});
