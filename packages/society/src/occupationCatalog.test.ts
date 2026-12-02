import { describe, expect, test } from 'vitest';
import type { GoodsCatalog } from '@aivilization/economy';
import {
  assertOccupationCatalog,
  initialOccupationNames,
  occupationRequirements,
  resolveJobTier,
  type OccupationCatalog,
} from './occupation-catalog';
import { isEligibleForOccupation } from './occupation';
import { openPublicEmploymentTerms, OPEN_LABOR_VERSION } from './openLabor';
import {
  assertPublicEmploymentState,
  assertPublicEmploymentTermsForTown,
  applyPublicEmploymentEvent,
  evaluatePublicOccupation,
  inheritedPublicEmploymentTerms,
  initialPublicEmployment,
  schedulePublicEmployment,
} from './publicEmployment';
import { calculateDynamicWage, calculateStaticWage } from './wage';

/** A town that is not v0: two made-up occupations and no job ladder. */
const village: OccupationCatalog = {
  occupations: [
    {
      name: 'Boatwright',
      jobTier: 1,
      minResidentialTier: 1,
      educationFloor: 10,
      eligibilityShare: 1,
      baseWage: 40,
      wageRegime: 'static',
      source: 'test village',
    },
    {
      name: 'Herbalist',
      jobTier: 2,
      minResidentialTier: 2,
      educationFloor: 50,
      eligibilityShare: 0.5,
      baseWage: 70,
      wageRegime: 'dynamic',
      source: 'test village',
    },
  ],
};
/** A village's goods: names only matter to these decisions. */
const goodsNamed = (...names: string[]): GoodsCatalog => ({
  goods: names.map((name) => ({
    name,
    tier: 'Primary',
    minResidentialTier: null,
    role: 'village good',
    source: 'test village',
  })),
  recipes: [],
});
const catalogs = { occupations: village, goods: goodsNamed('Timber', 'Herbs') };
const cycle = {
  policyVersion: 'village-cycle',
  cycleDurationMs: 1000,
  defaultOccupationCapacity: 1,
  occupationCapacityOverrides: { Herbalist: 2 },
};
const source = {
  kind: 'public-decision' as const,
  proposalId: 'p',
  actorId: 'a',
  procedureRevision: 1,
};

describe('occupation catalog', () => {
  test('a catalog without a ladder is valid; occupations carry only their own requirements', () => {
    expect(() => assertOccupationCatalog(village)).not.toThrow();
    expect(initialOccupationNames(village)).toEqual(['Boatwright', 'Herbalist']);
    expect(occupationRequirements(village.occupations[1]!, village)).toEqual({
      minimumResidentialTier: 2,
      educationFloor: 50,
      prerequisiteCommodity: null,
    });
    expect(() => resolveJobTier({ jobTier: 1, catalog: village })).toThrow(
      'occupation catalog has no job ladder',
    );
  });

  test('rejects duplicates, unknown wage regimes, tiers missing from a ladder and extra fields', () => {
    const [boat, herb] = village.occupations as [
      OccupationCatalog['occupations'][number],
      OccupationCatalog['occupations'][number],
    ];
    const rung = {
      tier: 1,
      tierName: 'Entry',
      minResidentialTier: 1,
      minEducationScore: 0,
      prerequisiteCommodity: null,
      source: 'test',
    };
    for (const bad of [
      { occupations: [boat, boat] },
      { occupations: [{ ...boat, wageRegime: 'tiered' }] },
      { occupations: [boat, herb], jobLadder: [rung] },
      { occupations: [{ ...boat, jobTier: 0 }] },
      { occupations: [{ ...boat, eligibilityShare: 0 }] },
      { occupations: [{ ...boat, extra: 1 }] },
      { occupations: [boat], jobLadder: [rung, rung] },
      { occupations: [boat], extra: true },
    ])
      expect(() => assertOccupationCatalog(bad as OccupationCatalog)).toThrow();
    expect(() => assertOccupationCatalog({ occupations: [boat], jobLadder: [rung] })).not.toThrow();
  });

  test('wages follow each occupation’s own regime, not a tier number', () => {
    expect(
      calculateStaticWage({
        occupationName: 'Boatwright',
        overallPriceChangeRatio: 1.5,
        catalog: village,
      }),
    ).toBe(60);
    const dynamic = {
      occupationName: 'Herbalist',
      populationEducationScores: [0, 100],
      overallPriceChangeRatio: 1,
      shortTermAdjustment: 0,
      maxShortTermAdjustment: 0,
      knowledgePremium: (threshold: number) => 1 + threshold / 100,
      catalog: village,
    };
    // Threshold max(floor 50, score of the top half of [0, 100] = 0) = 50: premium 1.5.
    expect(calculateDynamicWage(dynamic)).toBe(105);
    expect(() =>
      calculateStaticWage({
        occupationName: 'Herbalist',
        overallPriceChangeRatio: 1,
        catalog: village,
      }),
    ).toThrow('Herbalist uses dynamic wage regime');
    expect(() => calculateDynamicWage({ ...dynamic, occupationName: 'Boatwright' })).toThrow(
      'Boatwright uses static wage regime',
    );
    expect(() =>
      calculateStaticWage({
        occupationName: 'Cleaner',
        overallPriceChangeRatio: 1,
        catalog: village,
      }),
    ).toThrow('unknown occupation Cleaner');
  });

  test('public employment terms come from the town’s catalog and admit by its rules', () => {
    const inherited = inheritedPublicEmploymentTerms([1, 2], cycle, catalogs);
    expect(inherited.occupations).toEqual([
      {
        occupationName: 'Boatwright',
        minimumResidentialTier: 1,
        educationFloor: 10,
        eligibilityShare: 1,
        prerequisiteCommodity: null,
      },
      {
        occupationName: 'Herbalist',
        minimumResidentialTier: 2,
        educationFloor: 50,
        eligibilityShare: 0.5,
        prerequisiteCommodity: null,
      },
    ]);
    const open = openPublicEmploymentTerms(
      { version: OPEN_LABOR_VERSION, publicApplicationsPerCycle: 3 },
      cycle,
      catalogs,
    );
    expect(open.occupations.map((o) => o.occupationName)).toEqual(['Boatwright', 'Herbalist']);
    const agent = { residentialTier: 1, educationScore: 60, inventory: {} };
    expect(
      evaluatePublicOccupation({
        terms: inherited,
        occupationName: 'Herbalist',
        agent,
        populationEducationScores: [0, 60],
        catalog: village,
      }),
    ).toMatchObject({ status: 'rejected', reason: 'residential-tier-too-low' });
    expect(
      evaluatePublicOccupation({
        terms: open,
        occupationName: 'Herbalist',
        agent,
        populationEducationScores: [0, 60],
        catalog: village,
      }),
    ).toMatchObject({ status: 'accepted', jobTier: 2, consumedInventory: {} });
    expect(
      isEligibleForOccupation({
        occupationName: 'Boatwright',
        agent,
        populationEducationScores: [0, 60],
        catalog: village,
      }),
    ).toBe(true);
  });

  test('appliers check recorded revisions structurally; only decisions consult the catalogs', () => {
    const state = initialPublicEmployment({
      at: 0,
      cycleDurationMs: 1000,
      terms: inheritedPublicEmploymentTerms([1], cycle, catalogs),
      sourceVersion: 'village',
    });
    const terms = {
      ...state.revisions[0]!.terms,
      occupations: state.revisions[0]!.terms.occupations.map((o) =>
        o.occupationName === 'Herbalist' ? { ...o, prerequisiteCommodity: 'Herbs' } : o,
      ),
    };
    const event = schedulePublicEmployment({
      state,
      at: 10,
      expectedRevision: 1,
      terms,
      source,
      catalogs,
    });
    // Another town's catalogs (one lacking these occupations and goods) refuse the decision...
    const other = {
      occupations: { occupations: [{ ...village.occupations[0]!, name: 'Miner' }] },
      goods: goodsNamed('Ore'),
    };
    expect(() => assertPublicEmploymentTermsForTown(terms, other)).toThrow();
    expect(() =>
      schedulePublicEmployment({
        state,
        at: 10,
        expectedRevision: 1,
        terms,
        source,
        catalogs: other,
      }),
    ).toThrow();
    // ...while the applier, which takes no catalog, replays the recorded fact.
    const next = applyPublicEmploymentEvent(state, event);
    expect(next.revisions[1]!.terms).toEqual(terms);
    // State-internal: a revision must list the founding revision's occupations.
    expect(() =>
      assertPublicEmploymentState({
        ...next,
        revisions: [
          next.revisions[0]!,
          {
            ...next.revisions[1]!,
            terms: {
              ...terms,
              occupations: terms.occupations.slice(1),
              occupationCapacityOverrides: {},
            },
          },
        ],
      }),
    ).toThrow('invalid-public-employment-terms');
  });
});
