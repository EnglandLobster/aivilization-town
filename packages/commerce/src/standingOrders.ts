/**
 * `standing-orders-v1` contract (W1.1): a standing purchase order names its seller, trigger stock
 * level, target quantity, unit price ceiling, daily and total budget, and expiry. It executes only
 * those written terms; any failure stops it and hands control back to the person, never switching
 * seller or raising the price (RFC §4 D7, AGENTS.md §6).
 *
 * Contract only: the executor and the routine v2 wiring belong to a later track.
 */
import {
  AGREEMENT_STOP_REASONS,
  assertDueSchedule,
  isAgreementStopReason,
  type AgreementStopReason,
  type DueSchedule,
} from '@aivilization/authority';

export const STANDING_ORDER_VERSION = 'standing-orders-v1' as const;
export type StandingOrderVersion = typeof STANDING_ORDER_VERSION;

/** The inclusive range of accepted stop reasons is the shared agreement closed set. */
export const STANDING_ORDER_STOP_REASONS = AGREEMENT_STOP_REASONS;
export type StandingOrderStopReason = AgreementStopReason;

/** A standing purchase order's full written terms. */
export type StandingOrderTerms = {
  readonly version: StandingOrderVersion;
  readonly orderId: string;
  readonly buyerId: string;
  /** The one seller the order may buy from; absent terms never pick another. */
  readonly sellerId: string;
  readonly commodity: string;
  /** Trigger when the buyer's stock falls at or below this quantity. */
  readonly triggerStockBelow: number;
  readonly targetQuantity: number;
  /** The highest unit price the order may pay. */
  readonly maxUnitPrice: number;
  /** Most money one day may spend on this order. */
  readonly dailyBudget: number;
  /** Most money the order may spend over its life. */
  readonly totalBudget: number;
  readonly expiresAt: number;
  readonly due: DueSchedule;
};

/** The order's written daily and total budget bounds. */
export type StandingOrderBudget = {
  readonly daily: number;
  readonly total: number;
};

/** One executed purchase under an order. */
export type StandingOrderExecutionFact = {
  readonly version: StandingOrderVersion;
  readonly orderId: string;
  readonly at: number;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number;
};

/** One stop under an order, with the reason from the shared closed set. */
export type StandingOrderStopFact = {
  readonly version: StandingOrderVersion;
  readonly orderId: string;
  readonly at: number;
  readonly reason: StandingOrderStopReason;
  /** Free-form context from the mechanism (e.g. the seller's state), never a new decision. */
  readonly detail?: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isPositive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-standing-order:<detail>`. */
export function assertStandingOrderTerms(terms: StandingOrderTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-standing-order:shape');
  if (terms.version !== STANDING_ORDER_VERSION)
    throw new Error(`invalid-standing-order:version:${String(terms.version)}`);
  if (!isName(terms.orderId)) throw new Error('invalid-standing-order:id');
  if (!isName(terms.buyerId)) throw new Error('invalid-standing-order:buyer');
  if (!isName(terms.sellerId)) throw new Error('invalid-standing-order:seller');
  if (terms.buyerId === terms.sellerId) throw new Error('invalid-standing-order:self');
  if (!isName(terms.commodity)) throw new Error('invalid-standing-order:commodity');
  if (!isNonNegative(terms.triggerStockBelow)) throw new Error('invalid-standing-order:trigger');
  if (!isPositive(terms.targetQuantity)) throw new Error('invalid-standing-order:target');
  if (!isPositive(terms.maxUnitPrice)) throw new Error('invalid-standing-order:max-price');
  if (!isNonNegative(terms.dailyBudget)) throw new Error('invalid-standing-order:daily-budget');
  if (!isNonNegative(terms.totalBudget)) throw new Error('invalid-standing-order:total-budget');
  if (terms.dailyBudget > terms.totalBudget)
    throw new Error('invalid-standing-order:daily-exceeds-total');
  if (!isTime(terms.expiresAt)) throw new Error('invalid-standing-order:expiry');
  try {
    assertDueSchedule(terms.due);
  } catch (error) {
    throw new Error(
      `invalid-standing-order:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Throws `invalid-standing-order-execution:<detail>`. */
export function assertStandingOrderExecutionFact(fact: StandingOrderExecutionFact): void {
  if (!isRecord(fact)) throw new Error('invalid-standing-order-execution:shape');
  if (fact.version !== STANDING_ORDER_VERSION)
    throw new Error(`invalid-standing-order-execution:version:${String(fact.version)}`);
  if (!isName(fact.orderId)) throw new Error('invalid-standing-order-execution:order');
  if (!isTime(fact.at)) throw new Error('invalid-standing-order-execution:at');
  if (!isPositive(fact.quantity)) throw new Error('invalid-standing-order-execution:quantity');
  if (!isPositive(fact.unitPrice)) throw new Error('invalid-standing-order-execution:price');
  if (!isPositive(fact.total)) throw new Error('invalid-standing-order-execution:total');
}

/** Throws `invalid-standing-order-stop:<detail>`. */
export function assertStandingOrderStopFact(fact: StandingOrderStopFact): void {
  if (!isRecord(fact)) throw new Error('invalid-standing-order-stop:shape');
  if (fact.version !== STANDING_ORDER_VERSION)
    throw new Error(`invalid-standing-order-stop:version:${String(fact.version)}`);
  if (!isName(fact.orderId)) throw new Error('invalid-standing-order-stop:order');
  if (!isTime(fact.at)) throw new Error('invalid-standing-order-stop:at');
  if (!isAgreementStopReason(fact.reason))
    throw new Error(`invalid-standing-order-stop:reason:${String(fact.reason)}`);
  if (fact.detail !== undefined && typeof fact.detail !== 'string')
    throw new Error('invalid-standing-order-stop:detail');
}

/** True when the order may pay `unitPrice` and stay inside both budgets. */
export function standingOrderAllows(
  terms: StandingOrderTerms,
  quantity: number,
  unitPrice: number,
  spentToday: number,
  spentTotal: number,
): boolean {
  if (quantity <= 0 || unitPrice <= 0 || unitPrice > terms.maxUnitPrice) return false;
  const total = quantity * unitPrice;
  return total <= terms.dailyBudget - spentToday && total <= terms.totalBudget - spentTotal;
}

export { isAgreementStopReason };
