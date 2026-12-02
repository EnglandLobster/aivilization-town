import { describe, expect, test } from 'vitest';
import { canonicalJson, canonicalJsonDigest } from './index';

describe('canonicalJson', () => {
  test('sorts keys by code unit at every depth and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: [3, { z: null, Z: 'x' }], é: true })).toBe(
      '{"a":[3,{"Z":"x","z":null}],"b":1,"é":true}',
    );
  });

  test('is independent of key insertion order', () => {
    expect(canonicalJsonDigest({ a: 1, b: { c: 2, d: 3 } })).toBe(
      canonicalJsonDigest({ b: { d: 3, c: 2 }, a: 1 }),
    );
    expect(canonicalJsonDigest({ a: 1 })).toBe(
      '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862',
    );
  });

  test.each<[string, unknown]>([
    ['undefined', { a: undefined }],
    ['function', { a: () => 1 }],
    ['non-finite', [Number.NaN]],
    ['map', new Map()],
    ['date', { at: new Date(0) }],
  ])('refuses what JSON would drop or alter (%s)', (_, value) => {
    expect(() => canonicalJson(value)).toThrow(/canonical-json-/);
  });
});
