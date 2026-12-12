/**
 * money-cents-v1: the world's one unit of account is the integer cent (分).
 *
 * Every balance, treasury, money supply, double-entry amount, AMM currency reserve, price and wage
 * a town definition carries is a safe integer number of cents. Yuan (元) exist only at display
 * boundaries: the resident's tools (`human-units-v1`), the paper metrics' read side, the
 * observatory and the web.
 *
 * ROUNDING. Whenever arithmetic yields a fraction of a cent, exactly one of these rules applies,
 * and money is never created or destroyed by it, because every movement is one balanced
 * transaction of one integer amount:
 * 1. A derived amount (an amount times a rate, a price times a fractional quantity, a cost per
 *    second times seconds) rounds half to even to the cent: `roundCents`. Unbiased over many
 *    settlements, so neither side of a market systematically gains the half cents.
 * 2. A total split among several parties (shares, distributions, pro-rata payouts) is allocated by
 *    largest remainder, `allocateCents`: the parts are integers that sum exactly to the total.
 * 3. Where a mechanism must not let one side gain from rounding, its direction is part of the
 *    mechanism and is named where it applies: the AMM rounds against the trader (a buy's cost up,
 *    a sell's proceeds down), so its invariant never decreases; a borrower's interest charge rounds
 *    up (`simpleInterestCents`); a cap or a holding (what one can pay, a share one may draw) rounds
 *    down (`floorCents`), so nobody pays more than they hold.
 */
export const MONEY_UNIT = 'money-cents-v1' as const;
export type MoneyUnit = typeof MONEY_UNIT;

/** Whether `value` is a whole number of cents (any sign) within the safe-integer range. */
export const isCents = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value);

/** Throws unless `value` is a whole number of cents. */
export function assertCents(value: number, name: string): number {
  if (!isCents(value))
    throw new Error(`${name} must be a whole number of cents, got ${String(value)}`);
  return value;
}

/**
 * Rule 1: a derived amount to the cent, half to even. Values within 1e-9 of a half are treated as
 * that half, so `0.1 * 25` (2.5000000000000004 in binary) rounds like the 2.5 it means.
 */
export function roundCents(value: number): number {
  if (!Number.isFinite(value)) throw new Error(`cannot round ${value} to cents`);
  const floor = Math.floor(value);
  const fraction = value - floor;
  if (Math.abs(fraction - 0.5) <= 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

/** Rule 3, downward: a cap or holding to the cent (tolerates binary noise just below a whole). */
export function floorCents(value: number): number {
  if (!Number.isFinite(value)) throw new Error(`cannot floor ${value} to cents`);
  return Math.floor(value + 1e-9);
}

/** Rule 3, upward: a charge that must not round in the payer's favor. */
export function ceilCents(value: number): number {
  if (!Number.isFinite(value)) throw new Error(`cannot ceil ${value} to cents`);
  return Math.ceil(value - 1e-9);
}

/**
 * Rule 2: splits `totalCents` in proportion to `weights` (non-negative, not all zero). Each part is
 * the floor of its exact share; the cents left over go one each to the largest fractional parts
 * (ties to the earlier weight). The parts sum to `totalCents` exactly.
 */
export function allocateCents(totalCents: number, weights: readonly number[]): number[] {
  assertCents(totalCents, 'allocated total');
  const sum = weights.reduce((acc, weight) => {
    if (!Number.isFinite(weight) || weight < 0) throw new Error('allocation weights must be >= 0');
    return acc + weight;
  }, 0);
  if (weights.length === 0 || sum <= 0) {
    if (totalCents === 0) return weights.map(() => 0);
    throw new Error('cannot allocate cents over zero weights');
  }
  const sign = totalCents < 0 ? -1 : 1;
  const total = Math.abs(totalCents);
  const exact = weights.map((weight) => (total * weight) / sum);
  const parts = exact.map((share) => Math.floor(share));
  let left = total - parts.reduce((acc, part) => acc + part, 0);
  const order = exact
    .map((share, index) => ({ index, fraction: share - Math.floor(share) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) parts[order[k]!.index]! += 1;
  return parts.map((part) => sign * part);
}

/**
 * Display boundary only: cents as yuan (a number with at most two decimals). Never feed the result
 * back into the world; residents' input is read back with `human-units-v1`.
 */
export const yuanForDisplay = (cents: number): number => cents / 100;

/**
 * Display boundary only: cents written as yuan for a sentence a person reads ("4.33", "250",
 * "12.5"), as the world's own memories and refusals word amounts.
 */
export const formatYuan = (cents: number): string => String(cents / 100);
