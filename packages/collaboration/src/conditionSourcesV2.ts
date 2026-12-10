/**
 * `condition-sources-v2`: a condition may cite facts and nothing else (RFC W2b §4 D10).
 *
 * v1 stays exactly as it is. v2 widens the closed source set with committed facts, attestations,
 * adjudications and published statistics, and narrows registry/signature sources to the party's or
 * author's own record. The set has no rating, mean, vital sign, observer metric or code-made score.
 *
 * Types, version constants and structural validators only.
 */

export const CONDITION_SOURCES_V2_VERSION = 'condition-sources-v2' as const;
export type ConditionSourcesV2Version = typeof CONDITION_SOURCES_V2_VERSION;

/** The complete closed set; any other `kind` is rejected by construction and by the validator. */
export const CONDITION_SOURCE_KINDS_V2 = [
  'clock',
  'self-fact',
  'common-account-balance',
  'resolution',
  'committed-fact',
  'attestation',
  'adjudication',
  'statistics',
  'own-registry',
  'own-signature',
] as const;
export type ConditionSourceKindV2 = (typeof CONDITION_SOURCE_KINDS_V2)[number];

export type ConditionSourceV2 = {
  readonly version: typeof CONDITION_SOURCES_V2_VERSION;
  readonly kind: ConditionSourceKindV2;
  /** A fact, attestation, adjudication or release id the source resolves. */
  readonly refId?: string;
  /** A statistics series or cell id; suppressed cells never satisfy a condition. */
  readonly seriesId?: string;
  readonly cellId?: string;
  /** The party or author whose own record a registry source reads. */
  readonly ownerId?: string;
  readonly at?: number;
};

export type ConditionSourcesV2Terms = {
  readonly version: typeof CONDITION_SOURCES_V2_VERSION;
  readonly allowedKinds: readonly ConditionSourceKindV2[];
  /** Suppressed statistics never satisfy a condition; W2b freezes the rule as a boolean. */
  readonly suppressedStatisticsUnsatisfied: true;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const has = (kind: ConditionSourceKindV2, allowed: readonly ConditionSourceKindV2[]): boolean =>
  allowed.includes(kind);

/** Throws `invalid-condition-source-v2:<detail>`. */
export function assertConditionSourceV2(
  source: ConditionSourceV2,
  allowed: readonly ConditionSourceKindV2[] = CONDITION_SOURCE_KINDS_V2,
): void {
  if (!isRecord(source)) throw new Error('invalid-condition-source-v2:shape');
  if (source.version !== CONDITION_SOURCES_V2_VERSION)
    throw new Error('invalid-condition-source-v2:version');
  if (!(CONDITION_SOURCE_KINDS_V2 as readonly string[]).includes(source.kind))
    throw new Error('invalid-condition-source-v2:kind');
  if (!has(source.kind, allowed)) throw new Error('invalid-condition-source-v2:not-allowed');
  if (source.refId !== undefined && !isName(source.refId))
    throw new Error('invalid-condition-source-v2:ref');
  if (source.seriesId !== undefined && !isName(source.seriesId))
    throw new Error('invalid-condition-source-v2:series');
  if (source.cellId !== undefined && !isName(source.cellId))
    throw new Error('invalid-condition-source-v2:cell');
  if (source.ownerId !== undefined && !isName(source.ownerId))
    throw new Error('invalid-condition-source-v2:owner');
  if (source.at !== undefined && (!Number.isSafeInteger(source.at) || source.at < 0))
    throw new Error('invalid-condition-source-v2:at');
  if (source.kind === 'statistics' && !isName(source.seriesId))
    throw new Error('invalid-condition-source-v2:statistics-series');
}

/** Throws `invalid-condition-sources-v2-terms:<detail>`. */
export function assertConditionSourcesV2Terms(terms: ConditionSourcesV2Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-condition-sources-v2-terms:shape');
  if (terms.version !== CONDITION_SOURCES_V2_VERSION)
    throw new Error('invalid-condition-sources-v2-terms:version');
  if (!isArrayOf(terms.allowedKinds) || terms.allowedKinds.length === 0)
    throw new Error('invalid-condition-sources-v2-terms:kinds');
  for (const kind of terms.allowedKinds)
    if (!(CONDITION_SOURCE_KINDS_V2 as readonly string[]).includes(kind))
      throw new Error(`invalid-condition-sources-v2-terms:kind:${String(kind)}`);
  if (terms.suppressedStatisticsUnsatisfied !== true)
    throw new Error('invalid-condition-sources-v2-terms:suppression');
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
