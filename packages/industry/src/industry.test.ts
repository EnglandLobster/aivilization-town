import { describe, expect, test } from 'vitest';
import {
  assertMethodEvaluationInputShape,
  assertMethodSpec,
  methodFitsUseSpace,
  type BatchProfile,
  type MethodEvaluationInput,
  type MethodSpec,
  type Requirement,
  type UseSpaceTerms,
} from './index';

const SPACE: UseSpaceTerms = {
  version: 'attribute-space-v2',
  dimensions: [
    { id: 'mass', kind: 'extensive', category: 'material', min: 0, max: 100, unit: 'kg' },
    { id: 'nutrition', kind: 'intensive', category: 'use', min: 0, max: 1 },
    { id: 'cap.cut', kind: 'intensive', category: 'capability', min: 0, max: 1 },
  ],
  points: [
    {
      definitionId: 'seed:grain',
      coordinates: { mass: 1, nutrition: 0.6, 'cap.cut': 0 },
    },
  ],
};

const BATCH: BatchProfile = {
  batchId: 'batch-1',
  definitionId: 'seed:grain',
  ownerId: 'a',
  quantity: 5,
  coordinates: { mass: 1, nutrition: 0.6, 'cap.cut': 0 },
  provenanceDepth: 1,
};

const REQUIREMENT: Requirement = {
  quantity: 2,
  constraints: [{ dimensionId: 'nutrition', min: 0.5 }],
};

const MIX: MethodSpec = {
  version: 'transformation-law-v1',
  methodId: 'blend-v1',
  family: 'mix',
  inputs: [{ slotId: 'bulk', role: 'material', requirement: REQUIREMENT }],
  parameters: [{ id: 'ratio', min: 0, max: 1, defaultValue: 0.5 }],
  outputQuantity: { unitsPerBatch: 1, maxPerInputUnit: 1 },
  profileRules: [
    {
      dimensionId: 'nutrition',
      primitives: [{ kind: 'weighted', slotIds: ['bulk'], weights: [1] }],
    },
  ],
  workRule: { baseMsPerBatch: 60_000, minWorkMs: 1_000 },
  byproducts: [],
  toolRules: [],
  skillTier: 'general',
  capacityRequirement: { semantics: 'time-slot', facilityKind: 'workbench', slots: 1 },
};

const HEAT: MethodSpec = {
  ...MIX,
  methodId: 'roast-v1',
  family: 'heat',
  energyRule: { requiredPerBatch: 2, efficiencyBps: 8_000 },
};

const EVALUATION_INPUT: MethodEvaluationInput = {
  spec: MIX,
  space: SPACE,
  batches: [{ slotId: 'bulk', batch: BATCH, quantity: 2 }],
  parameters: { ratio: 0.5 },
  workerProficiency: 0.5,
  tools: [],
  batchesToMake: 1,
};

describe('industry S0 contracts', () => {
  test('method contract rejects unknown slots, missing heat energy and out-of-range parameters', () => {
    expect(() => assertMethodSpec(MIX)).not.toThrow();
    expect(() => assertMethodSpec(HEAT)).not.toThrow();
    expect(methodFitsUseSpace(MIX, SPACE)).toBe(true);
    expect(() => assertMethodSpec({ ...MIX, family: 'heat' })).toThrow(/energy-required/u);
    expect(() =>
      assertMethodSpec({
        ...MIX,
        profileRules: [
          {
            dimensionId: 'nutrition',
            primitives: [{ kind: 'weighted', slotIds: ['missing'], weights: [1] }],
          },
        ],
      }),
    ).toThrow(/unknown-slot/u);
    expect(() =>
      assertMethodSpec({
        ...MIX,
        parameterEffects: [
          { parameterId: 'missing', dimensionId: 'nutrition', minMultiplier: 1, maxMultiplier: 1 },
        ],
      }),
    ).toThrow(/effect:parameter/u);
    expect(() =>
      assertMethodEvaluationInputShape({
        ...EVALUATION_INPUT,
        parameters: { ratio: 2 },
      }),
    ).toThrow(/invalid-method-parameters/u);
  });
});
