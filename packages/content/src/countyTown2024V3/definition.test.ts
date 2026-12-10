/**
 * `county-town-2024-v3`: the single immutable W3 snapshot (published at W3.F).
 *
 * The digest pin is the publication: any change to the v3 content is a new definition id, never a
 * silent rewrite. The v2b town underneath keeps its own digest, and every W3 clause the twenty keys
 * read is present.
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition, townDefinitionDigest } from '@aivilization/world';
import { COUNTY_TOWN_2024_V2B_DEFINITION } from '../countyTown2024V2b';
import {
  COUNTY_TOWN_2024_V3_DEFINITION,
  COUNTY_V3_DEFINITION_ID,
  countyTownV3DefinitionFor,
} from './definition';
import { countyV3OpeningOfDefinition } from './opening';

/** The published snapshot. */
const COUNTY_V3_DIGEST = '37c3b85aa0c864104341628c352fcd6ce5e2294be9936232e4f57816227df860';
/** county-town-2024-v2b as main published it (unchanged by W3). */
const COUNTY_V2B_DIGEST = 'a17f367b20514666298598a2294668645c13ac319850e34e02740c7dd1d45347';

describe('county-town-2024-v3 (published)', () => {
  test('is valid, carries every W3 clause, and its digest is the published one', () => {
    const v3 = COUNTY_TOWN_2024_V3_DEFINITION;
    expect(() => assertTownDefinition(v3)).not.toThrow();
    expect(v3.id).toBe(COUNTY_V3_DEFINITION_ID);
    const w3 = v3.w3!;
    for (const key of [
      'higherLaw',
      'custody',
      'insolvency',
      'claims',
      'covenants',
      'constitution',
      'publicDebt',
      'enterpriseLedger',
      'composite',
      'patents',
      'franchise',
      'permits',
      'landGrant',
      'constructionLedger',
      'property',
      'mortgage',
      'districts',
      'transit',
      'diffusion',
      'carriage',
      'migrantLabor',
      'naturalization',
      'subscriptions',
    ] as const)
      expect(w3[key], key).toBeDefined();
    expect(townDefinitionDigest(v3)).toBe(COUNTY_V3_DIGEST);
    expect(townDefinitionDigest(COUNTY_TOWN_2024_V2B_DEFINITION)).toBe(COUNTY_V2B_DIGEST);
  });

  test('the opening is the v2 opening for the same size and seed, and is deterministic', () => {
    expect(countyV3OpeningOfDefinition(COUNTY_TOWN_2024_V3_DEFINITION)?.residents.length).toBe(150);
    const n300 = countyTownV3DefinitionFor(300, 'seed-b');
    expect(n300.id).toBe(`${COUNTY_V3_DEFINITION_ID}:n300:seed-b`);
    expect(townDefinitionDigest(countyTownV3DefinitionFor(300, 'seed-b'))).toBe(
      townDefinitionDigest(n300),
    );
    expect(countyV3OpeningOfDefinition(n300)?.residents.length).toBe(300);
  });
});
