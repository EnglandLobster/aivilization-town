/**
 * Industry S2 wave facts: makings by recipes of one's own and product definition registrations.
 *
 * The start of a making carries the whole physical experiment (method snapshot, real batches,
 * parameters, tools, deterministic hidden parameter and the evaluator's result); replay re-evaluates
 * it and rejects a tampered journal. Its end carries what came of it. A product registration carries the frozen definition; its display
 * name is a label kept beside the record and never part of the content-addressed id.
 */
import type {
  MethodEvaluationBatch,
  MethodEvaluationEnvironment,
  MethodEvaluationOutcome,
  MethodEvaluationSuccess,
  MethodEvaluationTool,
  MethodFamily,
  MethodSpec,
  ProductDefinition,
  ProductDefinitionRecord,
  UseDimension,
} from '@aivilization/industry';

export const RECIPE_MAKING_VERSION = 'recipe-making-v1' as const;
export const PRODUCT_DEFINITION_EVENT_VERSION = 'product-definition-event-v1' as const;

export type RecipeMakingStartedPayload = {
  readonly version: typeof RECIPE_MAKING_VERSION;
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
  /** The trade the maker's time counts as practice in; absent: none the town knows. */
  readonly trade?: string;
  readonly batchesToMake: number;
  readonly inputBatches: readonly MethodEvaluationBatch[];
  readonly tools: readonly MethodEvaluationTool[];
  readonly environment?: MethodEvaluationEnvironment;
  readonly dimensions: readonly UseDimension[];
  readonly evaluation: MethodEvaluationSuccess;
  /** Made again by a recipe already registered; absent when it was tried out. */
  readonly repeated?: true;
  readonly at: number;
};

/** The work is over: what is made enters the stock, what was not used goes back into it. */
export type RecipeMakingEndedPayload = {
  readonly version: typeof RECIPE_MAKING_VERSION;
  readonly trialId: string;
  readonly actorId: string;
  readonly ownerId: string;
  readonly ownerKind: 'agent' | 'enterprise';
  readonly methodId: string;
  readonly madeOf: readonly string[];
  readonly definitionId: string;
  readonly displayName: string;
  readonly repeated?: true;
  /** `done`, or why it was put down before that. */
  readonly reason: 'done' | 'stopped' | 'worn-out' | 'gone';
  /** How the batches made came out; absent when none was. */
  readonly outcome?: MethodEvaluationOutcome;
  readonly batches: number;
  readonly ofBatches: number;
  readonly made: Readonly<Record<string, number>>;
  readonly returned: Readonly<Record<string, number>>;
  readonly at: number;
};

export type ProductDefinitionRegisteredPayload = {
  readonly version: typeof PRODUCT_DEFINITION_EVENT_VERSION;
  readonly record: ProductDefinitionRecord;
  readonly at: number;
};

export type ProductDefinitionLabelChangedPayload = {
  readonly version: typeof PRODUCT_DEFINITION_EVENT_VERSION;
  readonly definitionId: string;
  readonly displayName: string;
  readonly description?: string;
  readonly isPublic: boolean;
  readonly by: string;
  readonly at: number;
};

export const INDUSTRY_EVENT_TYPES = [
  'RecipeMakingStarted',
  'RecipeMakingEnded',
  'ProductDefinitionRegistered',
  'ProductDefinitionLabelChanged',
] as const;
export type IndustryEventType = (typeof INDUSTRY_EVENT_TYPES)[number];

export type IndustryEventPayloadByType = {
  readonly RecipeMakingStarted: RecipeMakingStartedPayload;
  readonly RecipeMakingEnded: RecipeMakingEndedPayload;
  readonly ProductDefinitionRegistered: ProductDefinitionRegisteredPayload;
  readonly ProductDefinitionLabelChanged: ProductDefinitionLabelChangedPayload;
};

export type ProductDefinitionSnapshot = ProductDefinition;
