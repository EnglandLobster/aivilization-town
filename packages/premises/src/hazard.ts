/**
 * `hazard-physics-v1`: the fire and work-injury hazard laws (RFC W2b §4 D5).
 *
 * A hazard rate is a bounded, piecewise-linear, monotone function of committed state (use, built
 * condition, neighbouring density, protection for fire; equipment state, skill tier and overtime
 * for work injury). The definition anchors the rates to a real frequency and declares finite
 * severity bands and any external shock a short script run may use.
 *
 * The rate reads only committed state and never a wall clock or a random draw; the draw itself is
 * derived by `world` from `sim-core` (definition seed, entity id, day/session). Types and
 * structural validation only.
 */

export const HAZARD_PHYSICS_VERSION = 'hazard-physics-v1' as const;
export type HazardPhysicsVersion = typeof HAZARD_PHYSICS_VERSION;

export const HAZARD_KINDS = ['fire', 'work-injury'] as const;
export type HazardKind = (typeof HAZARD_KINDS)[number];

/** Finite severity bands; a loss fact names the band that was drawn, never a continuous score. */
export const HAZARD_SEVERITY_BANDS = ['minor', 'moderate', 'severe', 'catastrophic'] as const;
export type HazardSeverityBand = (typeof HAZARD_SEVERITY_BANDS)[number];

export type HazardSeverityShare = {
  readonly band: HazardSeverityBand;
  readonly weightPpm: number;
};

/** One bounded hazard law. Rates are integer parts per million, monotone in every input. */
export type HazardRateSpec = {
  readonly version: typeof HAZARD_PHYSICS_VERSION;
  readonly kind: HazardKind;
  readonly baseRatePpm: number;
  readonly minRatePpm: number;
  readonly maxRatePpm: number;
  /** A higher built condition or equipment state never raises the rate. */
  readonly conditionWeightPpm: number;
  /** A denser neighbourhood or longer overtime never lowers the rate. */
  readonly exposureWeightPpm: number;
  /** More protection never raises the rate. */
  readonly protectionWeightPpm: number;
  readonly severity: readonly HazardSeverityShare[];
};

/** A definition-declared shock, used only by short runs; it never scales the physical law. */
export type ExternalShockDeclaration = {
  readonly version: typeof HAZARD_PHYSICS_VERSION;
  readonly shockId: string;
  readonly kind: HazardKind;
  readonly at: number;
  readonly affectedEntityIds: readonly string[];
  readonly severityBand: HazardSeverityBand;
  readonly source: string;
};

export type HazardPhysicsTerms = {
  readonly version: typeof HAZARD_PHYSICS_VERSION;
  readonly fire: HazardRateSpec;
  readonly workInjury: HazardRateSpec;
  readonly externalShocks: readonly ExternalShockDeclaration[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isPpm = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 1_000_000;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function assertRate(spec: HazardRateSpec): void {
  if (spec.version !== HAZARD_PHYSICS_VERSION) throw new Error('rate-version');
  if (!(HAZARD_KINDS as readonly string[]).includes(spec.kind)) throw new Error('rate-kind');
  if (!isPpm(spec.baseRatePpm) || !isPpm(spec.minRatePpm) || !isPpm(spec.maxRatePpm))
    throw new Error('rate-bounds');
  if (!(spec.minRatePpm <= spec.baseRatePpm && spec.baseRatePpm <= spec.maxRatePpm))
    throw new Error('rate-order');
  for (const [field, value] of [
    ['condition-weight', spec.conditionWeightPpm],
    ['exposure-weight', spec.exposureWeightPpm],
    ['protection-weight', spec.protectionWeightPpm],
  ] as const)
    if (!isPpm(value)) throw new Error(`rate-${field}`);
  if (!isArrayOf(spec.severity) || spec.severity.length === 0) throw new Error('rate-severity');
  let total = 0;
  const bands = new Set<string>();
  for (const share of spec.severity) {
    if (!(HAZARD_SEVERITY_BANDS as readonly string[]).includes(share.band))
      throw new Error(`rate-severity-band:${String(share.band)}`);
    if (bands.has(share.band)) throw new Error(`rate-severity-duplicate:${share.band}`);
    bands.add(share.band);
    if (!isPpm(share.weightPpm) || share.weightPpm === 0)
      throw new Error(`rate-severity-weight:${share.band}`);
    total += share.weightPpm;
  }
  if (total !== 1_000_000) throw new Error('rate-severity-total');
}

/** Throws `invalid-hazard-physics:<detail>`. */
export function assertHazardPhysicsTerms(terms: HazardPhysicsTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-hazard-physics:shape');
  if (terms.version !== HAZARD_PHYSICS_VERSION) throw new Error('invalid-hazard-physics:version');
  try {
    assertRate(terms.fire);
    assertRate(terms.workInjury);
  } catch (error) {
    throw new Error(
      `invalid-hazard-physics:${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isArrayOf(terms.externalShocks)) throw new Error('invalid-hazard-physics:shocks');
  const ids = new Set<string>();
  for (const shock of terms.externalShocks) {
    if (shock.version !== HAZARD_PHYSICS_VERSION)
      throw new Error('invalid-hazard-physics:shock-version');
    if (!isName(shock.shockId)) throw new Error('invalid-hazard-physics:shock-id');
    if (ids.has(shock.shockId))
      throw new Error(`invalid-hazard-physics:duplicate-shock:${shock.shockId}`);
    ids.add(shock.shockId);
    if (!(HAZARD_KINDS as readonly string[]).includes(shock.kind))
      throw new Error(`invalid-hazard-physics:shock-kind:${shock.shockId}`);
    if (!(HAZARD_SEVERITY_BANDS as readonly string[]).includes(shock.severityBand))
      throw new Error(`invalid-hazard-physics:shock-severity:${shock.shockId}`);
    if (!isTime(shock.at)) throw new Error(`invalid-hazard-physics:shock-at:${shock.shockId}`);
    if (!isArrayOf(shock.affectedEntityIds) || shock.affectedEntityIds.length === 0)
      throw new Error(`invalid-hazard-physics:shock-entities:${shock.shockId}`);
    if (!shock.affectedEntityIds.every(isName))
      throw new Error(`invalid-hazard-physics:shock-entity:${shock.shockId}`);
    if (!isName(shock.source))
      throw new Error(`invalid-hazard-physics:shock-source:${shock.shockId}`);
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
