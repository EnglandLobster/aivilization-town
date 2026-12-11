/**
 * The W3 clause validators are total (W3.F review): every single-field corruption of the published
 * `county-town-2024-v3` W3 part is either accepted or refused by a named `invalid-…` error, never a
 * crash (TypeError, RangeError) inside a validator, and the published part itself is accepted.
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition, assertW3Terms } from '@aivilization/world';
import { COUNTY_TOWN_2024_V3_DEFINITION } from './definition';

type Json = unknown;

const BAD_VALUES: readonly Json[] = [
  undefined,
  null,
  -1,
  0,
  1.5,
  Number.NaN,
  '',
  ' x ',
  'x',
  [],
  {},
  true,
];

/** Every path to a value inside the part (objects and arrays included), depth first. */
function paths(value: Json, prefix: readonly (string | number)[] = []): (string | number)[][] {
  const out: (string | number)[][] = [];
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      out.push([...prefix, index]);
      out.push(...paths(item, [...prefix, index]));
    });
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      out.push([...prefix, key]);
      out.push(...paths(item, [...prefix, key]));
    }
  }
  return out;
}

function withValue(root: Json, path: readonly (string | number)[], next: Json): Json {
  if (path.length === 0) return next;
  const [head, ...rest] = path;
  if (Array.isArray(root)) {
    const copy: Json[] = [...(root as Json[])];
    copy[head as number] = withValue(copy[head as number], rest, next);
    return copy;
  }
  const record = { ...(root as Record<string, Json>) };
  const child = withValue(record[head as string], rest, next);
  if (child === undefined) delete record[head as string];
  else record[head as string] = child;
  return record;
}

describe('W3 clause validators', () => {
  test('the published part is accepted', () => {
    expect(() => assertW3Terms(COUNTY_TOWN_2024_V3_DEFINITION.w3!)).not.toThrow();
    expect(() => assertTownDefinition(COUNTY_TOWN_2024_V3_DEFINITION)).not.toThrow();
  });

  test(
    'every single-field corruption is accepted or refused by name, never a crash',
    { timeout: 120_000 },
    () => {
      const w3 = COUNTY_TOWN_2024_V3_DEFINITION.w3! as Json;
      let refused = 0;
      let calls = 0;
      for (const path of paths(w3))
        for (const bad of BAD_VALUES) {
          const mutated = withValue(w3, path, bad);
          calls += 1;
          try {
            assertW3Terms(mutated as never);
          } catch (error) {
            expect(error, path.join('.')).toBeInstanceOf(Error);
            const message = (error as Error).message;
            expect(message.startsWith('invalid-'), `${path.join('.')}: ${message}`).toBe(true);
            refused += 1;
          }
        }
      expect(calls).toBeGreaterThan(1_000);
      expect(refused).toBeGreaterThan(calls / 3);
      // Whole clauses that are not objects are refused by the part's own name.
      for (const key of Object.keys(w3 as object))
        expect(() => assertW3Terms({ ...(w3 as object), [key]: 7 }), key).toThrow(
          /^invalid-w3-terms:/,
        );
      expect(() => assertW3Terms({ ...(w3 as object), surprise: {} } as never)).toThrow(
        'invalid-w3-terms:unknown:surprise',
      );
    },
  );
});
