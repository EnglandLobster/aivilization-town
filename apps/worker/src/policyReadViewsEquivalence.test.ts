import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { asAgentId, createSeededRandom, type SeededRandom } from '@aivilization/sim-core';
import {
  calculateDynamicKnowledgeThreshold,
  calculateDynamicWage,
  calculateStaticWage,
  sortEducationScores,
} from '@aivilization/society';
import {
  createWorldProjection,
  latestMarketPriceIndex,
  populationEducationScores,
  sortedPopulationEducationScores,
  type WorldMarketPriceIndexState,
  type WorldProjection,
} from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { createAivilizationWorldCommandPolicies } from './aivilizationWorldPolicies';

/**
 * Scale track S1: population education scores are sorted once per world revision and the latest
 * price index is read once per recorded list. These pin that the memoized views give exactly what
 * the per-call computations they replace gave, on seeded random towns with ties, one resident and
 * none.
 */

// The quantile and the latest-index scan exactly as they were computed on every call before S1.
function uncachedQuantile(scores: readonly number[], eligibilityShare: number): number {
  const sortedScores = [...scores].sort((left, right) => left - right);
  const index = Math.ceil((1 - eligibilityShare) * sortedScores.length) - 1;
  return sortedScores[Math.max(0, Math.min(sortedScores.length - 1, index))] ?? 0;
}
function uncachedLatest(
  indices: readonly WorldMarketPriceIndexState[],
): WorldMarketPriceIndexState | undefined {
  if (indices[0] === undefined) return undefined;
  return indices.reduce((latest, candidate) =>
    candidate.recordedAt > latest.recordedAt ? candidate : latest,
  );
}

const occupations = TOWN_DEFINITION_V0.society.occupations;
const wage = TOWN_DEFINITION_V0.society.wage;

/** The wage the projection-backed calculator gave before S1: fresh scores, sorted per call. */
function uncachedWage(projection: WorldProjection, occupationName: string): string {
  return outcome(() => {
    const latest = uncachedLatest(projection.marketPriceIndices);
    const overallPriceChangeRatio = latest === undefined ? 1 : latest.overall;
    const occupation = occupations.occupations.find((o) => o.name === occupationName)!;
    if (occupation.wageRegime === 'static')
      return calculateStaticWage({ occupationName, overallPriceChangeRatio, catalog: occupations });
    const scores = Object.values(projection.agents).map((agent) => agent.educationScore);
    if (scores.length === 0)
      throw new Error('projection-backed wage policy requires at least one agent education score');
    return calculateDynamicWage({
      occupationName,
      populationEducationScores: scores,
      overallPriceChangeRatio,
      shortTermAdjustment: wage.shortTermAdjustment,
      maxShortTermAdjustment: wage.maxShortTermAdjustment,
      knowledgePremium: (threshold) => 1 + threshold * wage.knowledgePremiumPerEducationPoint,
      catalog: occupations,
    });
  });
}

function outcome(read: () => number): string {
  try {
    const value = read();
    return `value:${Object.is(value, -0) ? '-0' : String(value)}`;
  } catch (error) {
    return `error:${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Scores drawn from a few values (many ties), a wide integer range, or continuous. */
function randomScores(random: SeededRandom, count: number): number[] {
  const style = Math.floor(random.nextFloat() * 3);
  return Array.from({ length: count }, () => {
    const draw = random.nextFloat();
    if (style === 0) return [0, 0, 10, 25, 25, 25, 100][Math.floor(draw * 7)]!;
    if (style === 1) return Math.floor(draw * 500);
    return draw * 1000;
  });
}

/** Indices whose recordedAt often ties, with distinct overalls so the tie-break shows. */
function randomIndices(random: SeededRandom, count: number): WorldMarketPriceIndexState[] {
  return Array.from({ length: count }, (_, position) => ({
    baselineAt: 0,
    recordedAt: Math.floor(random.nextFloat() * 4) * 100,
    food: 1,
    nonFood: 1,
    overall: 1 + position * 0.25 + random.nextFloat(),
    foodCount: 1,
    nonFoodCount: 1,
    ratios: {},
  }));
}

function randomTown(random: SeededRandom, residents: number, indices: number): WorldProjection {
  return createWorldProjection({
    agents: randomScores(random, residents).map((educationScore, position) => ({
      agentId: asAgentId(`agent-${position}`),
      physiology: { energy: 90, satiety: 80, health: 100 },
      educationScore,
      balance: 100,
      residentialTier: 1 + Math.floor(random.nextFloat() * 6),
      job: null,
      inventory: {},
    })),
    marketPriceIndices: randomIndices(random, indices),
  });
}

const TOWN_SIZES = [0, 1, 1, 2, 3, 7, 10, 64, 257, 1000];
const SHARES = [1, 0.999, 0.75, 0.5, 1 / 3, 0.25, 0.1, 0.01, 1e-9];

describe('S1 memoized policy read views are identical to per-call computation', () => {
  test('quantiles over pre-sorted scores equal the per-call sort, ties included', () => {
    const random = createSeededRandom('s1-quantiles');
    for (let trial = 0; trial < 200; trial += 1) {
      const scores = randomScores(random, TOWN_SIZES[trial % TOWN_SIZES.length]!);
      const sorted = sortEducationScores(scores);
      for (const eligibilityShare of [...SHARES, random.nextFloat() || 0.5]) {
        const expected = outcome(() =>
          scores.length === 0
            ? (() => {
                throw new Error('educationScores must not be empty');
              })()
            : uncachedQuantile(scores, eligibilityShare),
        );
        expect(
          outcome(() =>
            calculateDynamicKnowledgeThreshold({ educationScores: scores, eligibilityShare }),
          ),
        ).toBe(expected);
        expect(
          outcome(() =>
            calculateDynamicKnowledgeThreshold({ educationScores: sorted, eligibilityShare }),
          ),
        ).toBe(expected);
      }
    }
  });

  test('the latest price index is the first with the greatest recordedAt, read once', () => {
    const random = createSeededRandom('s1-latest-index');
    for (let trial = 0; trial < 200; trial += 1) {
      const indices = randomIndices(random, trial % 12);
      expect(latestMarketPriceIndex(indices)).toBe(uncachedLatest(indices));
      expect(latestMarketPriceIndex(indices)).toBe(uncachedLatest(indices));
    }
  });

  test('every occupation wage and the recorded population scores match, resolve after resolve', () => {
    const random = createSeededRandom('s1-wages');
    const resolve = createAivilizationWorldCommandPolicies('s1-seed');
    for (let trial = 0; trial < 60; trial += 1) {
      const town = randomTown(random, TOWN_SIZES[trial % TOWN_SIZES.length]!, trial % 5);
      const scoresInProjectionOrder = Object.values(town.agents).map((a) => a.educationScore);
      const first = resolve(town);
      const second = resolve(town);
      for (const policies of [first, second]) {
        // The recorded array keeps projection order and values (policy digests serialize it).
        expect(policies.jobApplication?.populationEducationScores).toEqual(scoresInProjectionOrder);
        for (const { name } of occupations.occupations) {
          expect(outcome(() => policies.wageCalculator(name))).toBe(uncachedWage(town, name));
        }
      }
      // One array and one sort per world revision.
      expect(second.jobApplication?.populationEducationScores).toBe(
        first.jobApplication?.populationEducationScores,
      );
      expect(populationEducationScores(town.agents)).toBe(
        first.jobApplication?.populationEducationScores,
      );
      const scores = populationEducationScores(town.agents);
      expect(sortedPopulationEducationScores(scores)).toBe(sortedPopulationEducationScores(scores));
    }
  });

  test('a new world revision gets fresh views and the projection bytes do not change', () => {
    const random = createSeededRandom('s1-revisions');
    const town = randomTown(random, 25, 3);
    const before = JSON.stringify(town);
    const policies = createAivilizationWorldCommandPolicies('s1-seed')(town);
    for (const { name } of occupations.occupations) policies.wageCalculator(name);
    expect(JSON.stringify(town)).toBe(before);

    const [firstId, firstAgent] = Object.entries(town.agents)[0]!;
    const next: WorldProjection = {
      ...town,
      agents: { ...town.agents, [firstId]: { ...firstAgent, educationScore: 999 } },
      marketPriceIndices: [...town.marketPriceIndices, ...randomIndices(random, 2)],
    };
    const nextPolicies = createAivilizationWorldCommandPolicies('s1-seed')(next);
    expect(nextPolicies.jobApplication?.populationEducationScores).toEqual(
      Object.values(next.agents).map((a) => a.educationScore),
    );
    expect(latestMarketPriceIndex(next.marketPriceIndices)).toBe(
      uncachedLatest(next.marketPriceIndices),
    );
    for (const { name } of occupations.occupations) {
      expect(outcome(() => nextPolicies.wageCalculator(name))).toBe(uncachedWage(next, name));
    }
  });
});
