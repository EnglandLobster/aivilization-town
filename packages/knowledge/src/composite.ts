/**
 * `composite-invention-v1`: cross-family combination of registered artifacts (RFC W3 §4 D9).
 *
 * A composite process takes at least two registered intermediate artifacts from at least two
 * different product families. Output attributes come only from the definition's combination law
 * (never from text). Before registration `world` re-checks T1/T2; founding adds T11 (every reachable
 * combination's external input cost is at least its hedonic value) and T12 (attributes are bounded
 * and recursive depth is capped). The artifact is a new content-addressed specification.
 *
 * Wave 0 freezes the specification shape, the two audit rule ids and structural validators only.
 */

export const COMPOSITE_INVENTION_VERSION = 'composite-invention-v1' as const;
export type CompositeInventionVersion = typeof COMPOSITE_INVENTION_VERSION;

/** The two founding audit rules a cross-family combination adds. */
export const COMPOSITE_AUDIT_RULE_IDS = ['T11', 'T12'] as const;
export type CompositeAuditRuleId = (typeof COMPOSITE_AUDIT_RULE_IDS)[number];

/** One registered parent artifact, with the product family it belongs to. */
export type CompositeParent = {
  readonly artifactId: string;
  readonly productFamily: string;
};

/** The specification a composite process produces and registers. */
export type CompositeInventionSpec = {
  readonly version: typeof COMPOSITE_INVENTION_VERSION;
  readonly specificationId: string;
  readonly parents: readonly CompositeParent[];
  readonly outputCommodity: string;
  /** The cross-family combination law the output attributes are evaluated from. */
  readonly lawId: string;
  /** The produce-and-register process this specification came from. */
  readonly processId: string;
  readonly registeredAt?: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-composite-invention:<detail>`; parents must span at least two families. */
export function assertCompositeInventionSpec(spec: CompositeInventionSpec): void {
  if (!isRecord(spec)) throw new Error('invalid-composite-invention:shape');
  if (spec.version !== COMPOSITE_INVENTION_VERSION)
    throw new Error('invalid-composite-invention:version');
  if (!isName(spec.specificationId)) throw new Error('invalid-composite-invention:id');
  if (!isArrayOf<CompositeParent>(spec.parents) || spec.parents.length < 2)
    throw new Error('invalid-composite-invention:parents');
  const familyByArtifact = new Map<string, string>();
  for (const parent of spec.parents) {
    if (!isRecord(parent) || !isName(parent.artifactId) || !isName(parent.productFamily))
      throw new Error('invalid-composite-invention:parent');
    const known = familyByArtifact.get(parent.artifactId);
    if (known !== undefined && known !== parent.productFamily)
      throw new Error('invalid-composite-invention:parent-family-conflict');
    familyByArtifact.set(parent.artifactId, parent.productFamily);
  }
  if (new Set(familyByArtifact.values()).size < 2)
    throw new Error('invalid-composite-invention:family-count');
  if (!isName(spec.outputCommodity) || !isName(spec.lawId) || !isName(spec.processId))
    throw new Error('invalid-composite-invention:output');
  if (spec.registeredAt !== undefined && !isTime(spec.registeredAt))
    throw new Error('invalid-composite-invention:registered-at');
}
