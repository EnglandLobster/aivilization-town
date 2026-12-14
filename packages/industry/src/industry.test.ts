import { describe, expect, test } from 'vitest';
import {
  assertBatchProfile,
  assertMethodEvaluationInputShape,
  assertMethodSpec,
  assertProductDefinition,
  assertRequirement,
  assertTrialSuggestion,
  assertTrialSuggestionQuery,
  assertTrialSuggestionStartRequest,
  assertUseSpaceTerms,
  matchesRequirement,
  methodFitsUseSpace,
  type BatchProfile,
  type MethodEvaluationInput,
  type MethodSpec,
  type ProductDefinition,
  type Requirement,
  type TrialSuggestion,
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

const DEFINITION: ProductDefinition = {
  version: 'product-definition-v1',
  definitionId: 'pd:test',
  displayName: '测试饼',
  description: '名字不影响物理',
  authorId: 'a',
  createdAt: 10,
  sourceTrialFactId: 'trial-1',
  method: { ...MIX, parameters: [{ id: 'ratio', min: 0, max: 1, defaultValue: 0.5 }] },
  family: MIX.family,
  parameters: { ratio: 0.5 },
  depth: 1,
  lineage: { parentDefinitionIds: [] },
  policyVersion: 'transformation-laws-v1',
};

const SUGGESTION: TrialSuggestion = {
  version: 'trial-suggestion-v1',
  suggestionId: 's1',
  title: '用谷子试做饼',
  methodId: MIX.methodId,
  methodVersion: MIX.version,
  family: MIX.family,
  inputs: [
    {
      slotId: 'bulk',
      requirement: REQUIREMENT,
      batches: [
        { batchId: 'batch-1', definitionId: 'seed:grain', quantity: 2, source: 'own-inventory' },
      ],
    },
  ],
  tools: [],
  predictedProfile: [{ dimensionId: 'nutrition', min: 0.5, max: 0.7 }],
  estimatedWorkMs: 60_000,
  estimatedMaterialCostCents: 200,
  evidence: [{ kind: 'own-inventory', refId: 'batch-1' }],
  defaultParameters: { ratio: 0.5 },
  adjustableParameters: MIX.parameters,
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
  test('use space and requirement matching are structural and deterministic', () => {
    expect(() => assertUseSpaceTerms(SPACE)).not.toThrow();
    expect(() => assertBatchProfile(BATCH)).not.toThrow();
    expect(() => assertRequirement(REQUIREMENT)).not.toThrow();
    expect(matchesRequirement(REQUIREMENT, BATCH)).toBe(true);
    expect(
      matchesRequirement(
        { quantity: 1, constraints: [{ dimensionId: 'nutrition', min: 0.9 }] },
        BATCH,
      ),
    ).toBe(false);
    expect(
      matchesRequirement(
        {
          quantity: 1,
          constraints: [],
          preferredDefinitionId: 'seed:other',
        },
        BATCH,
      ),
    ).toBe(false);
    expect(() =>
      assertUseSpaceTerms({
        ...SPACE,
        dimensions: [...SPACE.dimensions, SPACE.dimensions[0]!],
      }),
    ).toThrow(/duplicate-dimension/u);
  });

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

  test('product definition freezes a method snapshot and rejects self-lineage', () => {
    expect(() => assertProductDefinition(DEFINITION)).not.toThrow();
    expect(() =>
      assertProductDefinition({
        ...DEFINITION,
        lineage: { parentDefinitionIds: [DEFINITION.definitionId] },
      }),
    ).toThrow(/lineage:self/u);
    expect(() => assertProductDefinition({ ...DEFINITION, family: 'heat' })).toThrow(
      /family-mismatch/u,
    );
  });

  test('trial suggestion menu contract is startable with only an id and a name', () => {
    expect(() => assertTrialSuggestion(SUGGESTION)).not.toThrow();
    expect(() =>
      assertTrialSuggestionQuery({
        actorId: 'a',
        space: SPACE,
        methods: [MIX],
        inventories: [{ source: 'own-inventory', ownerId: 'a', batches: [BATCH] }],
        tools: [],
        sites: [],
        openDemandCalls: [],
        acquaintanceOffers: [],
        now: 10,
      }),
    ).not.toThrow();
    expect(() =>
      assertTrialSuggestionStartRequest({ suggestionId: 's1', displayName: '我的饼' }),
    ).not.toThrow();
    expect(() => assertTrialSuggestion({ ...SUGGESTION, inputs: [] })).toThrow(/inputs/u);
    expect(() =>
      assertTrialSuggestion({
        ...SUGGESTION,
        predictedProfile: [{ dimensionId: 'nutrition', min: 0.9, max: 0.2 }],
      }),
    ).toThrow(/profile-range/u);
  });
});
