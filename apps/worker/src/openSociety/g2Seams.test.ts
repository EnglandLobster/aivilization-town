/**
 * Generation-2 behavioral boundary checks: the `gen2` definition part, its default-off registry
 * rows, and founding of `county-town-2024-g2` vs `county-v3` (no frozen byte/count pins).
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition, type TownDefinition } from '@aivilization/world';
import { COUNTY_TOWN_2024_V3_DEFINITION } from '@aivilization/content/countyTown2024V3';
import {
  COUNTY_TOWN_2024_G2_DEFINITION,
  GEN2_CLAUSES,
  GEN2_SCALE_SCHEDULING,
} from '@aivilization/content/countyTown2024G2';
import { assertFeatureRegistry, G2_FEATURE_KEYS, G2_FEATURE_REGISTRY } from './featureRegistry';
import { enabledG2FeaturesOf } from './g2FeatureSelection';
import { lifeCourseV2PolicyOf } from './lifeCourseV2/policy';
import { createTownManifest } from './runProfile';

describe('generation-2 behavioral boundary', () => {
  test('g2 registry rows are default-off, keyed by their gen2 clause, and pass registry validation', () => {
    expect(G2_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...G2_FEATURE_KEYS]);
    expect(G2_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    expect(G2_FEATURE_REGISTRY.every((row) => row.manifestParameter.startsWith('gen2.'))).toBe(
      true,
    );
    expect(() => assertFeatureRegistry()).not.toThrow();
  });

  test('county-town-2024-g2 validates with gen2 clauses, zero exogenous v0 housing upkeep, and rent-free recipes; county-v3 enables no g2 keys', () => {
    const g2 = COUNTY_TOWN_2024_G2_DEFINITION;
    expect(() => assertTownDefinition(g2)).not.toThrow();
    expect(g2.id).toBe('county-town-2024-g2');

    const posts = g2.institutions.publicEmployment?.posts ?? [];
    expect(posts.length).toBeGreaterThan(0);
    expect(g2.society.healthcare.clinic?.version).toBe('town-clinic-v1');
    expect(g2.society.survival.residentialUpkeep.landValueCoefficientPerHour).toBe(0);
    expect(g2.society.survival.landValue.liquiditySource).toBe('domestic-cash');
    expect(g2.institutions.offices?.map((office) => office.id)).toEqual(['mayor', 'judge']);

    // Shop rent is a period cost, not an input: g2 recipes list only what goes into the product.
    const rent = (recipes: readonly { readonly inputs: Readonly<Record<string, number>> }[]) =>
      recipes.filter((recipe) => Object.hasOwn(recipe.inputs, '店铺租金')).length;
    expect(rent(g2.economy.goods.recipes) + rent(g2.w1!.production.recipes)).toBe(0);

    // Dead gen-1 switches and ROI-deferred features stay omitted.
    expect(g2.w2b?.information?.['condition-sources-v2']).toBeUndefined();
    expect(g2.w2b?.commerce?.customVenue).toBeUndefined();
    expect(g2.w2b?.commerce?.bundles).toBeUndefined();
    expect(g2.w3?.subscriptions).toBeUndefined();
    expect(g2.w3?.constitution).toBeUndefined();
    expect(g2.w3?.publicDebt).toBeUndefined();
    expect(g2.w3?.patents).toBeUndefined();
    expect(g2.gen2?.renqing).toBeUndefined();
    expect(g2.gen2?.activities).toBeUndefined();

    // Core gen2 mechanisms mounted in definition data.
    expect(g2.gen2).toMatchObject({ ...GEN2_CLAUSES, scheduling: GEN2_SCALE_SCHEDULING });
    expect(g2.gen2?.standingCrops?.crops.length).toBeGreaterThan(0);
    expect(g2.gen2?.outwork?.version).toBe('outwork-v2');
    expect(g2.gen2?.tenure?.titles.length).toBe(g2.society.housing.assignment.permit?.homes.length);
    expect(g2.w1!.land.leases.every((lease) => lease.use !== 'residence')).toBe(true);

    expect(enabledG2FeaturesOf(g2)).toEqual(
      G2_FEATURE_KEYS.filter(
        (key) =>
          key !== 'opening-circumstances-v1' &&
          key !== 'gathering-v1' &&
          key !== 'renqing-customs-v1' &&
          key !== 'resident-associative-recall' &&
          key !== 'resident-spontaneous-recall',
      ),
    );
    expect(enabledG2FeaturesOf(COUNTY_TOWN_2024_V3_DEFINITION)).toEqual([]);
    expect(lifeCourseV2PolicyOf(g2)?.aging.version).toBe('life-course-aging-v2');
    const { aging: _aging, ...gen2WithoutAging } = g2.gen2!;
    void _aging;
    expect(lifeCourseV2PolicyOf({ ...g2, gen2: gen2WithoutAging })?.aging.version).toBe(
      'life-course-aging-v1',
    );
  });

  test('a bad gen2 clause fails the definition with its clause named', () => {
    const bad = (gen2: unknown) => ({ ...COUNTY_TOWN_2024_G2_DEFINITION, gen2 }) as TownDefinition;
    expect(() => assertTownDefinition(bad({ ...GEN2_CLAUSES, version: 'gen3' }))).toThrow(
      /gen2:version/u,
    );
    expect(() => assertTownDefinition(bad({ ...GEN2_CLAUSES, extra: {} }))).toThrow(
      /gen2:unknown-clause:extra/u,
    );
    expect(() => assertTownDefinition(bad({ ...GEN2_CLAUSES, units: undefined }))).toThrow(
      /gen2:habits:needs-units/u,
    );
    const template = GEN2_CLAUSES.agreements!.templates[0]!;
    const broken = {
      ...GEN2_CLAUSES,
      agreements: {
        ...GEN2_CLAUSES.agreements!,
        templates: [{ ...template, legs: [{ kind: 'pay', from: 'proposer', amount: '$nope' }] }],
      },
    };
    expect(() => assertTownDefinition(bad(broken))).toThrow(/unknown-parameter:amount:\$nope/u);
  });

  test('split memory switches validate: both need memory, spontaneous needs the graph', () => {
    const bad = (gen2: unknown) => ({ ...COUNTY_TOWN_2024_G2_DEFINITION, gen2 }) as TownDefinition;
    const {
      memory: _memory,
      experienceGraph: _experienceGraph,
      intentions: _intentions,
      ...withoutMemory
    } = GEN2_CLAUSES;
    void _memory;
    void _experienceGraph;
    void _intentions;
    expect(() =>
      assertTownDefinition(
        bad({
          ...withoutMemory,
          experienceGraph: { version: 'resident-experience-graph-v1' },
        }),
      ),
    ).toThrow(/gen2:experienceGraph:needs-memory/u);
    expect(() =>
      assertTownDefinition(
        bad({
          ...withoutMemory,
          spontaneousRecall: { version: 'resident-spontaneous-recall-v1' },
        }),
      ),
    ).toThrow(/gen2:spontaneousRecall:needs-memory/u);
    const { experienceGraph: _graphOnly, ...withoutGraph } = GEN2_CLAUSES;
    void _graphOnly;
    expect(() =>
      assertTownDefinition(
        bad({
          ...withoutGraph,
          spontaneousRecall: { version: 'resident-spontaneous-recall-v1' },
        }),
      ),
    ).toThrow(/gen2:spontaneousRecall:needs-experience-graph/u);
    expect(() =>
      assertTownDefinition(
        bad({
          ...GEN2_CLAUSES,
          experienceGraph: { version: 'resident-experience-graph-v2' },
        }),
      ),
    ).toThrow(/gen2:experienceGraph:version/u);
    expect(() =>
      assertTownDefinition(
        bad({
          ...GEN2_CLAUSES,
          experienceGraph: { version: 'resident-experience-graph-v1' },
          spontaneousRecall: { version: 'resident-spontaneous-recall-v1', variant: 'other' },
        }),
      ),
    ).toThrow(/gen2:spontaneousRecall:variant/u);
    expect(() =>
      assertTownDefinition(
        bad({
          ...GEN2_CLAUSES,
          experienceGraph: { version: 'resident-experience-graph-v1' },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      assertTownDefinition(
        bad({
          ...GEN2_CLAUSES,
          experienceGraph: { version: 'resident-experience-graph-v1' },
          spontaneousRecall: { version: 'resident-spontaneous-recall-v1', variant: 'thought' },
        }),
      ),
    ).not.toThrow();
  });

  test('the county-g2 profile founds with its g2 keys and wake window; county-v3 enables none', () => {
    const g2 = createTownManifest({ profile: 'county-g2', count: 150 });
    expect(g2.enabledG2Features).toEqual(
      G2_FEATURE_KEYS.filter(
        (key) =>
          key !== 'opening-circumstances-v1' &&
          key !== 'gathering-v1' &&
          key !== 'renqing-customs-v1' &&
          key !== 'resident-associative-recall' &&
          key !== 'resident-spontaneous-recall',
      ),
    );
    const fishbowl = createTownManifest({ profile: 'county-g2', count: 40 });
    expect(fishbowl.enabledG2Features).toEqual(
      G2_FEATURE_KEYS.filter(
        (key) =>
          key !== 'gathering-v1' &&
          key !== 'renqing-customs-v1' &&
          key !== 'resident-associative-recall' &&
          key !== 'resident-spontaneous-recall',
      ),
    );
    expect(g2.policy.wakeWindow?.version).toBe('wake-window-v1');
    expect(fishbowl.policy.wakeWindow?.version).toBe('wake-window-v1');
    expect(g2.townDefinition?.id).toBe('county-town-2024-g2');

    const v3 = createTownManifest({ profile: 'county-v3', count: 150 });
    expect('enabledG2Features' in v3).toBe(false);
    expect(v3.policy.wakeWindow).toBeUndefined();
  });
});
