import { TOWN_DEFINITION_V0 } from '@aivilization/content';
import { asAgentId } from '@aivilization/sim-core';
import { createWorldProjection, type WorldProjection } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import {
  createAivilizationWorldCommandPolicies,
  createAivilizationWorldCommandPoliciesSnapshot,
} from './aivilizationWorldPolicies';
import { createProjectionBackedWorldCommandPolicies } from './wagePolicy';
import { AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS } from './experimentalFeatures';

/**
 * A resolver builds its policy snapshot once per definition, seed and switches and shares it
 * across resolves; these pin that every resolve still gives exactly what building the snapshot
 * afresh for that projection gave (data bytes and every wage), and that nothing is shared that a
 * caller could see change.
 */

const definition = TOWN_DEFINITION_V0;
const wage = definition.society.wage;

function town(scores: readonly number[]): WorldProjection {
  return createWorldProjection({
    agents: scores.map((educationScore, position) => ({
      agentId: asAgentId(`agent-${position}`),
      physiology: { energy: 90, satiety: 80, health: 100 },
      educationScore,
      balance: 100,
      residentialTier: 1 + (position % 6),
      job: null,
      inventory: {},
    })),
  });
}

/** What the resolver returned before the snapshot was shared: a fresh snapshot per resolve. */
function freshlyResolved(
  projection: WorldProjection,
  seed: string,
  experimental?: Readonly<Record<string, boolean>>,
) {
  return createProjectionBackedWorldCommandPolicies({
    basePolicies: createAivilizationWorldCommandPoliciesSnapshot(
      Object.values(projection.agents).map((agent) => agent.educationScore),
      seed,
      undefined,
      experimental,
      undefined,
      definition,
    ),
    projection,
    knowledgePremium: (threshold) => 1 + threshold * wage.knowledgePremiumPerEducationPoint,
    shortTermAdjustment: wage.shortTermAdjustment,
    maxShortTermAdjustment: wage.maxShortTermAdjustment,
    missingMarketPriceIndexStrategy: wage.missingMarketPriceIndexStrategy,
  });
}

const wages = (policies: { wageCalculator: (name: string) => number }) =>
  definition.society.occupations.occupations.map(({ name }) => {
    try {
      return policies.wageCalculator(name);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

const switchSets: (Readonly<Record<string, boolean>> | undefined)[] = [
  undefined,
  {},
  Object.fromEntries(AIVILIZATION_EXPERIMENTAL_FEATURE_SPECS.map((spec) => [spec.key, true])),
  { townCarryingCapacity: true },
  { townCarryingCapacity: false },
];

describe('shared policy snapshot', () => {
  test('every resolve equals a fresh snapshot, whatever the switches and the population', () => {
    const towns = [town([0]), town([0, 10, 25, 25, 100]), town([3, 1, 4, 1, 5, 9, 2, 6])];
    for (const experimental of switchSets) {
      for (const seed of ['seed-a', 'seed-b']) {
        const resolve = createAivilizationWorldCommandPolicies(
          seed,
          undefined,
          experimental,
          undefined,
          definition,
        );
        for (const projection of [...towns, ...towns]) {
          const shared = resolve(projection);
          const fresh = freshlyResolved(projection, seed, experimental);
          expect(JSON.stringify(shared)).toBe(JSON.stringify(fresh));
          expect(wages(shared)).toEqual(wages(fresh));
        }
      }
    }
  });

  test('two resolvers with equal inputs share one snapshot; the projection-dependent parts do not', () => {
    const a = createAivilizationWorldCommandPolicies(
      'seed',
      undefined,
      undefined,
      undefined,
    )(town([1, 2]));
    const b = createAivilizationWorldCommandPolicies(
      'seed',
      undefined,
      {},
      undefined,
    )(town([5, 6, 7]));
    expect(b.educationSystem).toBe(a.educationSystem);
    expect(b.enterprise).toBe(a.enterprise);
    expect(b.jobApplication?.populationEducationScores).toEqual([5, 6, 7]);
    expect(a.jobApplication?.populationEducationScores).toEqual([1, 2]);
    expect(b.wageCalculator).not.toBe(a.wageCalculator);
  });
});
