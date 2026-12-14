/**
 * Definition audit for `transformation-law-v1` and `product-registry-v1`.
 *
 * The old T1 external-price test asked whether a product could be cheaper than frozen reference
 * inputs; that froze out every real improvement. This audit checks physical and process
 * invariants instead: extensive conservation across all streams, bounded intensive verdicts,
 * paid upgrades, real work/energy/tool cost, depth and acyclic lineage. A failed audit is a
 * refusal fact; it never charges or changes stock.
 */
import {
  assertMethodSpec,
  methodFitsUseSpace,
  type MethodEvaluationBatch,
  type MethodSpec,
  type MethodEvaluationTool,
} from './transformation';
import {
  assertProductDefinition,
  productDefinitionIdFor,
  type ProductDefinition,
} from './productDefinition';
import { matchesRequirement, type BatchProfile, type UseSpaceTerms } from './useSpace';
import { evaluateTransformation } from './evaluator';

const EPSILON = 1e-6;

export type AuditFinding = {
  readonly code: string;
  readonly detail: string;
};

export type MethodAuditReport = {
  readonly ok: boolean;
  readonly methodId: string;
  readonly findings: readonly AuditFinding[];
};

export type ProductAuditReport = {
  readonly ok: boolean;
  readonly definitionId: string;
  readonly findings: readonly AuditFinding[];
};

function witnessBatch(
  point: { readonly definitionId: string; readonly coordinates: Readonly<Record<string, number>> },
  requirement: {
    readonly quantity: number;
    readonly constraints: readonly { readonly dimensionId: string; readonly min: number }[];
  },
  index: number,
): BatchProfile {
  const needed = Math.max(requirement.quantity, 1);
  return {
    batchId: `audit:${index}:${point.definitionId}`,
    definitionId: point.definitionId,
    ownerId: 'audit',
    quantity: needed,
    coordinates: point.coordinates,
    provenanceDepth: 1,
  };
}

function witnessesFor(
  spec: MethodSpec,
  space: UseSpaceTerms,
): readonly MethodEvaluationBatch[] | undefined {
  const result: MethodEvaluationBatch[] = [];
  for (const slot of spec.inputs) {
    const candidates = space.points
      .filter((point) =>
        matchesRequirement(slot.requirement, {
          batchId: 'probe',
          definitionId: point.definitionId,
          ownerId: 'audit',
          quantity: slot.requirement.quantity,
          coordinates: point.coordinates,
          provenanceDepth: 1,
        }),
      )
      .sort((left, right) => left.definitionId.localeCompare(right.definitionId, 'en'));
    const point = candidates[0];
    if (point === undefined) return undefined;
    const batch = witnessBatch(point, slot.requirement, result.length);
    result.push({ slotId: slot.slotId, batch, quantity: Math.max(slot.requirement.quantity, 1) });
  }
  return result;
}

export function auditMethodSpec(
  spec: MethodSpec,
  space: UseSpaceTerms,
  options: { readonly maxDepth?: number } = {},
): MethodAuditReport {
  const findings: AuditFinding[] = [];
  const methodId = typeof spec?.methodId === 'string' ? spec.methodId : 'unknown';
  const add = (code: string, detail: string) => findings.push({ code, detail });
  try {
    assertMethodSpec(spec);
  } catch (error) {
    add('spec-invalid', error instanceof Error ? error.message : String(error));
    return { ok: false, methodId, findings };
  }
  if (!methodFitsUseSpace(spec, space)) add('use-space-mismatch', 'dimension-or-capability');
  const dimensionMap = new Map(space.dimensions.map((dimension) => [dimension.id, dimension]));
  for (const slot of spec.inputs)
    for (const constraint of slot.requirement.constraints)
      if (!dimensionMap.has(constraint.dimensionId))
        add('unknown-input-dimension', `${slot.slotId}:${constraint.dimensionId}`);
  for (const rule of spec.profileRules)
    if (!dimensionMap.has(rule.dimensionId)) add('unknown-output-dimension', rule.dimensionId);
  for (const byproduct of spec.byproducts)
    for (const rule of byproduct.profileRules)
      if (!dimensionMap.has(rule.dimensionId))
        add('unknown-byproduct-dimension', `${byproduct.byproductId}:${rule.dimensionId}`);
  if (findings.length > 0) return { ok: false, methodId, findings };

  const witness = witnessesFor(spec, space);
  if (witness === undefined) {
    add('no-witness-inputs', 'no use-space point satisfies an input slot');
    return { ok: false, methodId, findings };
  }
  const tools: MethodEvaluationTool[] = spec.toolRules.map((rule, index) => ({
    batchId: `audit-tool-${index}`,
    capabilities: { [rule.dimensionId]: 1 },
    durability: 1,
  }));
  const parameterSettings: Record<string, number>[] = [
    Object.fromEntries(spec.parameters.map((parameter) => [parameter.id, parameter.defaultValue])),
    Object.fromEntries(spec.parameters.map((parameter) => [parameter.id, parameter.min])),
    Object.fromEntries(spec.parameters.map((parameter) => [parameter.id, parameter.max])),
  ];
  const hiddenValues = [0, 0.5, 1];
  for (const parameters of parameterSettings) {
    for (const hiddenParameter of hiddenValues) {
      const evaluated = evaluateTransformation({
        spec,
        space: { ...space, points: [] },
        batches: witness,
        parameters,
        workerProficiency: 0.5,
        tools,
        batchesToMake: 1,
        environment: {
          hiddenParameter,
          ...(spec.capacityRequirement.areaSqm === undefined
            ? {}
            : { areaUnits: spec.capacityRequirement.areaSqm * 2 }),
          ...(spec.capacityRequirement.seasons === undefined
            ? {}
            : { seasons: [...spec.capacityRequirement.seasons] }),
          ...(spec.family === 'extract' ? { naturalStockAvailable: 10_000 } : {}),
        },
      });
      if (!evaluated.ok) {
        add('evaluation-refused', `${evaluated.reason}`);
        continue;
      }
      if (!(evaluated.workMs >= spec.workRule.minWorkMs))
        add('work-below-minimum', `${evaluated.workMs}`);
      if (evaluated.outcome === 'failed') continue;
      const inputTotals: Record<string, number> = {};
      const inputMax: Record<string, number> = {};
      for (const consumed of evaluated.consumed) {
        const source = witness.find(
          (entry) =>
            entry.batch.batchId === consumed.batchId &&
            entry.batch.definitionId === consumed.definitionId,
        )?.batch;
        if (source === undefined) continue;
        for (const dimension of space.dimensions) {
          const value = source.coordinates[dimension.id] ?? 0;
          inputTotals[dimension.id] = (inputTotals[dimension.id] ?? 0) + consumed.quantity * value;
          inputMax[dimension.id] = Math.max(inputMax[dimension.id] ?? 0, value);
        }
      }
      const outputCoordinates = evaluated.output.coordinates;
      for (const dimension of space.dimensions) {
        const value = outputCoordinates[dimension.id] ?? 0;
        if (!Number.isFinite(value)) add('output-not-finite', dimension.id);
        if (value < dimension.min - EPSILON || value > dimension.max + EPSILON)
          add('output-out-of-bounds', `${dimension.id}:${value}`);
        if (dimension.kind === 'intensive') {
          const maxInput = inputMax[dimension.id] ?? 0;
          if (value > maxInput + EPSILON) {
            const paidUpgrade =
              (spec.family === 'heat' && spec.energyRule !== undefined) ||
              ((spec.family === 'refine' || spec.family === 'cut') &&
                (spec.energyRule !== undefined || spec.toolRules.length > 0)) ||
              spec.family === 'assemble';
            if (!paidUpgrade) add('intensive-amplified', `${dimension.id}:${maxInput}->${value}`);
          }
        }
      }
      for (const byproduct of evaluated.byproducts) {
        for (const dimension of space.dimensions) {
          const value = byproduct.coordinates[dimension.id] ?? 0;
          if (!Number.isFinite(value))
            add('byproduct-not-finite', `${byproduct.byproductId}:${dimension.id}`);
          if (value < dimension.min - EPSILON || value > dimension.max + EPSILON)
            add('byproduct-out-of-bounds', `${byproduct.byproductId}:${dimension.id}`);
        }
      }
      for (const dimension of space.dimensions) {
        if (dimension.kind !== 'extensive') continue;
        const inputTotal = inputTotals[dimension.id] ?? 0;
        const outputTotal =
          evaluated.output.quantity * (outputCoordinates[dimension.id] ?? 0) +
          evaluated.byproducts.reduce(
            (sum, byproduct) =>
              sum + byproduct.quantity * (byproduct.coordinates[dimension.id] ?? 0),
            0,
          );
        let allowance = 0;
        if (spec.family === 'grow') allowance = evaluated.environmentUsed?.areaUnits ?? 0;
        else if (spec.family === 'extract')
          allowance = evaluated.environmentUsed?.naturalStock ?? 0;
        if (outputTotal > inputTotal + allowance + 1e-5)
          add('extensive-created', `${dimension.id}:${inputTotal}->${outputTotal}`);
      }
    }
  }
  if (options.maxDepth !== undefined && options.maxDepth < 1)
    add('max-depth-invalid', String(options.maxDepth));
  return { ok: findings.length === 0, methodId, findings };
}

export function auditProductDefinition(
  definition: ProductDefinition,
  space: UseSpaceTerms,
  options: {
    readonly maxDepth?: number;
    readonly parents?: Readonly<Record<string, ProductDefinition>>;
  } = {},
): ProductAuditReport {
  const findings: AuditFinding[] = [];
  const definitionId = definition?.definitionId ?? 'unknown';
  const add = (code: string, detail: string) => findings.push({ code, detail });
  try {
    assertProductDefinition(definition);
  } catch (error) {
    add('definition-invalid', error instanceof Error ? error.message : String(error));
    return { ok: false, definitionId, findings };
  }
  const expected = productDefinitionIdFor({
    version: definition.version,
    method: definition.method,
    family: definition.family,
    parameters: definition.parameters,
    depth: definition.depth,
    lineage: definition.lineage,
  });
  if (definition.definitionId !== expected) add('id-mismatch', expected);
  const methodReport = auditMethodSpec(definition.method, space, options);
  if (!methodReport.ok)
    for (const finding of methodReport.findings) add(`method:${finding.code}`, finding.detail);
  if (options.maxDepth !== undefined && definition.depth > options.maxDepth)
    add('depth-exceeded', `${definition.depth}>${options.maxDepth}`);
  const parents = options.parents;
  if (parents !== undefined) {
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const visit = (id: string, path: readonly string[]): void => {
      if (id === definition.definitionId) {
        add('lineage-cycle', [...path, id].join('->'));
        return;
      }
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        add('lineage-cycle', [...path, id].join('->'));
        return;
      }
      visiting.add(id);
      const parent = parents[id];
      if (parent !== undefined)
        for (const next of parent.lineage.parentDefinitionIds) visit(next, [...path, id]);
      visiting.delete(id);
      visited.add(id);
    };
    const seedIds = new Set(space.points.map((point) => point.definitionId));
    for (const parentId of definition.lineage.parentDefinitionIds) {
      if (parentId === definition.definitionId) add('lineage-self', parentId);
      else if (parents[parentId] === undefined) {
        if (!seedIds.has(parentId)) add('lineage-unknown-parent', parentId);
      } else visit(parentId, [definition.definitionId]);
    }
  }
  return { ok: findings.length === 0, definitionId, findings };
}

export function auditMethodCatalog(
  methods: readonly MethodSpec[],
  space: UseSpaceTerms,
): readonly MethodAuditReport[] {
  return methods.map((method) => auditMethodSpec(method, space));
}
