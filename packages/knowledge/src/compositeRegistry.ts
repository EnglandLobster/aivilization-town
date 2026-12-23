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
