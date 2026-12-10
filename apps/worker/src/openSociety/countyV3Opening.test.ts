/**
 * `county-town-2024-v3` founding (W3.F): the v3 town is founded on the v2 opening's private sector
 * exactly as county-v2b is, and every opening firm's own place is a workplace (W2b county soak
 * P2-3: the canteen cook was pointed to the carpentry because the canteen's place type had no
 * `work` affinity). county-v2b keeps its terms byte for byte.
 */
import { describe, expect, test } from 'vitest';
import { countyTownV2Opening } from '@aivilization/content/countyTown2024V2';
import { enterpriseWorkplace } from '@aivilization/world';
import { createTownManifest } from './runProfile';

describe('county-v3 founding', () => {
  test('founds the same firms and money as county-v2b; every firm works where it stands', () => {
    const v2b = createTownManifest({ profile: 'county-v2b', count: 150, seed: 'w3f-opening' });
    const v3 = createTownManifest({ profile: 'county-v3', count: 150, seed: 'w3f-opening' });
    expect(Object.keys(v3.initialWorld.enterprises).sort()).toEqual(
      Object.keys(v2b.initialWorld.enterprises).sort(),
    );
    expect(Object.keys(v3.initialWorld.enterprises)).toHaveLength(24);
    expect(v3.initialWorld.moneySupply).toBe(v2b.initialWorld.moneySupply);
    const firms = countyTownV2Opening(150, 'w3f-opening').enterprises;
    for (const firm of firms)
      expect(enterpriseWorkplace(v3.initialWorld, firm.id, firm.placeId), firm.id).toBe('seeded');
    // The canteen and the noodle shop were not workplaces in v2b; their cooks now work there.
    expect(
      enterpriseWorkplace(v2b.initialWorld, 'restaurant', 'county-restaurant'),
    ).toBeUndefined();
    expect(enterpriseWorkplace(v3.initialWorld, 'restaurant', 'county-restaurant')).toBe('seeded');
    expect(enterpriseWorkplace(v3.initialWorld, 'noodle-shop', 'county-noodle-shop')).toBe(
      'seeded',
    );
    // county-v2b's own workplaces are unchanged (zero drift).
    expect(v2b.initialWorld.residentLabor?.configuration.locationIds).not.toContain(
      'county-restaurant',
    );
  }, 120_000);
});
