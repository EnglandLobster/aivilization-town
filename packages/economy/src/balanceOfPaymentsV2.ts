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

/** One class's running credit/debit totals; `net` is credits minus debits. */
export type BopV2ClassTotals = {
  readonly class: BopV2NewClass | 'unclassified';
  readonly credits: number;
  readonly debits: number;
  readonly net: number;
};

/** The running fold of the two new classes plus the unclassified bucket. */
export type BopV2Fold = {
  readonly version: BopV2Version;
  readonly visitorSpending: BopV2ClassTotals;
  readonly transferSchedule: BopV2ClassTotals;
  readonly unclassified: BopV2ClassTotals;
  readonly lines: Readonly<Record<string, BopV2Line>>;
};

const EMPTY_CLASS = (name: BopV2NewClass | 'unclassified'): BopV2ClassTotals => ({
  class: name,
  credits: 0,
  debits: 0,
  net: 0,
});

/** An empty fold; every class is present with zero so a reader can see it. */
export function emptyBopV2Fold(): BopV2Fold {
  return {
    version: BOP_V2_VERSION,
    visitorSpending: EMPTY_CLASS('visitor-spending'),
    transferSchedule: EMPTY_CLASS('transfer-schedule'),
    unclassified: EMPTY_CLASS('unclassified'),
    lines: {},
  };
}

const bopV2LineKey = (line: BopV2Line): string =>
  `${line.class}|${line.direction}|${line.period}|${line.counterpartyId ?? ''}`;

const withAmount = (totals: BopV2ClassTotals, direction: 'in' | 'out', amount: number) => {
  const credits = totals.credits + (direction === 'in' ? amount : 0);
  const debits = totals.debits + (direction === 'out' ? amount : 0);
  return { class: totals.class, credits, debits, net: credits - debits };
};

/**
 * Add one boundary line. An amount whose class is not one of the frozen two is a producer bug and
 * is refused; the caller must use the unclassified bucket explicitly only while debugging.
 */
export function addBopV2Line(fold: BopV2Fold, line: BopV2Line): BopV2Fold {
  assertBopV2Line(line);
  if (fold.version !== BOP_V2_VERSION) throw new Error('invalid-bop-v2-fold:version');
  const key = bopV2LineKey(line);
  const existing = fold.lines[key];
  const amount = (existing?.amount ?? 0) + line.amount;
  const nextLine: BopV2Line = {
    ...line,
    amount,
  };
  const totals = line.class === 'visitor-spending' ? fold.visitorSpending : fold.transferSchedule;
  const updated =
    line.class === 'visitor-spending'
      ? { visitorSpending: withAmount(totals, line.direction, line.amount) }
      : { transferSchedule: withAmount(totals, line.direction, line.amount) };
  return {
    ...fold,
    ...updated,
    lines: { ...fold.lines, [key]: nextLine },
  };
}

/** Add many lines in order. */
export function addBopV2Lines(fold: BopV2Fold, lines: readonly BopV2Line[]): BopV2Fold {
  return lines.reduce(addBopV2Line, fold);
}

/** The shape the frozen contract validates: gross credits per class and the unclassified total. */
export function bopV2Totals(fold: BopV2Fold): BopV2NewClassTotals {
  return {
    version: fold.version,
    visitorSpending: fold.visitorSpending.credits,
    transferSchedule: fold.transferSchedule.credits,
    unclassified: fold.unclassified.credits + fold.unclassified.debits,
  };
}

/** The net inflow (credits minus debits) the two new classes carry. */
export function bopV2NetInflow(fold: BopV2Fold): number {
  return fold.visitorSpending.net + fold.transferSchedule.net;
}

/**
 * The identity check for the two new classes: the recorded money-supply change must equal the net
 * boundary inflow they carry plus any other already-classified inflow the caller names, and the
 * unclassified bucket must stay empty (AGENTS.md §5, core invariant 2/10).
 */
export function assertBopV2Identity(input: {
  readonly fold: BopV2Fold;
  readonly moneySupplyChange: number;
  readonly otherBoundaryNetInflow?: number;
}): void {
  const totals = bopV2Totals(input.fold);
  assertBopV2UnclassifiedZero(totals);
  const expected = bopV2NetInflow(input.fold) + (input.otherBoundaryNetInflow ?? 0);
  const tolerance = 1e-9 * Math.max(1, Math.abs(input.moneySupplyChange));
  if (Math.abs(input.moneySupplyChange - expected) > tolerance)
    throw new Error(`invalid-bop-v2-identity:${input.moneySupplyChange}:${expected}`);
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
