/**
 * Industry S2 wave facts: transformation trials and product definition registrations.
 *
 * A trial fact carries the whole physical experiment (method snapshot, real batches, parameters,
 * tools, deterministic hidden parameter and the evaluator's result); replay re-evaluates it and
 * rejects a tampered journal. A product registration carries the frozen definition; its display
 * name is a label kept beside the record and never part of the content-addressed id.
 */
import type {
  MethodEvaluationBatch,
  MethodEvaluationEnvironment,
  MethodEvaluationSuccess,
  MethodEvaluationTool,
  MethodFamily,
  MethodSpec,
  ProductDefinition,
  ProductDefinitionRecord,
  UseDimension,
} from '@aivilization/industry';

export const TRANSFORMATION_TRIAL_VERSION = 'transformation-trial-v1' as const;
export const PRODUCT_DEFINITION_EVENT_VERSION = 'product-definition-event-v1' as const;

export type TransformationTrialCommittedPayload = {
  readonly version: typeof TRANSFORMATION_TRIAL_VERSION;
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
  readonly workerProficiency: number;
  readonly batchesToMake: number;
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly MethodEvaluationTool[];
  readonly environment?: MethodEvaluationEnvironment;
  readonly dimensions: readonly UseDimension[];
  readonly evaluation: MethodEvaluationSuccess;
  readonly at: number;
};

export type ProductDefinitionRegisteredPayload = {
  readonly version: typeof PRODUCT_DEFINITION_EVENT_VERSION;
  readonly record: ProductDefinitionRecord;
  readonly at: number;
};

export type ProductDefinitionRegistrationRefusedPayload = {
  readonly version: typeof PRODUCT_DEFINITION_EVENT_VERSION;
  readonly definitionId: string;
  readonly registrantId: string;
  readonly reason: string;
  readonly at: number;
};

export type ProductDefinitionLabelChangedPayload = {
  readonly version: typeof PRODUCT_DEFINITION_EVENT_VERSION;
  readonly definitionId: string;
  readonly displayName: string;
  readonly description?: string;
  readonly by: string;
  readonly at: number;
};

export const INDUSTRY_EVENT_TYPES = [
  'TransformationTrialCommitted',
  'ProductDefinitionRegistered',
  'ProductDefinitionRegistrationRefused',
  'ProductDefinitionLabelChanged',
] as const;
export type IndustryEventType = (typeof INDUSTRY_EVENT_TYPES)[number];

export type IndustryEventPayloadByType = {
  readonly TransformationTrialCommitted: TransformationTrialCommittedPayload;
  readonly ProductDefinitionRegistered: ProductDefinitionRegisteredPayload;
  readonly ProductDefinitionRegistrationRefused: ProductDefinitionRegistrationRefusedPayload;
  readonly ProductDefinitionLabelChanged: ProductDefinitionLabelChangedPayload;
};

export type ProductDefinitionSnapshot = ProductDefinition;
