/**
 * Generation-2 seam pins (owner decision 2026-12-12): the `gen2` definition part, its registry rows
 * and the founding of `county-town-2024-g2`. Generation-1 definitions found exactly as before.
 */
import { describe, expect, test } from 'vitest';
import { assertTownDefinition, type TownDefinition } from '@aivilization/world';
import {
  COUNTY_TOWN_2024_V3_DEFINITION,
  countyTownV3DefinitionOf,
} from '@aivilization/content/countyTown2024V3';
import { countyTownV2bDefinitionOf } from '@aivilization/content/countyTown2024V2b';
import { COUNTY_V2_DEFAULT_SEED } from '@aivilization/content/countyTown2024V2';
import {
  COUNTY_TOWN_2024_G2_DEFINITION,
  countyG2Opening,
  GEN2_CLAUSES,
  GEN2_SCALE_SCHEDULING,
} from '@aivilization/content/countyTown2024G2';
import { assertFeatureRegistry, G2_FEATURE_KEYS, G2_FEATURE_REGISTRY } from './featureRegistry';
import { FEATURE_OPERATIONS } from './featureCommandTool';
import { enabledG2FeaturesOf } from './g2FeatureSelection';
import { createTownManifest } from './runProfile';

describe('generation-2 seam', () => {
  test('the g2 rows, off by default, keyed by their gen2 clause', () => {
    expect(G2_FEATURE_REGISTRY.map((row) => row.key)).toEqual([...G2_FEATURE_KEYS]);
    expect(G2_FEATURE_REGISTRY.every((row) => row.enabledByDefault === false)).toBe(true);
    expect(G2_FEATURE_REGISTRY.every((row) => row.manifestParameter.startsWith('gen2.'))).toBe(
      true,
    );
    expect(() => assertFeatureRegistry()).not.toThrow();
  });

  test('county-town-2024-g2 is v3 on its own opening plus the gen2 part, the clinic, the offices, public posts and rent-free recipes; only it enables g2 keys', () => {
    const g2 = COUNTY_TOWN_2024_G2_DEFINITION;
    expect(() => assertTownDefinition(g2)).not.toThrow();
    expect(g2.id).toBe('county-town-2024-g2');
    // The 150 band staffs its firms from its own people: v3 built on that opening.
    const opening = countyG2Opening(150, COUNTY_V2_DEFAULT_SEED);
    const v3 = countyTownV3DefinitionOf(
      countyTownV2bDefinitionOf(opening, COUNTY_V2_DEFAULT_SEED, g2.id),
      opening,
      g2.id,
    );
    // Public posts with their establishment; recruitment opens only those posts.
    const posts = g2.institutions.publicEmployment?.posts ?? [];
    expect(posts.map((post) => post.occupation).sort()).toEqual(
      ['公务员', '医生', '护士', '教师', '环卫工', '职教教师'].sort(),
    );
    // The establishment is the employers' template posts (29 at 150), 15 of them filled at opening.
    expect(posts.reduce((sum, post) => sum + (post.seats ?? 0), 0)).toBe(29);
    const open = Object.entries(
      g2.society.jobApplication.recruitmentCycle.occupationCapacityOverrides,
    )
      .filter(([, n]) => n > 0)
      .map(([name]) => name);
    expect(open).toEqual([]);
    // town-clinic-v1, no exogenous v0 housing upkeep (homes are held by title or real tenancy),
    // domestic-cash land value, the elected offices (a mayor and a judge) and the opening tenure
    // (home titles, the residence permit, the town's land rent collected) are the only other changes.
    expect(g2.society.healthcare.clinic?.version).toBe('town-clinic-v1');
    expect(g2.society.survival.residentialUpkeep.landValueCoefficientPerHour).toBe(0);
    expect(g2.society.survival.landValue.liquiditySource).toBe('domestic-cash');
    expect(g2.institutions.offices?.map((office) => office.id)).toEqual(['mayor', 'judge']);
    // Shop rent is a period cost, not an input: g2 recipes list only what goes into the product.
    const rent = (recipes: readonly { readonly inputs: Readonly<Record<string, number>> }[]) =>
      recipes.filter((recipe) => Object.hasOwn(recipe.inputs, '店铺租金')).length;
    expect(rent(g2.economy.goods.recipes) + rent(g2.w1!.production.recipes)).toBe(0);
    expect(rent(COUNTY_TOWN_2024_V3_DEFINITION.w1!.production.recipes)).toBeGreaterThan(0);
    // condition-sources-v2 is gen-1 `programs.*` only and is omitted from county-g2.
    expect(g2.w2b?.information?.['condition-sources-v2']).toBeUndefined();
    // Commons (P1-7): woodlot and fishpond mapped to real town locations with `鱼` commodity.
    expect(g2.w2b?.naturalStock?.bindings.map((b) => [b.parcelId, b.locationId])).toEqual([
      ['parcel-commons-woodlot', 'county-woodlot'],
      ['parcel-commons-fishpond', 'county-fishpond'],
    ]);
    expect(g2.materials.goodIds?.['鱼']).toBe('county-g2-fish');
    // Outwork (outwork-v1): county-town migrant work destinations in definition data.
    expect(g2.gen2?.outwork?.version).toBe('outwork-v1');
    expect(g2.gen2?.outwork?.gatewayLocationId).toBe('county-gate');
    expect(g2.gen2?.outwork?.destinations.length).toBeGreaterThanOrEqual(3);
    // g2SectorTax sets initial 500-yuan small-business exemption, 5% agriculture subsidy, and
    // adds `agriculture` to governable budget services.
    expect(g2.features.townGovernance?.allowedBudgetServices).toContain('agriculture');
    expect(g2.w2?.sectorTax.items.find((item) => item.industryTag === 'agriculture')).toEqual({
      industryTag: 'agriculture',
      rate: -0.05,
      threshold: 0,
      budgetAccountId: 'agriculture',
    });
    expect(g2.w3?.subscriptions).toBeUndefined();
    expect({
      ...g2,
      id: 'v3',
      gen2: undefined,
      spatial: v3.spatial,
      materials: v3.materials,
      features: v3.features,
      society: {
        ...g2.society,
        healthcare: v3.society.healthcare,
        housing: v3.society.housing,
        jobApplication: v3.society.jobApplication,
        survival: v3.society.survival,
      },
      institutions: v3.institutions,
      // The county-appointed mayor is not held to a step of the old setting (appointed-governance-v1).
      scale: v3.scale,
      economy: v3.economy,
      w1: v3.w1,
      w2: v3.w2,
      w2b: v3.w2b,
      // Paid columns are off by the owner's ROI rule (deferred in the wiring gate).
      w3: v3.w3,
      // The outside market trades only what can be carried: no pools for meals and services; and
      // every resident starts with the durables they already have in use (living-needs-v1).
      founding: {
        ...g2.founding,
        endowment: v3.founding.endowment,
        population:
          g2.founding.population.kind === 'explicit'
            ? {
                ...g2.founding.population,
                residents: g2.founding.population.residents.map((resident) => {
                  const { durablesInUse, ...rest } = resident;
                  void durablesInUse;
                  return rest;
                }),
              }
            : g2.founding.population,
      },
    }).toEqual({ ...v3, id: 'v3', gen2: undefined });
    // The 150 band takes its own size's scheduling (a 60-minute lookahead); the rest as written.
    expect(g2.gen2).toMatchObject({ ...GEN2_CLAUSES, scheduling: GEN2_SCALE_SCHEDULING });
    expect(g2.gen2?.standingCrops?.crops.length).toBeGreaterThan(0);
    expect(g2.gen2?.standingCrops?.crops.every((c) => c.locationId === 'farm-fields')).toBe(true);
    expect(g2.gen2?.tenure?.titles.length).toBe(g2.society.housing.assignment.permit?.homes.length);
    expect(g2.w1!.land.leases.every((lease) => lease.use !== 'residence')).toBe(true);
    // The 150 band has no opening circumstances; every other g2 key is on.
    expect(enabledG2FeaturesOf(g2)).toEqual(
      G2_FEATURE_KEYS.filter((key) => key !== 'opening-circumstances-v1'),
    );
    expect(enabledG2FeaturesOf(COUNTY_TOWN_2024_V3_DEFINITION)).toEqual([]);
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

  test('the county-g2 profile founds with its g2 keys (the fishbowl with all); county-v3 none', () => {
    const g2 = createTownManifest({ profile: 'county-g2', count: 150 });
    expect(g2.enabledG2Features).toEqual(
      G2_FEATURE_KEYS.filter((key) => key !== 'opening-circumstances-v1'),
    );
    const fishbowl = createTownManifest({ profile: 'county-g2', count: 40 });
    expect(fishbowl.enabledG2Features).toEqual([...G2_FEATURE_KEYS]);
    // gen2.scheduling founds the wake window; a gen1 town keeps the barrier schedule. The 150
    // band looks an hour ahead (its size bound the 30-minute window), the fishbowl 30 minutes.
    expect(g2.policy.wakeWindow).toEqual({
      version: 'wake-window-v1',
      lookaheadMs: 3_600_000,
      holdAtPlace: true,
      openingSpreadMs: 3_600_000,
    });
    expect(fishbowl.policy.wakeWindow?.lookaheadMs).toBe(1_800_000);
    expect(g2.townDefinition?.id).toBe('county-town-2024-g2');
    const v3 = createTownManifest({ profile: 'county-v3', count: 150 });
    expect('enabledG2Features' in v3).toBe(false);
    expect(v3.policy.wakeWindow).toBeUndefined();
  });

  test('feature.invoke is frozen: gen2 adds no operation and its replaced entries are gone', () => {
    const names = FEATURE_OPERATIONS.map((operation) => operation.name);
    expect(names).toHaveLength(FROZEN_FEATURE_OPERATIONS);
    for (const gone of [
      'standing-order.set',
      'guardianship.list',
      'subsidy.read',
      // Track ③ consolidation: one credit path, cases for every dispute, habits for shifts.
      'loan.issue',
      'loan.repay',
      'pledge.register',
      'pledge.release',
      'pledge.enforce',
      'guarantee.give',
      'port.trade',
      'mortgage.issue',
      'covenant.register',
      'adjudication.open',
      'patent.sue',
      'patent.rule',
      'directive.issue',
    ])
      expect(names).not.toContain(gone);
  });
});

/**
 * The size of `feature.invoke`: 192 when generation 2 froze it (2026-12-12), 169 after the track ③
 * consolidation. It only shrinks.
 */
const FROZEN_FEATURE_OPERATIONS = 169;
