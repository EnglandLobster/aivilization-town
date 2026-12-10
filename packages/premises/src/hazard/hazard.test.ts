import { describe, expect, test } from 'vitest';
import { assertHazardPhysicsTerms, type HazardRateSpec } from '../hazard';
import { hazardRatePpm, severityBandFromDraw, type HazardLawInput } from './law';
import { declaredShocksAt, settleHazard } from './settlement';

const spec: HazardRateSpec = {
  version: 'hazard-physics-v1',
  kind: 'fire',
  baseRatePpm: 100,
  minRatePpm: 10,
  maxRatePpm: 400,
  conditionWeightPpm: 200,
  exposureWeightPpm: 100,
  protectionWeightPpm: 50,
  severity: [
    { band: 'minor', weightPpm: 500_000 },
    { band: 'moderate', weightPpm: 300_000 },
    { band: 'severe', weightPpm: 150_000 },
    { band: 'catastrophic', weightPpm: 50_000 },
  ],
};

const input = (overrides: Partial<HazardLawInput> = {}): HazardLawInput => ({
  condition: 1,
  exposure: 0,
  protection: 0,
  ...overrides,
});

describe('hazard rate law', () => {
  test('is always inside the declared bounds, even for extreme state', () => {
    const extremes: HazardLawInput[] = [
      input({ condition: 0, exposure: 1, protection: 0 }),
      input({ condition: 1, exposure: 0, protection: 1 }),
      input({ condition: 0.37, exposure: 0.5, protection: 0.2 }),
    ];
    for (const state of extremes) {
      const rate = hazardRatePpm(spec, state);
      expect(rate).toBeGreaterThanOrEqual(spec.minRatePpm);
      expect(rate).toBeLessThanOrEqual(spec.maxRatePpm);
    }
  });

  test('is monotone in every input', () => {
    const worseCondition = hazardRatePpm(spec, input({ condition: 0.2 }));
    const betterCondition = hazardRatePpm(spec, input({ condition: 0.8 }));
    expect(worseCondition).toBeGreaterThan(betterCondition);

    const denser = hazardRatePpm(spec, input({ exposure: 0.9 }));
    const sparser = hazardRatePpm(spec, input({ exposure: 0.1 }));
    expect(denser).toBeGreaterThan(sparser);

    const protected_ = hazardRatePpm(spec, input({ protection: 0.9 }));
    const unprotected = hazardRatePpm(spec, input({ protection: 0.1 }));
    expect(protected_).toBeLessThan(unprotected);
  });

  test('no state change means no rate change', () => {
    expect(hazardRatePpm(spec, input({ condition: 0.5 }))).toBe(
      hazardRatePpm(spec, input({ condition: 0.5 })),
    );
  });

  test('rejects a malformed state rather than clamping it', () => {
    expect(() => hazardRatePpm(spec, input({ condition: 1.1 }))).toThrow('invalid-hazard-law');
    expect(() => hazardRatePpm(spec, input({ exposure: -0.1 }))).toThrow('invalid-hazard-law');
  });

  test('the severity draw covers the whole band without inventing one', () => {
    expect(severityBandFromDraw(spec, 0)).toBe('minor');
    expect(severityBandFromDraw(spec, 499_999)).toBe('minor');
    expect(severityBandFromDraw(spec, 500_000)).toBe('moderate');
    expect(severityBandFromDraw(spec, 799_999)).toBe('moderate');
    expect(severityBandFromDraw(spec, 800_000)).toBe('severe');
    expect(severityBandFromDraw(spec, 950_000)).toBe('catastrophic');
    expect(severityBandFromDraw(spec, 999_999)).toBe('catastrophic');
  });
});

describe('hazard settlement', () => {
  const terms = {
    version: 'hazard-physics-v1' as const,
    fire: spec,
    workInjury: { ...spec, kind: 'work-injury' as const },
    externalShocks: [],
  };
  const entities = [
    { entityId: 'b-2', kind: 'fire' as const, input: input({ condition: 0.3 }) },
    { entityId: 'b-1', kind: 'fire' as const, input: input({ condition: 0.9 }) },
  ];
  const draws = {
    'b-1/fire': { hitPpm: 0, severityPpm: 0 },
    'b-2/fire': { hitPpm: 999_999, severityPpm: 600_000 },
  };

  test('is independent of the entity order and of the seed only through the draws', () => {
    const forward = settleHazard({ terms, settlementId: 's', at: 1, entities, draws });
    const backward = settleHazard({
      terms,
      settlementId: 's',
      at: 1,
      entities: [...entities].reverse(),
      draws,
    });
    expect(forward).toEqual(backward);
    expect(forward.observations.map((entry) => entry.entityId)).toEqual(['b-1', 'b-2']);
    expect(forward.hits).toEqual([{ entityId: 'b-1', severityBand: 'minor' }]);
  });

  test('a missing draw is an error, never a hidden random value', () => {
    expect(() =>
      settleHazard({ terms, settlementId: 's', at: 1, entities, draws: draws }),
    ).not.toThrow();
    expect(() =>
      settleHazard({
        terms,
        settlementId: 's',
        at: 1,
        entities,
        draws: { 'b-1/fire': draws['b-1/fire'] },
      }),
    ).toThrow('missing-draw');
  });

  test('a declared shock is read at its instant and never scales the physical law', () => {
    const shocked = {
      ...terms,
      externalShocks: [
        {
          version: 'hazard-physics-v1' as const,
          shockId: 'shock-1',
          kind: 'fire' as const,
          at: 5,
          affectedEntityIds: ['b-1'],
          severityBand: 'severe' as const,
          source: 'county-monitoring',
        },
      ],
    };
    expect(declaredShocksAt(shocked, 5)).toHaveLength(1);
    expect(declaredShocksAt(shocked, 6)).toHaveLength(0);
    expect(hazardRatePpm(shocked.fire, input({ condition: 0.5 }))).toBe(
      hazardRatePpm(terms.fire, input({ condition: 0.5 })),
    );
  });

  test('the definition validator accepts the county clause and rejects a broken severity total', () => {
    expect(() => assertHazardPhysicsTerms(terms)).not.toThrow();
    expect(() =>
      assertHazardPhysicsTerms({
        ...terms,
        fire: { ...spec, severity: [{ band: 'minor', weightPpm: 1 }] },
      }),
    ).toThrow('rate-severity-total');
  });
});
