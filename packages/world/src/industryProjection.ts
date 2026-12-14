/**
 * The optional industry projection slice: committed trials, physical product batches and the
 * content-addressed product registry. Absent on towns that never committed an industry fact, so
 * other towns' snapshots and bytes stay unchanged.
 */
import type {
  MethodEvaluationBatch,
  MethodEvaluationSuccess,
  MethodEvaluationTool,
  MethodFamily,
  MethodSpec,
  ProductRegistryState,
  UseDimension,
} from '@aivilization/industry';
import { emptyProductRegistry, holdsProductDefinition } from '@aivilization/industry';
import type { WorldProjection } from './projection';
import type { FactoryProjectionState } from './industryFactoryModel';

export type IndustryTrialRecord = {
  readonly trialId: string;
  readonly actorId: string;
  readonly ownerId: string;
  readonly ownerKind: 'agent' | 'enterprise';
  readonly method: MethodSpec;
  readonly methodId: string;
  readonly family: MethodFamily;
  readonly parameters: Readonly<Record<string, number>>;
  readonly definitionId: string;
  readonly displayName: string;
  readonly description?: string;
  readonly depth: number;
  readonly lineage: { readonly parentDefinitionIds: readonly string[] };
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly MethodEvaluationTool[];
  readonly dimensions?: readonly UseDimension[];
  readonly evaluation: MethodEvaluationSuccess;
  readonly outputBatchIds: readonly string[];
  readonly byproductBatchIds: readonly string[];
  readonly at: number;
  readonly registeredDefinitionId?: string;
};

export type IndustryBatchRecord = {
  readonly batchId: string;
  readonly definitionId: string;
  readonly ownerId: string;
  readonly ownerKind: 'agent' | 'enterprise' | 'escrow';
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly provenanceDepth: number;
  readonly producedAt: number;
  readonly trialId: string;
  readonly byproductId?: string;
  readonly displayName?: string;
  readonly methodId?: string;
  readonly family?: MethodFamily;
};

export type IndustryProjectionState = {
  readonly trials: Readonly<Record<string, IndustryTrialRecord>>;
  readonly batches: Readonly<Record<string, IndustryBatchRecord>>;
  readonly products: ProductRegistryState;
  readonly toolDurability: Readonly<Record<string, number>>;
  /** `factory-lines-v1` batch sessions; absent until the first firm line session is committed. */
  readonly factory?: FactoryProjectionState;
};

type WorldProjectionWithIndustry = WorldProjection & {
  readonly industry?: IndustryProjectionState;
};

export const emptyIndustryState = (): IndustryProjectionState => ({
  trials: {},
  batches: {},
  products: emptyProductRegistry(),
  toolDurability: {},
});

export function readIndustryProjection(
  projection: WorldProjection,
): IndustryProjectionState | undefined {
  return (projection as WorldProjectionWithIndustry).industry;
}

export function industryStateOf(projection: WorldProjection): IndustryProjectionState {
  return readIndustryProjection(projection) ?? emptyIndustryState();
}

export function writeIndustryProjection(
  projection: WorldProjection,
  state: IndustryProjectionState,
): WorldProjection {
  return { ...projection, industry: state } as WorldProjectionWithIndustry;
}

export function productHoldsBy(
  projection: WorldProjection,
  holderId: string,
  definitionId: string,
): boolean {
  return holdsProductDefinition(industryStateOf(projection).products, holderId, definitionId);
}

export function productRecordOf(projection: WorldProjection, definitionId: string) {
  return industryStateOf(projection).products.definitions[definitionId];
}

export function productTrialOf(projection: WorldProjection, trialId: string) {
  return industryStateOf(projection).trials[trialId];
}
