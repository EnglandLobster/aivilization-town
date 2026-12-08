import { describe, expect, test } from 'vitest';
import { createTownManifest } from '@aivilization/worker';
import { MAX_TOWN_SEED_LENGTH, townSeedOption } from './seedOption';

/**
 * `init --seed` (W0.2): the same seed founds the same town, a different seed a different one, and
 * omitting the option leaves the manifest's own default untouched.
 */
describe('init --seed', () => {
  test('the same seed reproduces the same founding, a different seed does not', () => {
    const first = createTownManifest({ count: 3, seed: 'golden-sample-seed' });
    const again = createTownManifest({ count: 3, seed: 'golden-sample-seed' });
    const other = createTownManifest({ count: 3, seed: 'golden-sample-other' });
    expect(first.initialWorld).toEqual(again.initialWorld);
    expect(first.residents).toEqual(again.residents);
    expect(first.worldPolicies).toEqual(again.worldPolicies);
    expect(first.initialWorld).not.toEqual(other.initialWorld);
    expect(first.residents).not.toEqual(other.residents);
  });

  test('omitting the option keeps the manifest default, byte for byte', () => {
    const omitted = createTownManifest({ count: 3 });
    const explicitDefault = createTownManifest({ count: 3, seed: 'open-residents-v1' });
    expect(JSON.stringify(omitted)).toBe(JSON.stringify(explicitDefault));
    expect(townSeedOption(undefined)).toEqual({});
  });

  test('the option accepts a number-like seed and refuses an empty or oversized one', () => {
    expect(townSeedOption('20261208')).toEqual({ seed: '20261208' });
    expect(townSeedOption('golden sample town')).toEqual({ seed: 'golden sample town' });
    expect(() => townSeedOption('')).toThrow('invalid-seed');
    expect(() => townSeedOption('   ')).toThrow('invalid-seed');
    expect(() => townSeedOption('s'.repeat(MAX_TOWN_SEED_LENGTH + 1))).toThrow('invalid-seed');
    expect(townSeedOption('s'.repeat(MAX_TOWN_SEED_LENGTH))).toEqual({
      seed: 's'.repeat(MAX_TOWN_SEED_LENGTH),
    });
  });
});
