import { expect, test } from 'vitest';
import { parseMaterialEndowment } from './extractionPolicy';

const origin = {
  version: 'declared-material-endowment-v1',
  kind: 'new-operator-endowment',
  id: 'endowment-1',
  description: 'Operator-declared new supply for a migrated town',
};
const source = {
  id: 'source-1',
  locationId: 'workshop',
  commodity: 'Wood',
  initialQuantity: 40,
  workMs: 60_000,
  energyCost: 1,
  satietyCost: 1,
  capacity: 40,
};

test('a declared endowment is copied, not shared with the operator input', () => {
  const declaration = { origin, sources: [source] };
  const parsed = parseMaterialEndowment(declaration);
  expect(parsed).toEqual(declaration);
  expect(parsed.origin).not.toBe(origin);
  expect(parsed.sources[0]).not.toBe(source);
  expect(parseMaterialEndowment({ origin, sources: [] }).sources).toEqual([]);
});

test('anything but exactly an origin and a source list is refused', () => {
  for (const value of [
    undefined,
    null,
    'endowment',
    [origin],
    { origin },
    { sources: [] },
    { origin, sources: [], note: 'extra' },
    { origin, sources: 'all' },
  ])
    expect(() => parseMaterialEndowment(value), JSON.stringify(value)).toThrow(
      'invalid-material-endowment-declaration',
    );
  expect(() =>
    parseMaterialEndowment({ origin: { ...origin, kind: 'history' }, sources: [] }),
  ).toThrow('invalid-material-source-origin');
});

test('every source term must be present, typed and alone', () => {
  const bad: unknown[] = [
    null,
    'source',
    [source],
    { ...source, extra: 1 },
    Object.fromEntries(Object.entries(source).filter(([key]) => key !== 'capacity')),
  ];
  for (const [key, value] of Object.entries(source))
    bad.push({ ...source, [key]: typeof value === 'string' ? 7 : String(value) });
  for (const entry of bad)
    expect(
      () => parseMaterialEndowment({ origin, sources: [entry] }),
      JSON.stringify(entry),
    ).toThrow('invalid-material-endowment-source');
});
