/**
 * The seventh vitality sign on the W1 fixture: import substitution.
 *
 * The expected value is hand-computed from the fixture, not copied from the implementation:
 * the only port import is 10 flour; local process output is grain 40, flour 30, noodles 20,
 * bricks 100, planks 20 (byproducts are not the process's output and are excluded). The sign is
 * the quantity-weighted mean of each good's import share:
 *
 *   flour: 10 / (10 + 30) = 0.25, weight 40
 *   grain / noodles / bricks / planks: 0, weights 40 / 20 / 100 / 20
 *   weighted mean = 0.25 * 40 / 220 = 10 / 220
 *
 * A stream with no production data must stay `insufficient-data`; this test also covers that.
 */
import { describe, expect, test } from 'vitest';
import { computeVitalityReport, type VitalityInput } from '@aivilization/observability/vitality';
import { buildW1Layer } from './w1View';
import { countyFactsFixture } from '../../goldenTown/w1CountyFixture';

const DAY_MS = 24 * 60 * 60 * 1_000;

function input(localProduction: VitalityInput['localProduction']): VitalityInput {
  const stream = countyFactsFixture();
  return {
    source: {
      townId: 'w1-county-fixture',
      seed: 'county-2024-seed-1',
      manifestDigest: stream.source.manifestDigest,
      definitionId: 'county-town-2024-v1',
      simulationTime: stream.window.to,
      residentDays: 12 * 30,
    },
    window: stream.window,
    facts: stream,
    currency: 'CNY',
    population: 12,
    dayLengthMs: DAY_MS,
    simulatedDays: 30,
    evidence: 'script',
    ...(localProduction === undefined ? {} : { localProduction }),
    wealth: {
      start: [
        { residentId: 'r-farmer', netWorth: 1_000 },
        { residentId: 'r-miller', netWorth: 2_000 },
      ],
      end: [
        { residentId: 'r-farmer', netWorth: 1_100 },
        { residentId: 'r-miller', netWorth: 2_100 },
      ],
    },
    employment: {
      initial: [
        { residentId: 'r-clerk', sector: 'public' },
        { residentId: 'r-miller', sector: 'private' },
      ],
    },
  };
}

describe('vitality sign 7 on the W1 county fixture', () => {
  test('the fixture is fully translated and gives the exact hand-computed import share', () => {
    const stream = countyFactsFixture();
    expect(stream.untranslated).toEqual({ total: 0, byEventType: {} });
    expect(stream.facts.every((fact) => fact.origin.commit >= 0)).toBe(true);
    const layer = buildW1Layer({ facts: stream.facts, window: stream.window });
    const report = computeVitalityReport(input(layer?.localProduction));
    const sign = report.indicators.find((entry) => entry.id === 'import-substitution')!;
    expect(sign.measurement.status).toBe('measured');
    if (sign.measurement.status !== 'measured') return;
    // The report rounds to six decimals; the hand value is 10/220.
    expect(sign.measurement.value).toBeCloseTo(10 / 220, 6);
    expect(sign.measurement.value).toBe(0.045455);
    const byCategory = sign.measurement.byCategory ?? [];
    expect(byCategory.find((row) => row.category === 'flour')?.value).toBeCloseTo(0.25, 6);
    expect(byCategory.find((row) => row.category === 'grain')?.value).toBe(0);
    expect(
      sign.measurement.components?.find((entry) => entry.id === 'import-quantity')?.value,
    ).toBe(10);
    expect(
      sign.measurement.components?.find((entry) => entry.id === 'local-production-quantity')?.value,
    ).toBe(210);
  });

  test('without production data the sign stays insufficient-data, never a fabricated zero', () => {
    const report = computeVitalityReport(input(undefined));
    const sign = report.indicators.find((entry) => entry.id === 'import-substitution')!;
    expect(sign.measurement).toEqual({
      status: 'insufficient-data',
      reason: 'local-production-quantities-not-supplied',
    });
  });

  test('an empty production list is not the same as missing production data', () => {
    const report = computeVitalityReport(input([]));
    const sign = report.indicators.find((entry) => entry.id === 'import-substitution')!;
    expect(sign.measurement.status).toBe('measured');
    if (sign.measurement.status === 'measured') expect(sign.measurement.value).toBeCloseTo(1, 6);
  });
});
