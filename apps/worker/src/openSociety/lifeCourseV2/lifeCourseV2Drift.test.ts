import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COUNTY_TOWN_2024_DEFINITION, TOWN_DEFINITION_V0 } from '@aivilization/content';
import { describe, expect, test } from 'vitest';
import { OPEN_SOCIETY_TOOLS } from '../catalog';
import { assembleFeatureCapabilityCatalog } from '../featureCatalogFragments';
import {
  assertFeatureRegistry,
  enabledFeatures,
  featureRegistration,
  W2A_FEATURE_KEYS,
} from '../featureRegistry';
import { lifeCourseV2Active, lifeCourseV2PolicyOf } from './policy';

const root = join(__dirname, '..', '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

describe('life-course-v2 is default-off and removable', () => {
  test('the registry row is off, has no default, and adds no catalog fragment', () => {
    expect(() => assertFeatureRegistry()).not.toThrow();
    expect(W2A_FEATURE_KEYS).toContain('life-course-v2');
    const row = featureRegistration('life-course-v2');
    expect(row.enabledByDefault).toBe(false);
    expect(row.policyVersion).toBe('life-course-v2');
    expect(row.manifestParameter).toBe('w2.lifeCourse');
    expect(lifeCourseV2Active([])).toBe(false);
    expect(enabledFeatures([]).map((feature) => feature.key)).not.toContain('life-course-v2');
    expect(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, [])).toBe(OPEN_SOCIETY_TOOLS);
    expect(assembleFeatureCapabilityCatalog(OPEN_SOCIETY_TOOLS, ['life-course-v2'])).toBe(
      OPEN_SOCIETY_TOOLS,
    );
  });

  test('v0 and county v1 carry no w2 life-course terms and are untouched', () => {
    expect(TOWN_DEFINITION_V0.w2).toBeUndefined();
    expect(COUNTY_TOWN_2024_DEFINITION.w2).toBeUndefined();
    expect(lifeCourseV2PolicyOf(TOWN_DEFINITION_V0)).toBeUndefined();
    expect(lifeCourseV2PolicyOf(COUNTY_TOWN_2024_DEFINITION)).toBeUndefined();
  });

  test('removing the track leaves the registry, catalog and projection core compiled', () => {
    const registry = read('apps/worker/src/openSociety/featureRegistry.ts');
    const fragments = read('apps/worker/src/openSociety/featureCatalogFragments.ts');
    const catalog = read('apps/worker/src/openSociety/catalog.ts');
    const projection = read('packages/world/src/projection.ts');
    for (const source of [registry, fragments, catalog, projection]) {
      expect(source).not.toContain('lifeCourseV2');
      expect(source).not.toContain('lifeCourseGuardianship');
      expect(source).not.toContain('handlers/lifeCourse');
    }
    // The one integration row this track owns is the applier import, never a projection edit.
    expect(read('packages/world/src/worldAppliers.ts')).toContain(
      "import './handlers/lifeCourse';",
    );
  });
});
