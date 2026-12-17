import { describe, expect, test } from 'vitest';
import {
  buildCapacityBudget,
  KV_CACHE_TOKENS_SINGLE_PRO_6000,
  MODEL_CAPACITY_ASSUMPTIONS,
  parseGnuTimeVerbose,
  percentileSummary,
  profileConfig,
  summarizeTokenSamples,
} from './scaleCapacityBudget';

describe('scaleCapacityBudget helpers', () => {
  test('profiles cover the requested ladder and reject unknown profiles', () => {
    const quick = profileConfig('quick');
    expect(quick.single.map((point) => point.count)).toEqual([150]);
    expect(quick.multi.map((point) => point.towns)).toEqual([3]);
    const full = profileConfig('full');
    expect(full.single.map((point) => point.count)).toEqual([150, 300, 500, 1000]);
    expect(full.single.every((point) => point.days >= 1 && point.days <= 2)).toBe(true);
    expect(full.multi.map((point) => `${point.towns}x${point.perTown}`)).toEqual([
      '3x100',
      '10x100',
    ]);
    expect(full.multi.every((point) => point.epochs >= 24)).toBe(true);
    expect(() => profileConfig('other')).toThrow('unknown-profile');
  });

  test('percentile summaries handle empty and sorted-looking inputs deterministically', () => {
    expect(percentileSummary([])).toEqual({ count: 0, mean: 0, p50: 0, p95: 0, max: 0 });
    const summary = percentileSummary([10, 1, 5, 2, 8]);
    expect(summary.count).toBe(5);
    expect(summary.mean).toBeCloseTo(5.2, 2);
    expect(summary.p50).toBe(5);
    expect(summary.p95).toBe(10);
    expect(summary.max).toBe(10);
  });

  test('parses GNU time -v elapsed seconds and max RSS megabytes', () => {
    const text = [
      '\tCommand being timed: "node"',
      '\tElapsed (wall clock) time (h:mm:ss or m:ss): 1:02:03.50',
      '\tMaximum resident set size (kbytes): 2097152',
    ].join('\n');
    expect(parseGnuTimeVerbose(text)).toEqual({ wallSeconds: 3723.5, maxRssMb: 2048 });
    expect(parseGnuTimeVerbose('Elapsed (wall clock) time (h:mm:ss or m:ss): 12.5')).toEqual({
      wallSeconds: 12.5,
    });
    expect(parseGnuTimeVerbose('no timing lines')).toEqual({});
  });

  test('token samples summarize openings and wakes separately and average them', () => {
    const stats = summarizeTokenSamples({
      openingMessageTokens: [1000, 1200, 1400],
      wakeMessageTokens: [800, 900],
      dossierTokens: [2000, 2200],
      contextMs: [2, 4],
      dossierMs: [1, 3],
    });
    expect(stats.openings).toBe(3);
    expect(stats.wakes).toBe(2);
    expect(stats.meanOpeningMessageTokens).toBe(1200);
    expect(stats.meanWakeMessageTokens).toBe(850);
    expect(stats.meanMessageTokens).toBe(1025);
    expect(stats.wakeMessageTokens.p95).toBe(900);
    const openingOnly = summarizeTokenSamples({
      openingMessageTokens: [900],
      wakeMessageTokens: [],
      dossierTokens: [],
      contextMs: [],
      dossierMs: [],
    });
    expect(openingOnly.meanMessageTokens).toBe(900);
    expect(openingOnly.wakeMessageTokens.count).toBe(0);
  });

  test('capacity budget is explicit, uses the full KV formula, and scales with population', () => {
    const tokenStats = summarizeTokenSamples({
      openingMessageTokens: [1800],
      wakeMessageTokens: [1200],
      dossierTokens: [2400],
      contextMs: [2],
      dossierMs: [1],
    });
    const budget = buildCapacityBudget({
      tokenStats,
      staticPrefixTokens: 4000,
      wakesPerResidentDay: 20,
      requestsPerWake: 4,
    });
    expect(budget.evidence).toBe('extrapolated-from-script-tokens-and-cited-model-rates');
    expect(budget.assumptions.promptTokensPerRequest).toBe(5500);
    expect(budget.assumptions.kvCacheTokens).toBe(KV_CACHE_TOKENS_SINGLE_PRO_6000);
    expect(budget.assumptions.model).toEqual(MODEL_CAPACITY_ASSUMPTIONS);
    const byId = Object.fromEntries(budget.targets.map((target) => [target.id, target]));
    const target = byId['1x500']!;
    expect(target.wakesPerSimDay).toBe(10_000);
    expect(target.requestsPerSimDay).toBe(40_000);
    expect(target.kvTokensPerSlot).toBe(5500 + MODEL_CAPACITY_ASSUMPTIONS.outputTokensPerRequest);
    expect(target.kvConcurrentSlots).toBe(
      Math.floor(KV_CACHE_TOKENS_SINGLE_PRO_6000 / target.kvTokensPerSlot),
    );
    expect(target.kvUsageAtGatewaySlots).toBeGreaterThan(0);
    expect(target.kvUsageAtGatewaySlots).toBeLessThanOrEqual(1);
    expect(byId['1x1000']!.requestsPerSimDay).toBe(2 * target.requestsPerSimDay);
    expect(byId['10x100']!.residents).toBe(1000);
    expect(byId['10x100']!.towns).toBe(10);
    expect(byId['1x1000']!.minWallHoursPerSimDayAtServerThroughput).toBeLessThan(
      byId['1x1000']!.wallHoursPerSimDayAtGatewaySlots + 0.001,
    );
  });
});
