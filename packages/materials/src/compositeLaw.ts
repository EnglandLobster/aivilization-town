/**
 * `composite-invention-v1`: the cross-family combination law (RFC W3 §4 D9).
 *
 * A composite step mixes the per-unit readings of at least two registered parent artifacts from at
 * least two product families. The law is a closed conservation-and-mixing rule:
 *
 * - units are conserved: the output quantity is the sum of the parent quantities;
 * - an extensive dimension is conserved: the output total equals the input total;
 * - an intensive dimension is the quantity-weighted mean of the inputs, pulled toward the
 *   dimension floor by `depthReturnFactor ^ depth`, so every extra level of recursion returns less
 *   and no attribute can be stacked above its bound (T12);
 * - the recursive depth is one more than the deepest parent and is capped by the definition.
 *
 * Text never enters the law: a label or a commodity name has no effect on any coordinate. Pure: no
 * clock, randomness or I/O.
 */
import type { AttributeDimension } from '@aivilization/economy';

export const COMPOSITE_LAW_ID = 'composite-mix-v1' as const;

/** One parent's committed per-unit reading as the law consumes it. */
export type CompositeLawParent = {
  readonly artifactId: string;
  readonly productFamily: string;
  /** 0 for a recipe variant (or a root), the parent's own composite depth otherwise. */
  readonly depth: number;
  readonly quantity: number;
  readonly coordinates: Readonly<Record<string, number>>;
  /** The external input cost of one unit of the parent, in money. */
  readonly unitInputCost: number;
};

export type CompositeLawSettings = {
  readonly dimensions: readonly AttributeDimension[];
  readonly depthReturnFactor: number;
  readonly maximumRecursiveDepth: number;
};

export type CompositeLawEvaluation = {
  readonly lawId: typeof COMPOSITE_LAW_ID;
  readonly depth: number;
  readonly outputQuantity: number;
  /** Per-unit output coordinates on every declared dimension. */
  readonly coordinates: Readonly<Record<string, number>>;
  /** The money the parents cost from outside: the T11 cost side. */
  readonly externalInputCost: number;
};

export type CompositeLawResult =
  | { readonly ok: true; readonly evaluation: CompositeLawEvaluation }
  | { readonly ok: false; readonly ruleId: 'T2' | 'T12'; readonly reason: string };

const EPSILON = 1e-9;

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** Rounds a coordinate to a stable 1e-9 grid so a replay compares byte-identical numbers. */
const stable = (value: number): number => Math.round(value * 1e9) / 1e9;

/**
 * Evaluates one composite step. Refusals name the rule that failed: `T2` for a malformed or
 * non-conserving input (fewer than two families, an unknown coordinate, a non-positive quantity),
 * `T12` for a depth above the cap.
 */
export function evaluateCompositeLaw(
  parents: readonly CompositeLawParent[],
  settings: CompositeLawSettings,
): CompositeLawResult {
  if (parents.length < 2) return { ok: false, ruleId: 'T2', reason: 'parents-below-two' };
  const families = new Set<string>();
  for (const parent of parents) {
    if (!isName(parent.artifactId) || !isName(parent.productFamily))
      return { ok: false, ruleId: 'T2', reason: 'parent-identity' };
    if (!isFiniteNumber(parent.quantity) || parent.quantity <= 0)
      return { ok: false, ruleId: 'T2', reason: 'parent-quantity' };
    if (!Number.isSafeInteger(parent.depth) || parent.depth < 0)
      return { ok: false, ruleId: 'T2', reason: 'parent-depth' };
    if (!isFiniteNumber(parent.unitInputCost) || parent.unitInputCost < 0)
      return { ok: false, ruleId: 'T2', reason: 'parent-cost' };
    families.add(parent.productFamily);
  }
  if (families.size < 2) return { ok: false, ruleId: 'T2', reason: 'same-family-parents' };
  if (
    !isFiniteNumber(settings.depthReturnFactor) ||
    settings.depthReturnFactor <= 0 ||
    settings.depthReturnFactor > 1
  )
    return { ok: false, ruleId: 'T12', reason: 'return-factor' };
  const depth = 1 + Math.max(...parents.map((parent) => parent.depth));
  if (depth > settings.maximumRecursiveDepth)
    return { ok: false, ruleId: 'T12', reason: `depth-above-cap:${depth}` };
  const outputQuantity = parents.reduce((sum, parent) => sum + parent.quantity, 0);
  const shrink = settings.depthReturnFactor ** depth;
  const coordinates: Record<string, number> = {};
  for (const dimension of settings.dimensions) {
    let total = 0;
    for (const parent of parents) {
      const value = parent.coordinates[dimension.id] ?? dimension.min;
      if (
        !isFiniteNumber(value) ||
        value < dimension.min - EPSILON ||
        value > dimension.max + EPSILON
      )
        return { ok: false, ruleId: 'T2', reason: `parent-coordinate:${dimension.id}` };
      total += value * parent.quantity;
    }
    if (dimension.kind === 'extensive') {
      const perUnit = total / outputQuantity;
      if (perUnit > dimension.max + EPSILON)
        return { ok: false, ruleId: 'T2', reason: `extensive-above-bound:${dimension.id}` };
      coordinates[dimension.id] = stable(perUnit);
    } else {
      const mean = total / outputQuantity;
      coordinates[dimension.id] = stable(dimension.min + (mean - dimension.min) * shrink);
    }
  }
  const externalInputCost = stable(
    parents.reduce((sum, parent) => sum + parent.unitInputCost * parent.quantity, 0),
  );
  return {
    ok: true,
    evaluation: { lawId: COMPOSITE_LAW_ID, depth, outputQuantity, coordinates, externalInputCost },
  };
}

/**
 * The T2 witness for a committed evaluation: the extensive totals equal the inputs and every
 * coordinate lies inside its dimension. A replay or an audit re-checks it; it decides nothing.
 */
export function compositeLawConserves(
  parents: readonly CompositeLawParent[],
  evaluation: CompositeLawEvaluation,
  dimensions: readonly AttributeDimension[],
): { readonly ok: true } | { readonly ok: false; readonly detail: string } {
  const quantity = parents.reduce((sum, parent) => sum + parent.quantity, 0);
  if (Math.abs(quantity - evaluation.outputQuantity) > EPSILON)
    return { ok: false, detail: 'units-not-conserved' };
  for (const dimension of dimensions) {
    const value = evaluation.coordinates[dimension.id];
    if (value === undefined || value < dimension.min - EPSILON || value > dimension.max + EPSILON)
      return { ok: false, detail: `out-of-bounds:${dimension.id}` };
    if (dimension.kind !== 'extensive') continue;
    const input = parents.reduce(
      (sum, parent) => sum + (parent.coordinates[dimension.id] ?? dimension.min) * parent.quantity,
      0,
    );
    if (Math.abs(input - value * evaluation.outputQuantity) > 1e-6)
      return { ok: false, detail: `extensive-not-conserved:${dimension.id}` };
  }
  return { ok: true };
}
