import { expect, test } from 'vitest';
import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { DEFAULT_TOWN_MAX_RESIDENTS, townMaxResidents } from '@aivilization/world';
import { createOpenSocietyManifest } from './manifest';

/** A definition that declares its own population bound (RFC W1 D15); v0 stays at 2,000. */
function sized(townMaxResidents: number, districtMaxResidents = townMaxResidents) {
  return {
    ...TOWN_DEFINITION_V0,
    scale: {
      ...(TOWN_DEFINITION_V0.scale ?? {}),
      capacity: { townMaxResidents, districtMaxResidents },
    },
  };
}

test('a definition without scale.capacity keeps the v0 bound of 2,000', () => {
  expect(townMaxResidents(TOWN_DEFINITION_V0)).toBe(DEFAULT_TOWN_MAX_RESIDENTS);
  const manifest = createOpenSocietyManifest({ count: 20 });
  expect(manifest.residents).toHaveLength(20);
  expect(() => createOpenSocietyManifest({ count: DEFAULT_TOWN_MAX_RESIDENTS + 1 })).toThrow(
    `open-experiment-count-must-be-1-to-${DEFAULT_TOWN_MAX_RESIDENTS}`,
  );
});

test('a definition can raise or lower the town bound without touching the v0 bytes', () => {
  const manifest = createOpenSocietyManifest({ definition: sized(3_000, 200), count: 2_500 });
  expect(manifest.residents).toHaveLength(2_500);
  expect(() => createOpenSocietyManifest({ definition: sized(10), count: 11 })).toThrow(
    'open-experiment-count-must-be-1-to-10',
  );
});

test('district capacity also bounds how few districts a town may found', () => {
  const definition = sized(3_000, 100);
  const manifest = createOpenSocietyManifest({ definition, count: 1_000 });
  expect(Object.keys(manifest.initialWorld.locations).length).toBeGreaterThan(0);
  expect(() => createOpenSocietyManifest({ definition, count: 1_000, districts: 5 })).toThrow(
    'invalid-town-district-count',
  );
});
