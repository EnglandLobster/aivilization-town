import { asAgentId, createCommandEnvelope } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import type { Requirement, UseSpaceConfig } from '@aivilization/industry';
import {
  allocateRequirementsFromInventory,
  resolveConstructionMaterials,
  useSpaceConsumptionRule,
  useSpaceRequirementMatches,
  useSpaceSatietyRecovery,
} from './useSpace';
import { firmProductionMade, firmRecipeUnitsInStock } from './firmProduction';
import type { FirmRecipe } from './residentLaborModel';
import {
  applyWorldEvent,
  createWorldProjection,
  handleAgentConsumeCommand,
  handleAgentEatCommand,
} from './index';

const USE_SPACE: UseSpaceConfig = {
  terms: {
    version: 'attribute-space-v2',
    dimensions: [
      { id: 'mass', kind: 'extensive', category: 'material', min: 0, max: 100 },
      { id: 'nutrition', kind: 'intensive', category: 'use', min: 0, max: 100 },
      { id: 'strength', kind: 'intensive', category: 'use', min: 0, max: 1 },
      { id: 'durability', kind: 'intensive', category: 'use', min: 0, max: 1 },
      { id: 'utility', kind: 'intensive', category: 'use', min: 0, max: 1 },
    ],
    points: [
      {
        definitionId: 'grain',
        coordinates: { mass: 1, nutrition: 40, strength: 0, durability: 0, utility: 0 },
      },
      {
        definitionId: 'brick',
        coordinates: { mass: 2, nutrition: 0, strength: 0.8, durability: 0.9, utility: 0 },
      },
      {
        definitionId: 'strong-brick',
        coordinates: { mass: 2, nutrition: 0, strength: 0.95, durability: 0.95, utility: 0 },
      },
      {
        definitionId: 'coat',
        coordinates: { mass: 1, nutrition: 0, strength: 0, durability: 0.1, utility: 0.45 },
      },
    ],
  },
  policy: {
    version: 'use-space-policy-v1',
    nutritionToSatiety: 1,
    utilityPointsPerUnit: 40,
    maxServiceLifeSeconds: 3650 * 86_400,
  },
};

const brickRequirement: Requirement = {
  quantity: 2,
  constraints: [
    { dimensionId: 'strength', min: 0.75 },
    { dimensionId: 'durability', min: 0.8 },
  ],
};

describe('use-space matching and derived effects', () => {
  test('policy derives eating and final-use effects from coordinates, not names', () => {
    expect(useSpaceSatietyRecovery(USE_SPACE, 'grain')).toBe(40);
    expect(useSpaceSatietyRecovery(USE_SPACE, 'brick')).toBeUndefined();
    expect(useSpaceConsumptionRule(USE_SPACE, 'coat')).toMatchObject({
      kind: 'durable',
      utilityPoints: 18,
      lifetimeSeconds: 31_536_000,
    });
    expect(useSpaceConsumptionRule(USE_SPACE, 'grain')).toBeUndefined();
    expect(useSpaceRequirementMatches(USE_SPACE, brickRequirement, 'strong-brick')).toBe(true);
    expect(useSpaceRequirementMatches(USE_SPACE, brickRequirement, 'brick')).toBe(true);
    expect(useSpaceRequirementMatches(USE_SPACE, brickRequirement, 'grain')).toBe(false);
  });

  test('requirements allocate from inventory deterministically and preserve missing slots', () => {
    const allocated = allocateRequirementsFromInventory({
      demands: [{ demandId: 'build', requirement: brickRequirement }],
      inventory: { brick: 1, 'strong-brick': 2, grain: 10 },
      terms: USE_SPACE.terms,
    });
    expect(allocated).toEqual({
      ok: true,
      goods: { brick: 1, 'strong-brick': 1 },
    });
    const missing = allocateRequirementsFromInventory({
      demands: [{ demandId: 'build', requirement: brickRequirement }],
      inventory: { brick: 1 },
      terms: USE_SPACE.terms,
    });
    expect(missing.ok).toBe(false);
  });

  test('construction and firm recipes use requirement lines through the same matcher', () => {
    const construction = resolveConstructionMaterials({
      spec: {
        materialCosts: { brick: 2 },
        materialRequirements: [brickRequirement],
      },
      floorAreaSqm: 2,
      inventory: { 'strong-brick': 4 },
      useSpace: USE_SPACE,
    });
    expect(construction).toEqual({
      ok: true,
      materials: { 'strong-brick': 4 },
    });

    const recipe: FirmRecipe = {
      id: 'make-block',
      industryTag: 'building-materials',
      inputs: { brick: 2 },
      inputRequirements: [{ slotId: 'brick', requirement: brickRequirement }],
      outputs: { block: 1 },
      workMs: 1_000,
    };
    expect(firmRecipeUnitsInStock(recipe, { 'strong-brick': 4 }, USE_SPACE)).toBe(2);
    const made = firmProductionMade(recipe, { 'strong-brick': 4 }, 0, 2_000, undefined, USE_SPACE);
    expect(made).toEqual({
      recipeId: 'make-block',
      units: 2,
      consumed: { 'strong-brick': 4 },
      produced: { block: 2 },
    });
    expect(firmProductionMade(recipe, { brick: 2 }, 0, 1_000)).toEqual({
      recipeId: 'make-block',
      units: 1,
      consumed: { brick: 2 },
      produced: { block: 1 },
    });
  });

  test('eating and putting into use follow the use-space profile, not legacy tables', () => {
    const projection = createWorldProjection({
      agents: [
        {
          agentId: asAgentId('agent-1'),
          physiology: { energy: 100, satiety: 40, health: 100 },
          educationScore: 0,
          balance: 0,
          residentialTier: 1,
          job: null,
          inventory: { grain: 2, brick: 2, coat: 1 },
        },
      ],
    });
    const eatGrain = handleAgentEatCommand({
      command: createCommandEnvelope({
        id: 'eat-grain',
        simulationId: 'sim-1',
        actorId: 'agent-1',
        type: 'AgentEat',
        payload: { commodityName: 'grain', quantity: 1 },
        issuedAt: 1,
      }),
      projection,
      satietyRecoveryByCommodity: {},
      useSpace: USE_SPACE,
      maxSatiety: 100,
      nextSequence: 1,
    });
    expect(eatGrain[0]?.type).toBe('InventoryChanged');
    expect(eatGrain[1]?.payload).toMatchObject({ next: { satiety: 80 } });
    const eatBrick = handleAgentEatCommand({
      command: createCommandEnvelope({
        id: 'eat-brick',
        simulationId: 'sim-1',
        actorId: 'agent-1',
        type: 'AgentEat',
        payload: { commodityName: 'brick', quantity: 1 },
        issuedAt: 1,
      }),
      projection,
      satietyRecoveryByCommodity: { brick: 99 },
      useSpace: USE_SPACE,
      maxSatiety: 100,
      nextSequence: 1,
    });
    expect(eatBrick[0]?.type).toBe('ActionRejected');

    const consumeCoat = handleAgentConsumeCommand({
      command: createCommandEnvelope({
        id: 'use-coat',
        simulationId: 'sim-1',
        actorId: 'agent-1',
        type: 'AgentConsume',
        payload: { commodityName: 'coat', quantity: 1 },
        issuedAt: 1,
      }),
      projection,
      policy: {
        policyVersion: 'legacy',
        rules: { grain: { kind: 'consumable', utilityPoints: 5 } },
      },
      useSpace: USE_SPACE,
      nextSequence: 1,
    });
    expect(consumeCoat[0]?.payload).toMatchObject({
      commodityName: 'coat',
      kind: 'durable',
      utilityPoints: 18,
      policyVersion: 'use-space-policy-v1',
    });
    const applied = consumeCoat.reduce(applyWorldEvent, projection);
    expect(applied.agents['agent-1']?.durableGoods).toHaveLength(1);
    const consumeGrain = handleAgentConsumeCommand({
      command: createCommandEnvelope({
        id: 'use-grain',
        simulationId: 'sim-1',
        actorId: 'agent-1',
        type: 'AgentConsume',
        payload: { commodityName: 'grain', quantity: 1 },
        issuedAt: 1,
      }),
      projection,
      policy: {
        policyVersion: 'legacy',
        rules: { grain: { kind: 'consumable', utilityPoints: 5 } },
      },
      useSpace: USE_SPACE,
      nextSequence: 1,
    });
    expect(consumeGrain[0]?.type).toBe('ActionRejected');
  });
});
