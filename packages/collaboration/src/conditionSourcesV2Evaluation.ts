/**
 * `condition-sources-v2` evaluation (RFC W2b §4 D10).
 *
 * The closed source set cites committed facts, attestations, cases, published statistics
 * and the party's or author's own registration. A statistics cell that is suppressed, unavailable
 * or missing never satisfies a condition. A registry or signature source owned by anyone else is
 * refused. There is no rating, mean, vital sign, observer metric or code-made score: a port that
 * offers a derived value is refused rather than trusted.
 */
import {
  assertConditionSourceV2,
  CONDITION_SOURCE_KINDS_V2,
  type ConditionSourceV2,
  type ConditionSourceKindV2,
} from './conditionSourcesV2';
import type { ConditionScalar } from './conditionModel';

export type ConditionV2Operator = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';

export type ConditionV2 = {
  readonly source: ConditionSourceV2;
  readonly op: ConditionV2Operator;
  readonly value: ConditionScalar;
};

/** What a fact, attestation, case, statistics cell or own record resolves to. */
export type ConditionV2Port = {
  /** `undefined` means the fact does not exist; a synthetic value is refused by the caller. */
  readonly resolveFact: (refId: string) => ConditionScalar | undefined;
  readonly resolveAttestation: (
    attestationId: string,
  ) => { readonly revoked: boolean; readonly polarity: string } | undefined;
  /** An agreements-v1 case's status (`open`, `ruled`, `withdrawn`). */
  readonly resolveCase: (caseId: string) => string | undefined;
  readonly readStatistics: (
    seriesId: string,
    cellId: string | undefined,
  ) => { readonly available: boolean; readonly suppressed: boolean; readonly value?: number };
  readonly resolveOwnRecord: (
    kind: 'own-registry' | 'own-signature',
    ownerId: string,
  ) => ConditionScalar | undefined;
};

export type ConditionV2Evidence = {
  readonly index: number;
  readonly kind: ConditionSourceKindV2;
  readonly value: ConditionScalar;
  readonly matched: boolean;
};

export type ConditionV2Evaluation =
  | {
      readonly accepted: true;
      readonly matched: boolean;
      readonly evidence: readonly ConditionV2Evidence[];
    }
  | { readonly accepted: false; readonly reason: string };

function readSource(
  source: ConditionSourceV2,
  conditionOwner: string | undefined,
  port: ConditionV2Port,
):
  | { readonly accepted: true; readonly value: ConditionScalar | undefined }
  | { readonly accepted: false; readonly reason: string } {
  switch (source.kind) {
    case 'clock':
      return { accepted: true, value: source.at };
    case 'self-fact':
      return {
        accepted: true,
        value: source.refId === undefined ? undefined : port.resolveFact(source.refId),
      };
    case 'common-account-balance':
      return {
        accepted: true,
        value: source.refId === undefined ? undefined : port.resolveFact(source.refId),
      };
    case 'resolution':
      return {
        accepted: true,
        value: source.refId === undefined ? undefined : port.resolveFact(source.refId),
      };
    case 'committed-fact':
      return {
        accepted: true,
        value: source.refId === undefined ? undefined : port.resolveFact(source.refId),
      };
    case 'attestation': {
      if (source.refId === undefined) return { accepted: false, reason: 'attestation-ref-missing' };
      const attestation = port.resolveAttestation(source.refId);
      if (attestation === undefined) return { accepted: true, value: undefined };
      return { accepted: true, value: attestation.revoked ? 'revoked' : attestation.polarity };
    }
    case 'case':
      return {
        accepted: true,
        value: source.refId === undefined ? undefined : port.resolveCase(source.refId),
      };
    case 'statistics': {
      if (source.seriesId === undefined)
        return { accepted: false, reason: 'statistics-series-missing' };
      const cell = port.readStatistics(source.seriesId, source.cellId);
      if (!cell.available || cell.suppressed || cell.value === undefined)
        return { accepted: true, value: undefined };
      return { accepted: true, value: cell.value };
    }
    case 'own-registry':
    case 'own-signature': {
      if (source.ownerId === undefined)
        return { accepted: false, reason: 'own-source-owner-missing' };
      if (conditionOwner !== undefined && source.ownerId !== conditionOwner)
        return { accepted: false, reason: 'third-party-registry' };
      return { accepted: true, value: port.resolveOwnRecord(source.kind, source.ownerId) };
    }
    default:
      return { accepted: false, reason: 'synthetic-score-source' };
  }
}

function compare(left: ConditionScalar, op: ConditionV2Operator, right: ConditionScalar): boolean {
  if (op === 'eq') return left === right;
  if (op === 'ne') return left !== right;
  if (typeof left !== 'number' || typeof right !== 'number') return false;
  if (op === 'lt') return left < right;
  if (op === 'lte') return left <= right;
  if (op === 'gt') return left > right;
  return left >= right;
}

/**
 * Evaluate the conditions against committed facts only. A missing or suppressed source makes its
 * clause unsatisfied; it never coerces a value and never creates a score.
 */
export function evaluateConditionSourcesV2(input: {
  readonly conditions: readonly ConditionV2[];
  readonly port: ConditionV2Port;
  readonly ownerId?: string;
  readonly allowedKinds?: readonly ConditionSourceKindV2[];
}): ConditionV2Evaluation {
  const allowed = input.allowedKinds ?? CONDITION_SOURCE_KINDS_V2;
  const evidence: ConditionV2Evidence[] = [];
  for (const [index, condition] of input.conditions.entries()) {
    try {
      assertConditionSourceV2(condition.source, allowed);
    } catch (error) {
      return { accepted: false, reason: error instanceof Error ? error.message : 'invalid-source' };
    }
    const read = readSource(condition.source, input.ownerId, input.port);
    if (!read.accepted) return read;
    if (read.value === undefined) {
      evidence.push({ index, kind: condition.source.kind, value: false, matched: false });
      continue;
    }
    evidence.push({
      index,
      kind: condition.source.kind,
      value: read.value,
      matched: compare(read.value, condition.op, condition.value),
    });
  }
  return { accepted: true, matched: evidence.every((entry) => entry.matched), evidence };
}
