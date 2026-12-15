import { describe, expect, test } from 'vitest';
import { applyCountyV2Founding, countyTownV2DefinitionFor } from '../countyTown2024V2';
import { countyG2Opening, countyTownG2DefinitionFor } from './definition';
import {
  COUNTY_G2_EBIKE_GOOD,
  COUNTY_G2_EBIKE_GOOD_NAME,
  COUNTY_G2_EBIKE_LIFETIME_DAYS,
  COUNTY_G2_EBIKE_TERMS,
} from './ebike';
import { withDurablesInUse } from './living';
import { countyG2UseCoordinates } from './useSpace';

const SEED = 'county-town-2024-v2';
const DAY_MS = 86_400_000;

function stripDurables(definition: ReturnType<typeof countyTownG2DefinitionFor>) {
  const population = definition.founding.population;
  if (population.kind !== 'explicit') throw new Error('explicit-population-required');
  return {
    ...definition,
    founding: {
      ...definition.founding,
      population: {
        ...population,
        residents: population.residents.map((resident) => {
          const { durablesInUse: _ignored, ...rest } = resident;
          void _ignored;
          return rest;
        }),
      },
    },
  };
}

function householdBikeCount(
  definition: ReturnType<typeof countyTownG2DefinitionFor>,
  households: readonly { readonly memberIds: readonly string[] }[],
) {
  const population = definition.founding.population;
  if (population.kind !== 'explicit') throw new Error('explicit-population-required');
  const byId = new Map(population.residents.map((resident) => [resident.id, resident]));
  let withBike = 0;
  for (const household of households) {
    if (
      household.memberIds.some((id) =>
        (byId.get(id)?.durablesInUse ?? []).some(
          (lot) => lot.commodity === COUNTY_G2_EBIKE_GOOD_NAME,
        ),
      )
    )
      withBike += 1;
  }
  return withBike;
}

describe('generation-2 electric bikes', () => {
  test('the durable good, profile, price, transport and shop are g2-only content', () => {
    const definition = countyTownG2DefinitionFor(150, SEED);
    const good = definition.economy.goods.goods.find(
      (entry) => entry.name === COUNTY_G2_EBIKE_GOOD_NAME,
    );
    expect(good).toBeDefined();
    expect(good?.role).toBe(COUNTY_G2_EBIKE_GOOD.role);
    expect(good?.consumption).toMatchObject({
      kind: 'durable',
      utilityPoints: 30,
      lifetimeSeconds: COUNTY_G2_EBIKE_LIFETIME_DAYS * (DAY_MS / 1000),
    });
    const coordinates = countyG2UseCoordinates(COUNTY_G2_EBIKE_GOOD_NAME);
    expect(coordinates.utility).toBeGreaterThan(0);
    expect(coordinates.durability).toBeCloseTo(COUNTY_G2_EBIKE_LIFETIME_DAYS / 3_650, 12);
    const port = definition.w1?.port.goods.find(
      (entry) => entry.commodity === COUNTY_G2_EBIKE_GOOD_NAME,
    );
    expect(port?.path.referencePrice).toBe(200_000);
    expect(definition.gen2?.ebikes).toEqual(COUNTY_G2_EBIKE_TERMS);

    const opening = countyG2Opening(150, SEED);
    const shop = opening.enterprises.find(
      (enterprise) => enterprise.id === COUNTY_G2_EBIKE_TERMS.shopEnterpriseId,
    );
    expect(shop?.name).toBe('家电行');
    expect(shop?.placeId).toBe('county-appliance');
    expect(shop?.inventory[COUNTY_G2_EBIKE_GOOD_NAME]).toBe(COUNTY_G2_EBIKE_TERMS.openingShopStock);
    expect(COUNTY_G2_EBIKE_TERMS.retailPriceCents).toBeGreaterThanOrEqual(200_000);
    expect(COUNTY_G2_EBIKE_TERMS.retailPriceCents).toBeLessThanOrEqual(300_000);
    expect(opening.referencePriceOverrides?.[COUNTY_G2_EBIKE_GOOD_NAME]).toBe(200_000);
    const owner = opening.residents.find((resident) => resident.id === shop?.ownerId);
    expect(owner?.job).toBe('店主');
    expect(owner?.employerId).toBe(shop?.id);
    expect(() => applyCountyV2Founding(opening)).not.toThrow();

    // Generation-1 county definitions keep their own catalog and opening.
    const v2 = countyTownV2DefinitionFor(150, SEED);
    expect(v2.economy.goods.goods.some((entry) => entry.name === COUNTY_G2_EBIKE_GOOD_NAME)).toBe(
      false,
    );
    expect(v2.w1?.port.goods.some((entry) => entry.commodity === COUNTY_G2_EBIKE_GOOD_NAME)).toBe(
      false,
    );
    expect(v2.gen2).toBeUndefined();
  });

  test('most households open with one bike in use, and the share is the definition default', () => {
    for (const n of [40, 150, 300] as const) {
      const seed = n === 40 ? 's0' : SEED;
      const definition = countyTownG2DefinitionFor(n, seed);
      const opening = countyG2Opening(n, seed);
      const population = definition.founding.population;
      if (population.kind !== 'explicit') throw new Error('explicit-population-required');
      const households = opening.households.length;
      const withBikes = householdBikeCount(definition, opening.households);
      expect(withBikes, `${n} households`).toBeGreaterThan(households / 2);
      expect(withBikes, `${n} households`).toBeLessThan(households);
      expect(withBikes).toBe(Math.round(COUNTY_G2_EBIKE_TERMS.openingHouseholdShare * households));
      const lots = population.residents.flatMap((resident) =>
        (resident.durablesInUse ?? []).filter((lot) => lot.commodity === COUNTY_G2_EBIKE_GOOD_NAME),
      );
      expect(lots).toHaveLength(withBikes);
      for (const lot of lots) {
        expect(lot.expiresAt).toBeGreaterThan(0.2 * COUNTY_G2_EBIKE_LIFETIME_DAYS * DAY_MS);
        expect(lot.expiresAt).toBeLessThanOrEqual(COUNTY_G2_EBIKE_LIFETIME_DAYS * DAY_MS);
      }
    }

    const definition = countyTownG2DefinitionFor(150, SEED);
    const opening = countyG2Opening(150, SEED);
    const stripped = stripDurables(definition);
    const quarter = withDurablesInUse(
      {
        ...stripped,
        gen2: {
          ...stripped.gen2!,
          ebikes: { ...COUNTY_G2_EBIKE_TERMS, openingHouseholdShare: 0.25 },
        },
      },
      opening,
    );
    const households = opening.households.length;
    expect(householdBikeCount(quarter, opening.households)).toBe(Math.round(0.25 * households));
  });
});
