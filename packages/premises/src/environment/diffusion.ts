/**
 * `field-diffusion-v1`: bounded linear diffusion over place links (RFC W3 §4 D12).
 *
 * A field no longer stays only at its own place: on each day every edge moves a share of the
 * difference, scaled by the definition's coefficient and distance. The founding gate DF1 requires
 * every node's outgoing coefficient sum to stay below one, so the map is stable and diffusion only
 * redistributes a source; it never amplifies it. A whole day settled in segments equals one
 * settlement byte for byte.
 *
 * Wave 0 freezes the edges, the gate and structural validators only.
 */

export const FIELD_DIFFUSION_VERSION = 'field-diffusion-v1' as const;
export type FieldDiffusionVersion = typeof FIELD_DIFFUSION_VERSION;

export type DiffusionEdge = {
  readonly fromLocationId: string;
  readonly toLocationId: string;
  /** Share of the difference moved along this edge per settlement, in (0, 1). */
  readonly coefficient: number;
  readonly distanceM: number;
};

export type FieldDiffusionTerms = {
  readonly version: typeof FIELD_DIFFUSION_VERSION;
  readonly edges: readonly DiffusionEdge[];
  /** The definition may cap the number of hops one settlement propagates. */
  readonly maximumHops: number;
};

/** The founding audit rule id for the stability gate. */
export const FIELD_DIFFUSION_GATE = 'DF1' as const;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-field-diffusion-terms:<detail>`; DF1 must hold. */
export function assertFieldDiffusionTerms(terms: FieldDiffusionTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-field-diffusion:shape');
  if (terms.version !== FIELD_DIFFUSION_VERSION) throw new Error('invalid-field-diffusion:version');
  if (!Number.isSafeInteger(terms.maximumHops) || terms.maximumHops < 1)
    throw new Error('invalid-field-diffusion:hops');
  if (!isArrayOf<DiffusionEdge>(terms.edges) || terms.edges.length === 0)
    throw new Error('invalid-field-diffusion:edges');
  const outgoing = new Map<string, number>();
  for (const edge of terms.edges) {
    if (!isName(edge.fromLocationId) || !isName(edge.toLocationId))
      throw new Error('invalid-field-diffusion:edge-identity');
    if (edge.fromLocationId === edge.toLocationId)
      throw new Error('invalid-field-diffusion:self-edge');
    if (
      typeof edge.coefficient !== 'number' ||
      !Number.isFinite(edge.coefficient) ||
      edge.coefficient <= 0 ||
      edge.coefficient >= 1
    )
      throw new Error('invalid-field-diffusion:coefficient');
    if (
      typeof edge.distanceM !== 'number' ||
      !Number.isFinite(edge.distanceM) ||
      edge.distanceM <= 0
    )
      throw new Error('invalid-field-diffusion:distance');
    outgoing.set(edge.fromLocationId, (outgoing.get(edge.fromLocationId) ?? 0) + edge.coefficient);
  }
  for (const [locationId, sum] of outgoing)
    if (sum >= 1) throw new Error(`invalid-field-diffusion:df1:${locationId}`);
}
