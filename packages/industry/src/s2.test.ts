import { describe, expect, test } from 'vitest';
import { G2_INDUSTRY_TERMS } from '@aivilization/content/countyTown2024G2';
import {
  assertProductDefinition,
  auditMethodSpec,
  auditProductDefinition,
  createProductDefinition,
  decideProductRegistration,
  emptyProductRegistry,
  composeRecipe,
  evaluateTransformation,
  methodParameterDefaults,
  productDefinitionIdFor,
  type BatchProfile,
  type MethodEvaluationBatch,
  type MethodEvaluationEnvironment,
  type MethodEvaluationInput,
  type MethodEvaluationTool,
  type MethodSpec,
  type Requirement,
} from './index';

const space = G2_INDUSTRY_TERMS.useSpace;
const methods = G2_INDUSTRY_TERMS.methods;

function matchingProfile(definitionId: string, requirement: Requirement, id: string): BatchProfile {
  const point = space.points.find((entry) => entry.definitionId === definitionId);
  if (point === undefined) throw new Error(`missing point ${definitionId}`);
  return {
    batchId: id,
    definitionId,
    ownerId: 'actor',
    quantity: Math.max(requirement.quantity, 1),
    coordinates: point.coordinates,
    provenanceDepth: 1,
  };
}

function witness(method: MethodSpec): MethodEvaluationInput {
  const batches: MethodEvaluationBatch[] = [];
  for (const slot of method.inputs) {
    const point = space.points.find((entry) =>
      slot.requirement.constraints.every(
        (constraint) => (entry.coordinates[constraint.dimensionId] ?? 0) >= constraint.min,
      ),
    );
    if (point === undefined) throw new Error(`no point for ${method.methodId}:${slot.slotId}`);
    const profile = matchingProfile(point.definitionId, slot.requirement, `b:${slot.slotId}`);
    batches.push({ slotId: slot.slotId, batch: profile, quantity: slot.requirement.quantity });
  }
  const tools: MethodEvaluationTool[] = method.toolRules.map((rule, index) => ({
    batchId: `tool-${index}`,
    capabilities: { [rule.dimensionId]: 1 },
    durability: 1,
  }));
  const environment: MethodEvaluationEnvironment = {
    hiddenParameter: 0,
    areaUnits: 10_000,
    seasons: ['spring', 'summer', 'autumn', 'winter'],
    naturalStockAvailable: 10_000,
  };
  return {
    spec: method,
    space,
    batches,
    parameters: methodParameterDefaults(method),
    workerProficiency: 0.5,
    tools,
    batchesToMake: 1,
    environment,
  };
}

describe('transformation-law-v1 seven families', () => {
  test('seed catalog covers all seven families and passes the conservation/bounded audit', () => {
    expect(new Set(methods.map((method) => method.family))).toEqual(
      new Set(['mix', 'heat', 'cut', 'assemble', 'refine', 'grow', 'extract']),
    );
    for (const method of methods) {
      const report = auditMethodSpec(method, space);
      expect(report.ok, `${method.methodId}:${JSON.stringify(report.findings)}`).toBe(true);
      const evaluated = evaluateTransformation(witness(method));
      expect(evaluated.ok, method.methodId).toBe(true);
      if (!evaluated.ok) continue;
      expect(evaluated.outcome ?? 'success').toBe('success');
      expect(evaluated.output.quantity).toBeGreaterThan(0);
      expect(evaluated.workMs).toBeGreaterThanOrEqual(method.workRule.minWorkMs);
      expect(evaluated.durationMs).toBeGreaterThanOrEqual(evaluated.workMs);
      for (const dimension of space.dimensions) {
        const value = evaluated.output.coordinates[dimension.id] ?? 0;
        expect(value).toBeGreaterThanOrEqual(dimension.min);
        expect(value).toBeLessThanOrEqual(dimension.max);
      }
      // Extensive totals never grow beyond the declared environment source.
      for (const dimension of space.dimensions) {
        if (dimension.kind !== 'extensive') continue;
        const inputTotal = witness(method).batches.reduce(
          (sum, entry) => sum + entry.quantity * (entry.batch.coordinates[dimension.id] ?? 0),
          0,
        );
        const outputTotal =
          evaluated.output.quantity * (evaluated.output.coordinates[dimension.id] ?? 0) +
          evaluated.byproducts.reduce(
            (sum, entry) => sum + entry.quantity * (entry.coordinates[dimension.id] ?? 0),
            0,
          );
        const allowance =
          method.family === 'grow'
            ? (evaluated.environmentUsed?.areaUnits ?? 0)
            : method.family === 'extract'
              ? (evaluated.environmentUsed?.naturalStock ?? 0)
              : 0;
        expect(outputTotal).toBeLessThanOrEqual(inputTotal + allowance + 1e-5);
      }
    }
  });

  test('a trial is deterministic from the hidden parameter and can physically fail while consuming', () => {
    const method = methods.find((entry) => entry.family === 'mix')!;
    const input = witness(method);
    const first = evaluateTransformation(input);
    const second = evaluateTransformation(input);
    expect(second).toEqual(first);
    const failed = evaluateTransformation({
      ...input,
      environment: { ...(input.environment ?? {}), hiddenParameter: -1 },
    });
    expect(failed.ok).toBe(true);
    if (!failed.ok) return;
    expect(failed.outcome).toBe('failed');
    expect(failed.output.quantity).toBe(0);
    expect(failed.consumed.length).toBeGreaterThan(0);
    expect(failed.workMs).toBeGreaterThan(0);
  });

  test('hard preconditions are refusals (no free output, no missing tool/fuel, no depth-free mass)', () => {
    const heat = methods.find((entry) => entry.family === 'heat')!;
    const noTool = witness(heat);
    const refusedTool = evaluateTransformation({ ...noTool, tools: [] });
    expect(refusedTool.ok).toBe(false);
    if (!refusedTool.ok) expect(refusedTool.reason).toMatch(/tool/u);

    const mix = methods.find((entry) => entry.family === 'mix')!;
    const tooShort = witness(mix);
    const shortage = evaluateTransformation({
      ...tooShort,
      batches: tooShort.batches.map((entry) => ({ ...entry, quantity: 0.01 })),
    });
    expect(shortage.ok).toBe(false);

    const invalid: MethodSpec = {
      ...mix,
      methodId: 'bad-free-mass-v1',
      profileRules: mix.profileRules.map((rule) =>
        rule.dimensionId === 'mass'
          ? {
              ...rule,
              primitives: [{ kind: 'weighted' as const, slotIds: ['bulk'], weights: [3] }],
            }
          : rule,
      ),
    };
    const audit = auditMethodSpec(invalid, space);
    expect(audit.ok).toBe(false);
    expect(audit.findings.length).toBeGreaterThan(0);
  });

  test('product definition identity ignores labels and includes the physics', () => {
    const mix = methods.find((entry) => entry.family === 'mix')!;
    const method = witness(mix);
    void method;
    const draft = {
      displayName: '甲饼',
      description: '名字一',
      method: mix,
      family: mix.family,
      parameters: methodParameterDefaults(mix),
      depth: 2,
      lineage: { parentDefinitionIds: ['稻谷'] },
    } as const;
    const first = createProductDefinition({
      draft,
      authorId: 'a',
      createdAt: 10,
      sourceTrialFactId: 'trial-1',
      policyVersion: 'transformation-laws-v1',
    });
    const renamed = createProductDefinition({
      draft: { ...draft, displayName: '乙饼', description: '另一个名字' },
      authorId: 'b',
      createdAt: 99,
      sourceTrialFactId: 'trial-2',
      policyVersion: 'transformation-laws-v1',
    });
    const changed = createProductDefinition({
      draft: {
        ...draft,
        parameters: { ...draft.parameters, blend: 0.9 },
      },
      authorId: 'a',
      createdAt: 10,
      sourceTrialFactId: 'trial-1',
      policyVersion: 'transformation-laws-v1',
    });
    expect(first.definitionId).toBe(renamed.definitionId);
    expect(changed.definitionId).not.toBe(first.definitionId);
    expect(() => assertProductDefinition(first)).not.toThrow();
    expect(
      productDefinitionIdFor({
        version: first.version,
        method: first.method,
        family: first.family,
        parameters: first.parameters,
        depth: first.depth,
        lineage: first.lineage,
      }),
    ).toBe(first.definitionId);
    expect(auditProductDefinition(first, space, { maxDepth: 8 }).ok).toBe(true);
  });

  test('registry refuses duplicate physics and audits cycles/depth', () => {
    const mix = methods.find((entry) => entry.family === 'mix')!;
    const definition = createProductDefinition({
      draft: {
        displayName: '饼',
        description: '',
        method: mix,
        family: mix.family,
        parameters: methodParameterDefaults(mix),
        depth: 2,
        lineage: { parentDefinitionIds: [] },
      },
      authorId: 'a',
      createdAt: 10,
      sourceTrialFactId: 'trial-1',
      policyVersion: 'transformation-laws-v1',
    });
    const first = decideProductRegistration(emptyProductRegistry(), {
      definition,
      registrantId: 'a',
      registeredAt: 10,
      isPublic: false,
      audit: { ok: true },
    });
    expect(first.status).toBe('registered');
    if (first.status !== 'registered') return;
    const state = {
      definitions: { [definition.definitionId]: first.record },
      holdings: {},
    };
    const duplicate = decideProductRegistration(state, {
      definition,
      registrantId: 'a',
      registeredAt: 11,
      isPublic: false,
      audit: { ok: true },
    });
    expect(duplicate.status).toBe('duplicate');
    const cyclic = {
      ...definition,
      lineage: { parentDefinitionIds: ['parent'] },
      depth: 3,
    };
    const parent = {
      ...cyclic,
      definitionId: 'pd:parent',
      lineage: { parentDefinitionIds: [cyclic.definitionId] },
    };
    const parents = { [definition.definitionId]: definition, 'pd:parent': parent };
    const report = auditProductDefinition(
      {
        ...cyclic,
        definitionId: productDefinitionIdFor({
          version: cyclic.version,
          method: cyclic.method,
          family: cyclic.family,
          parameters: cyclic.parameters,
          depth: cyclic.depth,
          lineage: cyclic.lineage,
        }),
      },
      space,
      { maxDepth: 2, parents: parents },
    );
    expect(report.ok).toBe(false);
  });

  test('a recipe keeps its amounts: every portion holds its share, whatever the batch count', () => {
    const mix = methods.find((entry) => entry.family === 'mix')!;
    const of = (commodity: string, quantity: number) => ({
      commodity,
      quantity,
      coordinates: space.points.find((point) => point.definitionId === commodity)!.coordinates,
    });
    const compose = (...ingredients: ReturnType<typeof of>[]) =>
      composeRecipe({
        method: mix,
        ingredients,
        fuels: [],
        dimensions: space.dimensions,
        goIntoFood: ['水'],
      });
    const foodIn = (ingredients: readonly ReturnType<typeof of>[]) =>
      ingredients.reduce((sum, one) => sum + one.quantity * one.coordinates['nutrition']!, 0);
    for (const amounts of [
      [1, 0.4],
      [2.5, 0.7],
      [0.3, 0.7],
      [0.3, 0.2],
    ] as const) {
      const ingredients = [of('大米', amounts[0]), of('豆腐', amounts[1])];
      const recipe = compose(...ingredients);
      expect(recipe.ok).toBe(true);
      if (!recipe.ok) continue;
      expect(auditMethodSpec(recipe.method, space).findings).toEqual([]);
      for (const [times, hiddenParameter] of [
        [1, 0],
        [7, 0],
        [1, 1],
        [1, -0.8],
      ] as const) {
        const made = evaluateTransformation({
          ...witness(mix),
          spec: recipe.method,
          batches: ingredients.map((one) => ({
            slotId: one.commodity,
            quantity: one.quantity * times,
            batch: {
              batchId: one.commodity,
              definitionId: one.commodity,
              ownerId: 'actor',
              quantity: one.quantity * times,
              coordinates: one.coordinates,
              provenanceDepth: 1,
            },
          })),
          batchesToMake: times,
          environment: { hiddenParameter },
        });
        if (!made.ok) throw new Error(made.reason);
        const total = made.output.quantity * made.output.coordinates['nutrition']!;
        if (amounts[0] + amounts[1] < 1) expect(made.output.quantity).toBeLessThan(times);
        else expect(Number.isInteger(made.output.quantity)).toBe(true);
        expect(total).toBeLessThanOrEqual(times * foodIn(ingredients) + 1e-6);
        if (hiddenParameter === 0) expect(total).toBeCloseTo(times * foodIn(ingredients), 4);
        else if (hiddenParameter < 0) expect(total).toBeLessThan(foodIn(ingredients));
      }
    }
    // Water thins it and adds none; what is no ingredient stays out; nothing else goes with food.
    const boiled = compose(of('大米', 1), of('水', 1), of('电', 0.5), of('包装耗材', 0.3));
    expect(boiled).toMatchObject({
      leftOut: ['包装耗材', '电'],
      method: {
        inputs: [{ slotId: '大米' }, { slotId: '水' }],
        outputQuantity: { unitsPerBatch: 2 },
      },
    });
    expect(compose(of('大米', 1), of('砖', 1))).toMatchObject({
      reason: { code: 'recipe:inedible', facts: { commodities: ['砖'] } },
    });
  });
});
