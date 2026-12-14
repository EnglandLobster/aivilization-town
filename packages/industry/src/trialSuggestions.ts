/**
 * The "try one of these now" menu contract (review point 2).
 *
 * Small models must not assemble method parameters from scratch. A pure provider receives only
 * committed facts already scoped for one actor/enterprise — inventory batches, tools, usable sites,
 * nearby open demand calls and what acquaintances are selling — and returns a short ranked/filtered
 * list of concrete trial suggestions. Each suggestion states what to use, the predicted outcome
 * range, estimated work and material cost. Starting one needs only the suggestion id and a name;
 * parameter tweaks are optional. S0 freezes this interface; no provider is wired yet.
 */
import type { BatchProfile, Requirement, UseSpaceTerms } from './useSpace';
import type { MethodFamily, MethodParameterSpec, MethodSpec } from './transformation';

export const TRIAL_SUGGESTION_VERSION = 'trial-suggestion-v1' as const;
export type TrialSuggestionVersion = typeof TRIAL_SUGGESTION_VERSION;

export type TrialSuggestionEvidenceKind =
  | 'own-inventory'
  | 'enterprise-inventory'
  | 'tool'
  | 'site'
  | 'open-demand-call'
  | 'acquaintance-offer';

export type TrialSuggestionEvidence = {
  readonly kind: TrialSuggestionEvidenceKind;
  /** Committed fact or record id: batch id, tool batch id, site id, demand/offer id or actor id. */
  readonly refId: string;
  readonly note?: string;
};

export type TrialSuggestedInput = {
  readonly slotId: string;
  readonly requirement: Requirement;
  /** Concrete batches the provider matched; at least one when the suggestion is startable. */
  readonly batches: readonly {
    readonly batchId: string;
    readonly definitionId: string;
    readonly quantity: number;
    readonly source: 'own-inventory' | 'enterprise-inventory';
  }[];
};

export type TrialSuggestedTool = {
  readonly dimensionId: string;
  readonly minCapability: number;
  readonly candidates: readonly {
    readonly batchId: string;
    readonly capability: number;
    readonly remainingDurability: number;
  }[];
};

export type PredictedAttributeRange = {
  readonly dimensionId: string;
  readonly min: number;
  readonly max: number;
};

export type TrialSuggestion = {
  readonly version: typeof TRIAL_SUGGESTION_VERSION;
  /** Stable handle local to this query snapshot; `start` takes this id and a name. */
  readonly suggestionId: string;
  /** Human-readable candidate label derived from the method/inputs (not a committed name). */
  readonly title: string;
  /** "用什么做": method snapshot id/version, input slots with real batches, tools and site. */
  readonly methodId: string;
  readonly methodVersion: string;
  readonly family: MethodFamily;
  readonly inputs: readonly TrialSuggestedInput[];
  readonly tools: readonly TrialSuggestedTool[];
  readonly siteId?: string;
  /** "做出来大概是什么样": bounded predicted profile interval per output dimension. */
  readonly predictedProfile: readonly PredictedAttributeRange[];
  /** "要多少工时": estimated work in simulation milliseconds. */
  readonly estimatedWorkMs: number;
  /** "要多少料钱": estimated material cost in cents at the facts available to the provider. */
  readonly estimatedMaterialCostCents: number;
  /** Why this suggestion is useful / who is already asking or selling nearby. */
  readonly evidence: readonly TrialSuggestionEvidence[];
  /** Optional open demand call this suggestion can serve. */
  readonly demandCallId?: string;
  /** Human-readable demand line supplied for the brief, e.g. "李四要在下周前买 2 吨…". */
  readonly demandCallBrief?: string;
  /** Optional acquaintance/offer facts that motivated a substitution. */
  readonly sourceOfferId?: string;
  /** Defaults are already filled; these are optional tweaks, never required to start. */
  readonly defaultParameters: Readonly<Record<string, number>>;
  readonly adjustableParameters: readonly MethodParameterSpec[];
};

export type TrialSuggestionInventory = {
  readonly source: 'own-inventory' | 'enterprise-inventory';
  readonly ownerId: string;
  readonly enterpriseId?: string;
  readonly batches: readonly BatchProfile[];
};

export type TrialSuggestionToolFact = {
  readonly batchId: string;
  readonly definitionId: string;
  readonly capabilities: Readonly<Record<string, number>>;
  readonly durability: number;
  readonly ownerId: string;
  readonly enterpriseId?: string;
};

export type TrialSuggestionSiteFact = {
  readonly siteId: string;
  readonly facilityKind: string;
  readonly locationId?: string;
  readonly usable: boolean;
  readonly slots?: number;
  readonly areaSqm?: number;
  readonly seasons?: readonly string[];
  /** Remaining natural stock for extract methods at this site, when the caller knows it. */
  readonly naturalStockAvailable?: number;
};

/** A nearby open demand summarized for trial suggestions; the complete record is in commerce. */
export type TrialSuggestionDemandFact = {
  readonly demandCallId: string;
  readonly publisherId: string;
  readonly publisherName?: string;
  readonly locationId: string;
  readonly deadline: number;
  readonly requirement: Requirement;
  readonly quantity: number;
  readonly maxBudgetCents?: number;
  /** A ready human sentence if the caller already rendered one; otherwise the provider may format. */
  readonly briefLine?: string;
};

/** What an acquaintance or nearby seller is offering: a concrete source of input batches. */
export type TrialSuggestionOfferFact = {
  readonly offerId: string;
  readonly sellerId: string;
  readonly definitionId: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
  readonly locationId?: string;
  readonly coordinates?: Readonly<Record<string, number>>;
  readonly sellerIsAcquaintance?: boolean;
};

export type TrialSuggestionQuery = {
  readonly actorId: string;
  readonly enterpriseId?: string;
  readonly space: UseSpaceTerms;
  /** Seed and registered method templates the actor may try. */
  readonly methods: readonly MethodSpec[];
  /** Actor's own batches and (when present) their enterprise's batches. */
  readonly inventories: readonly TrialSuggestionInventory[];
  readonly tools: readonly TrialSuggestionToolFact[];
  readonly sites: readonly TrialSuggestionSiteFact[];
  readonly openDemandCalls: readonly TrialSuggestionDemandFact[];
  readonly acquaintanceOffers: readonly TrialSuggestionOfferFact[];
  /** Committed market/offer prices per definition, cents per unit, for the material estimate. */
  readonly materialPricesCents?: Readonly<Record<string, number>>;
  /** Worker proficiency in [0, 1] from committed facts; defaults to the general midpoint. */
  readonly workerProficiency?: number;
  readonly now: number;
  /** Optional bound on results; defaults to the definition's affordance cap when omitted. */
  readonly maxSuggestions?: number;
};

/**
 * Starting from a suggestion requires only the suggestion id and the chosen name; description and
 * parameter tweaks are optional. `suggestionId` is resolved against the same fresh query snapshot
 * by the caller, never trusted as physics.
 */
export type TrialSuggestionStartRequest = {
  readonly suggestionId: string;
  readonly displayName: string;
  readonly description?: string;
  readonly parameters?: Readonly<Record<string, number>>;
};

/**
 * Pure suggestion port. It receives facts as arguments and returns deterministic suggestions; it
 * reads no clock, randomness, environment or I/O. The menu/provider adapter owns turning the
 * chosen suggestion into a normal trial command.
 */
export interface TrialSuggestionProvider {
  suggest(query: TrialSuggestionQuery): readonly TrialSuggestion[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFinite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-trial-suggestion:<detail>`. */
export function assertTrialSuggestion(suggestion: TrialSuggestion): void {
  if (!isRecord(suggestion)) throw new Error('invalid-trial-suggestion:shape');
  if (suggestion.version !== TRIAL_SUGGESTION_VERSION)
    throw new Error(`invalid-trial-suggestion:version:${String(suggestion.version)}`);
  for (const [field, value] of [
    ['suggestion', suggestion.suggestionId],
    ['title', suggestion.title],
    ['method', suggestion.methodId],
    ['method-version', suggestion.methodVersion],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-trial-suggestion:${field}`);
  if (suggestion.siteId !== undefined && !isName(suggestion.siteId))
    throw new Error('invalid-trial-suggestion:site');
  if (!Array.isArray(suggestion.inputs) || suggestion.inputs.length === 0)
    throw new Error('invalid-trial-suggestion:inputs');
  for (const input of suggestion.inputs) {
    if (!isRecord(input) || !isName(input.slotId))
      throw new Error('invalid-trial-suggestion:input');
    if (!Array.isArray(input.batches) || input.batches.length === 0)
      throw new Error(`invalid-trial-suggestion:input:batches:${input.slotId}`);
    for (const batch of input.batches) {
      if (!isRecord(batch) || !isName(batch.batchId) || !isName(batch.definitionId))
        throw new Error('invalid-trial-suggestion:batch');
      if (!isFinite(batch.quantity) || batch.quantity <= 0)
        throw new Error('invalid-trial-suggestion:batch-quantity');
      if (batch.source !== 'own-inventory' && batch.source !== 'enterprise-inventory')
        throw new Error('invalid-trial-suggestion:batch-source');
    }
  }
  if (!Array.isArray(suggestion.predictedProfile) || suggestion.predictedProfile.length === 0)
    throw new Error('invalid-trial-suggestion:profile');
  for (const range of suggestion.predictedProfile) {
    if (!isRecord(range) || !isName(range.dimensionId))
      throw new Error('invalid-trial-suggestion:profile-dimension');
    if (!isFinite(range.min) || !isFinite(range.max) || range.max < range.min)
      throw new Error(`invalid-trial-suggestion:profile-range:${range.dimensionId}`);
  }
  if (!isFinite(suggestion.estimatedWorkMs) || suggestion.estimatedWorkMs < 0)
    throw new Error('invalid-trial-suggestion:work');
  if (!isFinite(suggestion.estimatedMaterialCostCents) || suggestion.estimatedMaterialCostCents < 0)
    throw new Error('invalid-trial-suggestion:cost');
  if (!Array.isArray(suggestion.evidence) || suggestion.evidence.length === 0)
    throw new Error('invalid-trial-suggestion:evidence');
  for (const item of suggestion.evidence) {
    if (!isRecord(item) || !isName(item.refId))
      throw new Error('invalid-trial-suggestion:evidence-item');
    if (
      ![
        'own-inventory',
        'enterprise-inventory',
        'tool',
        'site',
        'open-demand-call',
        'acquaintance-offer',
      ].includes(String(item.kind))
    )
      throw new Error('invalid-trial-suggestion:evidence-kind');
  }
  if (!isRecord(suggestion.defaultParameters))
    throw new Error('invalid-trial-suggestion:default-parameters');
  for (const [parameterId, value] of Object.entries(suggestion.defaultParameters)) {
    if (!isName(parameterId) || !isFinite(value))
      throw new Error('invalid-trial-suggestion:default-parameter');
  }
  if (!Array.isArray(suggestion.adjustableParameters))
    throw new Error('invalid-trial-suggestion:adjustable-parameters');
}

/** Throws `invalid-trial-suggestion-start:<detail>`. */
export function assertTrialSuggestionStartRequest(request: TrialSuggestionStartRequest): void {
  if (!isRecord(request)) throw new Error('invalid-trial-suggestion-start:shape');
  if (!isName(request.suggestionId)) throw new Error('invalid-trial-suggestion-start:suggestion');
  if (!isName(request.displayName)) throw new Error('invalid-trial-suggestion-start:name');
  if (request.displayName.length > 60)
    throw new Error('invalid-trial-suggestion-start:name-too-long');
  if (request.description !== undefined && typeof request.description !== 'string')
    throw new Error('invalid-trial-suggestion-start:description');
  if (request.parameters !== undefined) {
    if (!isRecord(request.parameters)) throw new Error('invalid-trial-suggestion-start:parameters');
    for (const [id, value] of Object.entries(request.parameters))
      if (!isName(id) || !isFinite(value))
        throw new Error('invalid-trial-suggestion-start:parameter');
  }
}

/** Throws `invalid-trial-suggestion-query:<detail>`. */
export function assertTrialSuggestionQuery(query: TrialSuggestionQuery): void {
  if (!isRecord(query)) throw new Error('invalid-trial-suggestion-query:shape');
  if (!isName(query.actorId)) throw new Error('invalid-trial-suggestion-query:actor');
  if (!isTime(query.now)) throw new Error('invalid-trial-suggestion-query:now');
  if (query.maxSuggestions !== undefined) {
    if (!Number.isSafeInteger(query.maxSuggestions) || query.maxSuggestions < 1)
      throw new Error('invalid-trial-suggestion-query:max');
  }
  for (const [field, value] of [
    ['methods', query.methods],
    ['inventories', query.inventories],
    ['tools', query.tools],
    ['sites', query.sites],
    ['openDemandCalls', query.openDemandCalls],
    ['acquaintanceOffers', query.acquaintanceOffers],
  ] as const)
    if (!Array.isArray(value)) throw new Error(`invalid-trial-suggestion-query:${field}`);
  if (!isRecord(query.space)) throw new Error('invalid-trial-suggestion-query:space');
}
