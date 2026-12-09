/**
 * `balance-of-payments-v2` contract (W2a.1): two new boundary classes on top of the W1 identity.
 *
 * - `visitor-spending`: while a non-resident visitor spends inside the town, each purchase is an
 *   export of a service or good; the leftover balance never entered the town (RFC §4 D10).
 * - `transfer-schedule`: the definition's pension and transfer calendar, paid from an existing
 *   account and booked in the transfer class.
 *
 * Shape and closed sets only; the fold and identity check arrive with Track V.
 */

export const BOP_V2_VERSION = 'balance-of-payments-v2' as const;
export type BopV2Version = typeof BOP_V2_VERSION;

/** The boundary classes this version adds; the W1 classes stay valid. */
export const BOP_V2_NEW_CLASSES = ['visitor-spending', 'transfer-schedule'] as const;
export type BopV2NewClass = (typeof BOP_V2_NEW_CLASSES)[number];

/** One boundary line. Amounts are magnitudes; the direction says which way the flow runs. */
export type BopV2Line = {
  readonly class: BopV2NewClass;
  readonly direction: 'in' | 'out';
  readonly amount: number;
  readonly counterpartyId?: string;
  readonly period: string;
};

/** The two new classes' subtotals, each independently zero when nothing was recorded. */
export type BopV2NewClassTotals = {
  readonly version: BopV2Version;
  readonly visitorSpending: number;
  readonly transferSchedule: number;
  readonly unclassified: number;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** True when `value` names a class this version adds. */
export function isBopV2NewClass(value: unknown): value is BopV2NewClass {
  return (BOP_V2_NEW_CLASSES as readonly unknown[]).includes(value);
}

/** Throws `invalid-bop-v2-line:<detail>`. */
export function assertBopV2Line(line: BopV2Line): void {
  if (!isRecord(line)) throw new Error('invalid-bop-v2-line:shape');
  if (!isBopV2NewClass(line.class))
    throw new Error(`invalid-bop-v2-line:class:${String(line.class)}`);
  if (line.direction !== 'in' && line.direction !== 'out')
    throw new Error(`invalid-bop-v2-line:direction:${String(line.direction)}`);
  if (typeof line.amount !== 'number' || !Number.isFinite(line.amount) || line.amount < 0)
    throw new Error('invalid-bop-v2-line:amount');
  if (!isName(line.period)) throw new Error('invalid-bop-v2-line:period');
  if (line.counterpartyId !== undefined && !isName(line.counterpartyId))
    throw new Error('invalid-bop-v2-line:counterparty');
}

/**
 * The unclassified subtotal must stay zero: every boundary amount is classed (AGENTS.md §5). A
 * non-zero value is a producer bug, not a rounding allowance.
 */
export function assertBopV2UnclassifiedZero(totals: BopV2NewClassTotals): void {
  if (!isRecord(totals)) throw new Error('invalid-bop-v2-totals:shape');
  if (totals.version !== BOP_V2_VERSION)
    throw new Error(`invalid-bop-v2-totals:version:${String(totals.version)}`);
  for (const key of ['visitorSpending', 'transferSchedule', 'unclassified'] as const)
    if (typeof totals[key] !== 'number' || !Number.isFinite(totals[key]) || totals[key] < 0)
      throw new Error(`invalid-bop-v2-totals:${key}`);
  if (totals.unclassified !== 0) throw new Error('invalid-bop-v2-totals:unclassified');
}
