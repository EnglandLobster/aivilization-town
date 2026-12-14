import { describe, expect, it } from 'vitest';
import { countyTownG2DefinitionFor } from './definition';
import { G2_GESTATION_DAYS, G2_NATURALIZATION } from './growthClock';

describe('g2 growth clock', () => {
  it.each([40, 150])('compresses gestation and naturalization in the %i band', (n) => {
    const definition = countyTownG2DefinitionFor(n as 40 | 150);
    expect(definition.w2?.lifeCourse?.birth.gestationDays).toBe(G2_GESTATION_DAYS);
    expect(definition.w3?.naturalization).toMatchObject(G2_NATURALIZATION);
    // A run of a few days must be able to see a birth and a settlement.
    expect(G2_GESTATION_DAYS).toBeLessThanOrEqual(3);
    expect(G2_NATURALIZATION.minimumResidentDays).toBeLessThanOrEqual(3);
  });
});
