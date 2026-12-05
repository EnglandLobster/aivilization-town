import { describe, expect, test } from 'vitest';
import { assertPublicServiceProvisionForTown } from '@aivilization/society';
import { townDefinitionDigest } from '@aivilization/world';
import { TOWN_DEFINITION_V0 } from './definitions/aivilizationV0';
import { V0_OCCUPATIONS } from './jobs';
import { V0_PUBLIC_SERVICE_PROVISION } from './publicServiceProvision';

/**
 * The v0 public service posts are a content baseline, not a town-definition part: they validate
 * against the v0 occupation catalog and leave the frozen v0 digest exactly where it was.
 */
const V0_DIGEST = '8803aedc95f300d70831824e60dd4c923897eb5f87774d85422114766a11d019';

describe('V0_PUBLIC_SERVICE_PROVISION', () => {
  test('is a valid post catalog on the v0 occupations', () => {
    expect(() =>
      assertPublicServiceProvisionForTown(V0_PUBLIC_SERVICE_PROVISION, V0_OCCUPATIONS),
    ).not.toThrow();
    expect(V0_PUBLIC_SERVICE_PROVISION.posts.map((post) => post.service)).toEqual([
      'education',
      'healthcare',
    ]);
    expect(V0_PUBLIC_SERVICE_PROVISION.treasuryBackstop).toBe(false);
  });

  test('is frozen and leaves the frozen v0 town definition digest unchanged', () => {
    expect(Object.isFrozen(V0_PUBLIC_SERVICE_PROVISION)).toBe(true);
    expect(Object.isFrozen(V0_PUBLIC_SERVICE_PROVISION.posts)).toBe(true);
    expect(Object.isFrozen(V0_PUBLIC_SERVICE_PROVISION.posts[0])).toBe(true);
    expect(townDefinitionDigest(TOWN_DEFINITION_V0)).toBe(V0_DIGEST);
  });
});
