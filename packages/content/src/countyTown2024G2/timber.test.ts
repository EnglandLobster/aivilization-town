import { describe, expect, test } from 'vitest';
import { applyCountyV2Founding, countyTownV2Opening } from '../countyTown2024V2';
import { countyG2Opening, countyTownG2DefinitionFor } from './definition';
import { COUNTY_G2_TIMBER_ENTERPRISE_ID, COUNTY_G2_TIMBER_LOCATION } from './timber';

const DEFAULT_SEED = 'county-town-2024-v2';

describe('county-g2 north-slope timber farm opening', () => {
  for (const size of [150, 300] as const) {
    test(`${size}-resident opening adds one small private timber farm with capacity to log timber`, () => {
      const opening = countyG2Opening(size, DEFAULT_SEED);
      const farm = opening.enterprises.find(
        (enterprise) => enterprise.id === COUNTY_G2_TIMBER_ENTERPRISE_ID,
      );
      expect(farm).toBeDefined();
      expect(farm).toMatchObject({
        name: '北坡小林场',
        industryTag: 'timber',
        ownership: 'private',
        form: 'sole',
        placeId: COUNTY_G2_TIMBER_LOCATION,
        productionRecipeId: 'log-timber',
      });
      const owner = opening.residents.find((resident) => resident.id === farm!.ownerId);
      expect(owner?.job).toBe('木工');
      expect(owner?.employerId).toBe(COUNTY_G2_TIMBER_ENTERPRISE_ID);
      const contract = opening.employmentContracts.find(
        (entry) =>
          entry.employeeId === farm!.ownerId && entry.employerId === COUNTY_G2_TIMBER_ENTERPRISE_ID,
      );
      expect(contract?.industryTag).toBe('timber');
      const parcel = opening.parcels.find(
        (entry) => entry.parcelId === `parcel-e-${COUNTY_G2_TIMBER_ENTERPRISE_ID}`,
      );
      expect(parcel?.use).toBe('production');
      const lease = opening.leases.find(
        (entry) => entry.lesseeId === COUNTY_G2_TIMBER_ENTERPRISE_ID,
      );
      expect(lease?.parcelId).toBe(parcel?.parcelId);

      const definition = countyTownG2DefinitionFor(size, DEFAULT_SEED);
      const recipe = definition.w1?.production?.recipes.find((entry) => entry.id === 'log-timber');
      expect(recipe?.outputs['原木']).toBeGreaterThan(0);
      expect(recipe?.skillRequirements[0]?.workMs).toBeLessThanOrEqual(4 * 3_600_000);
      for (const [good, need] of Object.entries(recipe!.inputs))
        expect(farm!.inventory[good] ?? 0, good).toBeGreaterThanOrEqual(need > 0 ? need : 0);
      const founded = applyCountyV2Founding(opening);
      expect(founded.enterprises.get(COUNTY_G2_TIMBER_ENTERPRISE_ID)).toBeDefined();
    });
  }

  test('the 40-resident fishbowl and generation-1 v2 opening keep their enterprises', () => {
    expect(
      countyG2Opening(40, 's0').enterprises.some(
        (enterprise) => enterprise.id === COUNTY_G2_TIMBER_ENTERPRISE_ID,
      ),
    ).toBe(false);
    expect(
      countyTownV2Opening(150, DEFAULT_SEED).enterprises.some(
        (enterprise) => enterprise.id === COUNTY_G2_TIMBER_ENTERPRISE_ID,
      ),
    ).toBe(false);
  });
});
