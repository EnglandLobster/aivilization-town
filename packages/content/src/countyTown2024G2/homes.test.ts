import { expect, test } from 'vitest';
import { COUNTY_V2_PLACES } from '../countyTown2024V2/spatial';
import { countyG2Opening } from './definition';

test('the g2 bands open every residence within its capacity', () => {
  const capacity = new Map(COUNTY_V2_PLACES.map((place) => [place.locationId, place.capacity]));
  for (const n of [150, 300] as const) {
    const opening = countyG2Opening(n, 'county-town-2024-v2');
    const living = new Map<string, number>();
    for (const resident of opening.residents)
      living.set(resident.residenceLocationId, (living.get(resident.residenceLocationId) ?? 0) + 1);
    for (const [home, count] of living)
      expect(count, `${n} ${home}`).toBeLessThanOrEqual(capacity.get(home) ?? 0);
  }
});
