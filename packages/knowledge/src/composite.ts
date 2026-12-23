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
