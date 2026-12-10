/**
 * `composite-invention-v1` aggregate: content-addressed cross-family composites (RFC W3 §4 D9).
 *
 * A registration is a pure decision over committed facts: at least two registered parents from at
 * least two product families, every parent held by the registrant, a content hash not seen before,
 * and the caller's runtime re-check (T2, T12, T11) already passed. A refusal names a stable reason
 * (and the failing audit rule where there is one) and moves no money, so a failed re-check can
 * never charge the registration fee.
 *
 * The content is the physics only: the parents, their quantities, the output commodity and the law.
 * A resident's label is kept beside the record and is never hashed, so renaming a composite cannot
 * make it new and naming it cannot change it.
 */
import { canonicalJsonDigest } from '@aivilization/sim-core';
import {
  COMPOSITE_INVENTION_VERSION,
  assertCompositeInventionSpec,
  type CompositeInventionSpec,
  type CompositeParent,
} from './composite';

export type CompositeAuditRuleRef = 'T1' | 'T2' | 'T11' | 'T12';

/** The law's committed reading the record keeps, so a replay and a later parent never re-decide. */
export type CompositeReading = {
  readonly depth: number;
  readonly outputQuantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
  readonly externalInputCost: number;
  readonly hedonicValue: number;
};

export type CompositeRecord = {
  readonly version: typeof COMPOSITE_INVENTION_VERSION;
  readonly spec: CompositeInventionSpec;
  readonly contentHash: string;
  readonly registrantId: string;
  readonly quantities: Readonly<Record<string, number>>;
  readonly reading: CompositeReading;
  /** Attributed text with no physical effect. */
  readonly label?: string;
};

export type CompositeRegistryState = {
  readonly records: Readonly<Record<string, CompositeRecord>>;
  readonly byContent: Readonly<Record<string, string>>;
  /** `${holderId}/${specificationId}` -> the fact that created the holding. */
  readonly holdings: Readonly<Record<string, string>>;
  readonly refusals: Readonly<
    Record<
      string,
      {
        readonly registrantId: string;
        readonly ruleId: CompositeAuditRuleRef;
        readonly reason: string;
        readonly at: number;
      }
    >
  >;
};

export const emptyCompositeRegistry = (): CompositeRegistryState => ({
  records: {},
  byContent: {},
  holdings: {},
  refusals: {},
});

export const compositeHoldingKey = (holderId: string, specificationId: string): string =>
  `${holderId}/${specificationId}`;

const compareText = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** The physics a composite is identified by; order of parents does not matter. */
export type CompositeContent = {
  readonly parents: readonly CompositeParent[];
  readonly quantities: Readonly<Record<string, number>>;
  readonly outputCommodity: string;
  readonly lawId: string;
};

export function compositeContentHash(content: CompositeContent): string {
  const parents = [...content.parents].sort((left, right) =>
    compareText(left.artifactId, right.artifactId),
  );
  return canonicalJsonDigest({
    version: COMPOSITE_INVENTION_VERSION,
    parents: parents.map((parent) => ({
      artifactId: parent.artifactId,
      productFamily: parent.productFamily,
      quantity: content.quantities[parent.artifactId] ?? 0,
    })),
    outputCommodity: content.outputCommodity,
    lawId: content.lawId,
  });
}

export function compositeSpecificationIdFor(content: CompositeContent): string {
  return `composite:${compositeContentHash(content)}`;
}

/** The re-check result the application layer computed through its executability port. */
export type CompositeReview =
  | { readonly ok: true; readonly reading: CompositeReading }
  | { readonly ok: false; readonly ruleId: CompositeAuditRuleRef; readonly reason: string };

export type CompositeRegistrationRequest = {
  readonly state: CompositeRegistryState;
  readonly registrantId: string;
  readonly content: CompositeContent;
  readonly processId: string;
  readonly at: number;
  /** True when the registrant holds the parent artifact (registrant, holder or licensee). */
  readonly holds: (artifactId: string) => boolean;
  /** True when the parent id names a registered artifact (variant or composite). */
  readonly isRegistered: (artifactId: string) => boolean;
  readonly review: (spec: CompositeInventionSpec) => CompositeReview;
  readonly label?: string;
};

export type CompositeRegistrationDecision =
  | { readonly status: 'registered'; readonly record: CompositeRecord }
  | {
      readonly status: 'review-refused';
      readonly specificationId: string;
      readonly ruleId: CompositeAuditRuleRef;
      readonly reason: string;
    }
  | { readonly status: 'refused'; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/**
 * Decides one registration. The structural refusals (`refused`) commit nothing; a failed runtime
 * re-check (`review-refused`) is a refusal fact the caller records without moving money.
 */
export function decideCompositeRegistration(
  request: CompositeRegistrationRequest,
): CompositeRegistrationDecision {
  const { content } = request;
  if (!isName(request.registrantId)) return { status: 'refused', reason: 'composite:registrant' };
  const rawParents: unknown = content.parents;
  if (!Array.isArray(rawParents) || content.parents.length < 2)
    return { status: 'refused', reason: 'composite:parents-below-two' };
  const seen = new Set<string>();
  for (const parent of content.parents) {
    if (!isName(parent.artifactId) || !isName(parent.productFamily))
      return { status: 'refused', reason: 'composite:parent' };
    if (seen.has(parent.artifactId)) return { status: 'refused', reason: 'composite:parent-twice' };
    seen.add(parent.artifactId);
    if (!request.isRegistered(parent.artifactId))
      return { status: 'refused', reason: `composite:parent-not-registered:${parent.artifactId}` };
    if (!request.holds(parent.artifactId))
      return { status: 'refused', reason: `composite:parent-not-held:${parent.artifactId}` };
    const quantity = content.quantities[parent.artifactId];
    if (typeof quantity !== 'number' || !Number.isFinite(quantity) || quantity <= 0)
      return { status: 'refused', reason: `composite:quantity:${parent.artifactId}` };
  }
  if (new Set(content.parents.map((parent) => parent.productFamily)).size < 2)
    return { status: 'refused', reason: 'composite:same-family-parents' };
  const contentHash = compositeContentHash(content);
  if (request.state.byContent[contentHash] !== undefined)
    return { status: 'refused', reason: 'composite:duplicate-content' };
  const spec: CompositeInventionSpec = {
    version: COMPOSITE_INVENTION_VERSION,
    specificationId: `composite:${contentHash}`,
    parents: [...content.parents].sort((left, right) =>
      compareText(left.artifactId, right.artifactId),
    ),
    outputCommodity: content.outputCommodity,
    lawId: content.lawId,
    processId: request.processId,
    registeredAt: request.at,
  };
  try {
    assertCompositeInventionSpec(spec);
  } catch (error) {
    return { status: 'refused', reason: error instanceof Error ? error.message : 'composite:spec' };
  }
  const review = request.review(spec);
  if (!review.ok)
    return {
      status: 'review-refused',
      specificationId: spec.specificationId,
      ruleId: review.ruleId,
      reason: review.reason,
    };
  return {
    status: 'registered',
    record: {
      version: COMPOSITE_INVENTION_VERSION,
      spec,
      contentHash,
      registrantId: request.registrantId,
      quantities: Object.fromEntries(
        spec.parents.map((parent) => [parent.artifactId, content.quantities[parent.artifactId]!]),
      ),
      reading: review.reading,
      ...(request.label === undefined ? {} : { label: request.label }),
    },
  };
}

/** Applies a committed registration: the record, its content index and the registrant's holding. */
export function withRegisteredComposite(
  state: CompositeRegistryState,
  record: CompositeRecord,
): CompositeRegistryState {
  assertCompositeInventionSpec(record.spec);
  const id = record.spec.specificationId;
  if (state.records[id] !== undefined) throw new Error(`composite-duplicate:${id}`);
  if (state.byContent[record.contentHash] !== undefined)
    throw new Error(`composite-duplicate-content:${record.contentHash}`);
  return {
    ...state,
    records: { ...state.records, [id]: record },
    byContent: { ...state.byContent, [record.contentHash]: id },
    holdings: { ...state.holdings, [compositeHoldingKey(record.registrantId, id)]: id },
  };
}

/** Applies a committed refusal; refusals are facts too and move nothing. */
export function withCompositeRefusal(
  state: CompositeRegistryState,
  refusal: {
    readonly specificationId: string;
    readonly registrantId: string;
    readonly ruleId: CompositeAuditRuleRef;
    readonly reason: string;
    readonly at: number;
  },
): CompositeRegistryState {
  return {
    ...state,
    refusals: {
      ...state.refusals,
      [`${refusal.specificationId}/${refusal.at}`]: {
        registrantId: refusal.registrantId,
        ruleId: refusal.ruleId,
        reason: refusal.reason,
        at: refusal.at,
      },
    },
  };
}

export function holdsComposite(
  state: CompositeRegistryState,
  holderId: string,
  specificationId: string,
): boolean {
  return state.holdings[compositeHoldingKey(holderId, specificationId)] !== undefined;
}
