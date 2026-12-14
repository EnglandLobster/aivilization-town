import { describe, expect, test } from 'vitest';
import { G2_INDUSTRY_TERMS } from '@aivilization/content/countyTown2024G2';
import {
  assertProductDefinition,
  auditMethodSpec,
  auditProductDefinition,
  createProductDefinition,
  decideProductRegistration,
  emptyProductRegistry,
  evaluateTransformation,
  methodParameterDefaults,
  productDefinitionIdFor,
  suggestTrials,
  transformationEvaluator,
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

function round(value: number): number {
  return Math.round(value * 1e6) / 1e6;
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
    const first = transformationEvaluator.evaluate(input);
    const second = transformationEvaluator.evaluate(input);
    expect(second).toEqual(first);
    const failed = transformationEvaluator.evaluate({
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
      audit: { ok: true },
    });
    expect(first.status).toBe('registered');
    if (first.status !== 'registered') return;
    const state = {
      definitions: { [definition.definitionId]: first.record },
      holdings: {},
      refusals: {},
    };
    const duplicate = decideProductRegistration(state, {
      definition,
      registrantId: 'a',
      registeredAt: 11,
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

  test('menu suggestion lists a startable method from own stock, tools and demand', () => {
    const rice = space.points.find((point) => point.definitionId === '稻谷')!;
    const toolPoint = space.points.find((point) => point.definitionId === '工具')!;
    const batch: BatchProfile = {
      batchId: 'inv:actor:稻谷',
      definitionId: '稻谷',
      ownerId: 'actor',
      quantity: 5,
      coordinates: rice.coordinates,
      provenanceDepth: 1,
    };
    const suggestions = suggestTrials({
      actorId: 'actor',
      space,
      methods,
      inventories: [{ source: 'own-inventory', ownerId: 'actor', batches: [batch] }],
      tools: [
        {
          batchId: 'inv:actor:工具',
          definitionId: '工具',
          capabilities: Object.fromEntries(
            Object.entries(toolPoint.coordinates).filter(([id]) => id.startsWith('cap.')),
          ),
          durability: 0.8,
          ownerId: 'actor',
        },
      ],
      sites: [
        {
          siteId: 'place-work',
          facilityKind: 'workplace',
          locationId: 'place-work',
          usable: true,
          slots: 1,
        },
      ],
      openDemandCalls: [],
      acquaintanceOffers: [],
      materialPricesCents: { 稻谷: 120, 工具: 2_000 },
      workerProficiency: 0.5,
      now: 100,
    });
    expect(suggestions.length).toBeGreaterThan(0);
    const suggestion = suggestions[0]!;
    expect(suggestion.inputs.every((input) => input.batches.length > 0)).toBe(true);
    expect(suggestion.predictedProfile.length).toBeGreaterThan(0);
    expect(suggestion.estimatedWorkMs).toBeGreaterThan(0);
    expect(suggestion.estimatedMaterialCostCents).toBeGreaterThan(0);
    expect(suggestion.title).toContain('试做');
    expect(suggestion.defaultParameters).toEqual(
      methodParameterDefaults(methods.find((method) => method.methodId === suggestion.methodId)!),
    );
    void round;
  });
});
