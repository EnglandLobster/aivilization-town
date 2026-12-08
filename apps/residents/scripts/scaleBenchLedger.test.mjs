// Pure-function tests for the `scale-bench-v2` ledgers. No town, no runtime, no disk: percentiles,
// reason families, event counting, the power-law fit and the evidence labels are fixed here so a
// later change to the benchmark cannot quietly relabel an extrapolation as a measurement.
import { describe, expect, test } from 'vitest';
import {
  buildBrainLedger,
  buildComputeLedger,
  buildEventLedger,
  buildGridFit,
  eventCount,
  extrapolate,
  fitPowerLaw,
  normalizeWakeReason,
  percentiles,
  SCALE_BENCH_SCHEMA_VERSION,
  summarizeWakeReasons,
} from './scaleBenchLedger.mjs';

describe('scale-bench-v2 ledger helpers', () => {
  test('the schema version names v2', () => {
    expect(SCALE_BENCH_SCHEMA_VERSION).toBe('scale-bench-v2');
  });

  test('percentiles are nearest-rank and keep an empty sample block honest', () => {
    expect(percentiles([])).toEqual({ count: 0, mean: 0, p50: 0, p95: 0, max: 0 });
    expect(percentiles([1, 2, 3, 4])).toMatchObject({ count: 4, p50: 2, p95: 4, max: 4 });
    const hundred = Array.from({ length: 100 }, (_, index) => index + 1);
    expect(percentiles(hundred)).toMatchObject({ p50: 50, p95: 95, max: 100 });
  });

  test('wake reasons keep stable families and cut per-event IDs', () => {
    expect(normalizeWakeReason('message:msg-123')).toBe('message');
    expect(normalizeWakeReason('reminder:buy bread')).toBe('reminder');
    expect(normalizeWakeReason('addressed-order:order-9')).toBe('addressed-order');
    expect(normalizeWakeReason('interrupt:addressed:message:msg-1')).toBe(
      'interrupt:addressed:message',
    );
    expect(normalizeWakeReason('free-activity')).toBe('free-activity');
    expect(normalizeWakeReason('')).toBe('unknown');
  });

  test('wake summaries are ordered by count then reason, with per-resident-day rates', () => {
    const summary = summarizeWakeReasons(
      ['message:a', 'message:b', 'activity-completed', 'activity-completed', 'free-activity'],
      5,
      2,
    );
    expect(summary[0]).toMatchObject({ reason: 'activity-completed', wakes: 2, share: 0.4 });
    expect(summary[0].perResidentDay).toBe(0.2);
    expect(summary.map(({ reason }) => reason)).toEqual([
      'activity-completed',
      'message',
      'free-activity',
    ]);
  });

  test('a commit counts durable facts, not bookkeeping tables', () => {
    expect(eventCount({})).toBe(0);
    expect(
      eventCount({
        worldEvents: [{}, {}],
        informationEvents: [{}],
        turns: [{}, {}],
        residents: [{}],
        experiences: [{}],
      }),
    ).toBe(3);
  });

  test('the power-law fit recovers a known curve and extrapolates along it', () => {
    const fit = fitPowerLaw([
      { x: 10, y: 20 },
      { x: 100, y: 2000 },
      { x: 1000, y: 200000 },
    ]);
    expect(fit.exponent).toBeCloseTo(2);
    expect(fit.scale).toBeCloseTo(0.2);
    expect(fit.r2).toBeCloseTo(1);
    expect(extrapolate(fit, 10_000)).toBeCloseTo(20_000_000);
  });

  test('the grid fit labels its one extrapolated block and keeps measured counts', () => {
    const run = (count) => ({
      count,
      compute: {
        engineSeconds: count,
        memory: { heapUsedPeakMB: count * 2 },
      },
      events: { journalBytes: count * 1000, commits: count * 10 },
    });
    const grid = buildGridFit([run(10), run(100), run(1000)], 10_000);
    expect(grid.measuredCounts).toEqual([10, 100, 1000]);
    expect(grid.extrapolation.evidence).toBe('extrapolated');
    expect(grid.extrapolation.targetCount).toBe(10_000);
    expect(grid.fits.engineSeconds.exponent).toBeCloseTo(1);
    expect(grid.extrapolation.engineSeconds).toBeCloseTo(10_000);
  });

  test('ledgers separate measured from extrapolated requests', () => {
    const brain = buildBrainLedger({
      population: 10,
      simulatedDays: 2,
      turns: 200,
      wakeReasons: ['message:a', 'message:b'],
      requestsPerWake: 4,
      requestsPerWakeSource: 'fixture',
      socialLoad: {},
    });
    expect(brain.categories.resident.wakesPerResidentDay).toBe(10);
    expect(brain.categories.resident.requests).toMatchObject({
      value: 800,
      perResidentDay: 40,
      evidence: 'extrapolated',
    });
    expect(brain.categories.resident.requestsPerWake.evidence).toBe('measured-elsewhere');
    expect(brain.categories.visitor.evidence).toBe('not-applicable');
    const events = buildEventLedger({
      commits: 100,
      events: 250,
      population: 10,
      simulatedDays: 2,
      journalBytes: 1_000_000,
      townBytes: 1_200_000,
      historyBytes: 5_000,
      commitSamples: [1, 2, 3],
    });
    expect(events).toMatchObject({
      commitsPerResidentDay: 5,
      eventsPerCommit: 2.5,
      eventsPerResidentDay: 12.5,
      journalBytesPerResidentDay: 50_000,
      commitBytes: 10_000,
    });
    const compute = buildComputeLedger({
      population: 10,
      simulatedDays: 2,
      engineSeconds: 4,
      steps: {
        invoke: [1, 2],
        advance: [],
        beginTurn: [],
        finishTurn: [],
        context: [],
      },
      founding: { manifestMs: 1, openMs: 2 },
      genesisReplay: { ms: 30, commits: 100 },
      snapshotReplay: { ms: 3, commits: 2 },
      memory: { heapUsedPeakMB: 10, maxRssMB: 20 },
      residentDays: 20,
    });
    expect(compute).toMatchObject({ engineSeconds: 4, msPerResidentDay: 200 });
  });
});
