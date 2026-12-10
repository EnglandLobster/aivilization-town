/**
 * `restrictive-covenants-v1`: voluntarily agreed restrictions (RFC W3 §4 D8).
 *
 * A covenant is a clause two parties consent to, never a code gate. A non-compete must name its
 * scope (an occupation tag, district or product family, or a combination), a term no longer than
 * the definition's ceiling and a monthly compensation no lower than the definition's floor. A
 * breach is physically possible and leaves facts; only an adjudication or a court may grant relief.
 *
 * Wave 0 freezes types, the closed set of covenant kinds and structural validators only.
 */

export const RESTRICTIVE_COVENANTS_VERSION = 'restrictive-covenants-v1' as const;
export type RestrictiveCovenantsVersion = typeof RESTRICTIVE_COVENANTS_VERSION;

/** The five voluntary restrictions a contract may carry. */
export const RESTRICTIVE_COVENANT_KINDS = [
  'non-compete',
  'confidentiality',
  'exclusivity',
  'non-solicitation',
  'transfer-restriction',
] as const;
export type RestrictiveCovenantKind = (typeof RESTRICTIVE_COVENANT_KINDS)[number];

/** The scope a non-compete or non-solicitation must name; at least one dimension. */
export type CovenantScope = {
  readonly occupationTags?: readonly string[];
  readonly districtIds?: readonly string[];
  readonly productFamilies?: readonly string[];
};

/** One agreed restriction. `compensationPerMonth` is required for a non-compete. */
export type RestrictiveCovenant = {
  readonly version: typeof RESTRICTIVE_COVENANTS_VERSION;
  readonly covenantId: string;
  readonly kind: RestrictiveCovenantKind;
  readonly partyIds: readonly [string, string];
  readonly scope?: CovenantScope;
  /** The artifact a confidentiality clause binds, or the right a transfer restriction binds. */
  readonly subjectId?: string;
  readonly termMs: number;
  readonly compensationPerMonth?: number;
  readonly agreedAt: number;
};

/** A definition's ceilings and floors for the covenant family. */
export type RestrictiveCovenantTerms = {
  readonly version: typeof RESTRICTIVE_COVENANTS_VERSION;
  readonly maximumTermMs: number;
  readonly minimumMonthlyCompensation: number;
  /** A non-compete is refused when it names none of these three scope dimensions. */
  readonly requireScopeForKinds: readonly RestrictiveCovenantKind[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isNames = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.length > 0 && value.every(isName);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function hasScope(scope: CovenantScope | undefined): boolean {
  return (
    scope !== undefined &&
    ((scope.occupationTags?.length ?? 0) > 0 ||
      (scope.districtIds?.length ?? 0) > 0 ||
      (scope.productFamilies?.length ?? 0) > 0)
  );
}

/** Throws `invalid-restrictive-covenant:<detail>`. */
export function assertRestrictiveCovenant(
  covenant: RestrictiveCovenant,
  terms?: RestrictiveCovenantTerms,
): void {
  if (!isRecord(covenant)) throw new Error('invalid-restrictive-covenant:shape');
  if (covenant.version !== RESTRICTIVE_COVENANTS_VERSION)
    throw new Error('invalid-restrictive-covenant:version');
  if (!isName(covenant.covenantId)) throw new Error('invalid-restrictive-covenant:id');
  if (!(RESTRICTIVE_COVENANT_KINDS as readonly string[]).includes(covenant.kind))
    throw new Error('invalid-restrictive-covenant:kind');
  if (
    !isArrayOf<string>(covenant.partyIds) ||
    covenant.partyIds.length !== 2 ||
    !covenant.partyIds.every(isName) ||
    covenant.partyIds[0] === covenant.partyIds[1]
  )
    throw new Error('invalid-restrictive-covenant:parties');
  if (!Number.isSafeInteger(covenant.termMs) || covenant.termMs <= 0)
    throw new Error('invalid-restrictive-covenant:term');
  if (!isTime(covenant.agreedAt)) throw new Error('invalid-restrictive-covenant:agreed-at');
  if (covenant.subjectId !== undefined && !isName(covenant.subjectId))
    throw new Error('invalid-restrictive-covenant:subject');
  if (covenant.scope !== undefined) {
    const scope = covenant.scope;
    if (!isRecord(scope)) throw new Error('invalid-restrictive-covenant:scope');
    for (const field of ['occupationTags', 'districtIds', 'productFamilies'] as const)
      if (scope[field] !== undefined && !isNames(scope[field]))
        throw new Error(`invalid-restrictive-covenant:scope:${field}`);
  }
  const needsScope = terms?.requireScopeForKinds ?? ['non-compete'];
  if (needsScope.includes(covenant.kind) && !hasScope(covenant.scope))
    throw new Error('invalid-restrictive-covenant:scope-required');
  if (covenant.kind === 'non-compete') {
    if (!isAmount(covenant.compensationPerMonth) || covenant.compensationPerMonth <= 0)
      throw new Error('invalid-restrictive-covenant:compensation');
  }
  if (terms !== undefined) {
    if (!Number.isSafeInteger(terms.maximumTermMs) || terms.maximumTermMs <= 0)
      throw new Error('invalid-restrictive-covenant:terms:maximum-term');
    if (covenant.termMs > terms.maximumTermMs)
      throw new Error('invalid-restrictive-covenant:term-above-cap');
    if (
      covenant.kind === 'non-compete' &&
      covenant.compensationPerMonth! < terms.minimumMonthlyCompensation
    )
      throw new Error('invalid-restrictive-covenant:compensation-below-floor');
  }
}

/** Throws `invalid-restrictive-covenant-terms:<detail>`. */
export function assertRestrictiveCovenantTerms(terms: RestrictiveCovenantTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-restrictive-covenant-terms:shape');
  if (terms.version !== RESTRICTIVE_COVENANTS_VERSION)
    throw new Error('invalid-restrictive-covenant-terms:version');
  if (!Number.isSafeInteger(terms.maximumTermMs) || terms.maximumTermMs <= 0)
    throw new Error('invalid-restrictive-covenant-terms:maximum-term');
  if (!isAmount(terms.minimumMonthlyCompensation))
    throw new Error('invalid-restrictive-covenant-terms:minimum-compensation');
  if (
    !isArrayOf<RestrictiveCovenantKind>(terms.requireScopeForKinds) ||
    !terms.requireScopeForKinds.every((kind) =>
      (RESTRICTIVE_COVENANT_KINDS as readonly string[]).includes(kind),
    )
  )
    throw new Error('invalid-restrictive-covenant-terms:scope-kinds');
}
