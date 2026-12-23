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

/** Rounds a coordinate to a stable 1e-9 grid so a replay compares byte-identical numbers. */
const stable = (value: number): number => Math.round(value * 1e9) / 1e9;
