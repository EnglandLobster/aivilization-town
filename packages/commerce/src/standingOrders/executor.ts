/**
 * `standing-orders-v1` execution (W1 Track B).
 *
 * A standing order is the buyer's own written instruction. It names one seller, a trigger stock
 * level, a target quantity, a unit-price ceiling, a daily and a total budget and an expiry. When a
 * checkpoint finds the order due it either buys exactly the written target from exactly the
 * written seller inside the written budgets, or it stops for one reason from the shared
 * agreement closed set and hands control back to the person.
 *
 * The executor never switches seller, never raises the price, never buys a partial quantity and
 * never runs a draft. It reads every fact it needs as an argument: no clock, no randomness, no
 * I/O (AGENTS.md §4). The world handler adapts the projection to these facts; this file owns the
 * decision and the order ledger's spend bookkeeping.
 */
import {
  assertStandingOrderTerms,
  type StandingOrderStopReason,
  type StandingOrderTerms,
} from '../standingOrders';

export const STANDING_ORDER_LEDGER_VERSION = 'standing-orders-v1' as const;

/** The lifecycle of one order. A draft is a founding draft the person has not confirmed yet. */
export const STANDING_ORDER_STATUSES = ['draft', 'active', 'paused', 'cancelled'] as const;
export type StandingOrderStatus = (typeof STANDING_ORDER_STATUSES)[number];

/** Where the order came from: the person wrote it, or the town seeded a draft. */
export type StandingOrderOrigin = 'resident' | 'founding-draft';

/** One order's terms plus the spend bookkeeping the checkpoint keeps. */
export type StandingOrderRecord = {
  readonly terms: StandingOrderTerms;
  readonly status: StandingOrderStatus;
  readonly origin: StandingOrderOrigin;
  readonly revision: number;
  /** Set only when the person confirmed the exact revision; a draft has none. */
  readonly confirmedAt?: number;
  readonly createdAt?: number;
  /** Money spent on the day whose day index is `spentDayIndex`. */
  readonly spentToday: number;
  readonly spentTotal: number;
  readonly spentDayIndex: number;
};

/** The town's orders by id. Every write returns a new ledger; nothing is mutated in place. */
export type StandingOrderLedger = {
  readonly version: typeof STANDING_ORDER_LEDGER_VERSION;
  readonly orders: Readonly<Record<string, StandingOrderRecord>>;
};

/**
 * The facts one checkpoint supplies about one order. The seller facts are read for the order's
 * own named seller only; there is deliberately no place for an alternative seller to enter.
 */
export type StandingOrderContext = {
  readonly at: number;
  readonly dayIndex: number;
  /** The buyer's own stock of the order's commodity. */
  readonly buyerStock: number;
  /** The buyer's spendable balance; absent means the caller does not bound the purchase by cash. */
  readonly buyerCash?: number;
  readonly sellerOpen: boolean;
  /** The quantity the named seller currently has for sale. */
  readonly sellerStock: number;
  /**
   * Set when the seller's stock of the commodity is held by an active lien the delivery would
   * break: the order stops `out-of-stock` with this detail instead of moving pledged goods.
   */
  readonly sellerStockHeldBy?: string;
  /** The named seller's current unit price. */
  readonly unitPrice: number;
  /** Absent means the order did not require it. */
  readonly qualificationHeld?: boolean;
  /** Absent means the order did not require it. */
  readonly toolPresent?: boolean;
};

export type StandingOrderDecision =
  | {
      readonly kind: 'execute';
      readonly orderId: string;
      readonly quantity: number;
      readonly unitPrice: number;
      readonly total: number;
    }
  | {
      readonly kind: 'stop';
      readonly orderId: string;
      readonly reason: StandingOrderStopReason;
      readonly detail?: string;
    }
  | { readonly kind: 'no-trigger'; readonly orderId: string }
  | {
      readonly kind: 'not-running';
      readonly orderId: string;
      readonly status: StandingOrderStatus;
    };

export type StandingOrderCheckpointResult = {
  readonly decisions: readonly StandingOrderDecision[];
  readonly next: StandingOrderLedger;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A fresh ledger with no orders. */
export function createStandingOrderLedger(): StandingOrderLedger {
  return { version: STANDING_ORDER_LEDGER_VERSION, orders: {} };
}

/** One founding draft; it never runs until the person confirms it (AGENTS.md §7). */
export function createStandingOrderDraft(
  terms: StandingOrderTerms,
  at: number,
  origin: StandingOrderOrigin = 'founding-draft',
): StandingOrderRecord {
  assertStandingOrderTerms(terms);
  if (!isTime(at)) throw new Error('invalid-standing-order-record:created-at');
  return {
    terms,
    status: 'draft',
    origin,
    revision: 1,
    createdAt: at,
    spentToday: 0,
    spentTotal: 0,
    spentDayIndex: 0,
  };
}

/** An order the resident writes themselves: their own act is the confirmation. */
export function createActiveStandingOrder(
  terms: StandingOrderTerms,
  at: number,
): StandingOrderRecord {
  assertStandingOrderTerms(terms);
  if (!isTime(at)) throw new Error('invalid-standing-order-record:created-at');
  return {
    terms,
    status: 'active',
    origin: 'resident',
    revision: 1,
    createdAt: at,
    confirmedAt: at,
    spentToday: 0,
    spentTotal: 0,
    spentDayIndex: 0,
  };
}

/** Confirm the exact revision the person read. A stale revision is refused, never guessed. */
export function confirmStandingOrder(
  record: StandingOrderRecord,
  expectedRevision: number,
  at: number,
): StandingOrderRecord {
  if (record.status !== 'draft') throw new Error('standing-order-not-draft');
  if (record.revision !== expectedRevision) throw new Error('standing-order-revision-conflict');
  if (!isTime(at)) throw new Error('invalid-standing-order-record:confirmed-at');
  return { ...record, status: 'active', revision: record.revision + 1, confirmedAt: at };
}

/**
 * Pause, resume or cancel. The state machine is explicit: only an already confirmed order can be
 * paused, only a paused order can be resumed, and a founding draft has no path to `active` except
 * the resident's exact-revision `confirm`. This is what keeps a consent bypass from producing an
 * `active` record with no `confirmedAt`.
 */
export function setStandingOrderStatus(
  record: StandingOrderRecord,
  status: Exclude<StandingOrderStatus, 'draft'>,
): StandingOrderRecord {
  if (record.status === 'cancelled') throw new Error('standing-order-already-cancelled');
  if (status === 'paused') {
    if (record.status !== 'active') throw new Error('standing-order-not-active');
    if (record.confirmedAt === undefined) throw new Error('standing-order-not-confirmed');
    return { ...record, status, revision: record.revision + 1 };
  }
  if (status === 'active') {
    if (record.status !== 'paused') throw new Error('standing-order-not-paused');
    if (record.confirmedAt === undefined) throw new Error('standing-order-not-confirmed');
    return { ...record, status, revision: record.revision + 1 };
  }
  // Cancelling is always allowed before a terminal state; a draft is cancelled, never activated.
  return { ...record, status, revision: record.revision + 1 };
}

/** Throws `invalid-standing-order-ledger:<detail>`. */
export function assertStandingOrderLedger(ledger: StandingOrderLedger): void {
  if (!isRecord(ledger)) throw new Error('invalid-standing-order-ledger:shape');
  if (ledger.version !== STANDING_ORDER_LEDGER_VERSION)
    throw new Error(`invalid-standing-order-ledger:version:${String(ledger.version)}`);
  if (!isRecord(ledger.orders)) throw new Error('invalid-standing-order-ledger:orders');
  for (const [id, record] of Object.entries(ledger.orders)) {
    if (!isRecord(record)) throw new Error(`invalid-standing-order-ledger:record:${id}`);
    if (record.terms.orderId !== id)
      throw new Error(`invalid-standing-order-ledger:id-mismatch:${id}`);
    assertStandingOrderTerms(record.terms);
    if (!(STANDING_ORDER_STATUSES as readonly string[]).includes(record.status))
      throw new Error(`invalid-standing-order-ledger:status:${id}`);
    if (record.status === 'active' && record.confirmedAt === undefined)
      throw new Error(`invalid-standing-order-ledger:active-without-consent:${id}`);
    if (!Number.isSafeInteger(record.revision) || record.revision < 1)
      throw new Error(`invalid-standing-order-ledger:revision:${id}`);
    if (!isNonNegative(record.spentToday) || !isNonNegative(record.spentTotal))
      throw new Error(`invalid-standing-order-ledger:spend:${id}`);
    if (!Number.isSafeInteger(record.spentDayIndex) || record.spentDayIndex < 0)
      throw new Error(`invalid-standing-order-ledger:day:${id}`);
  }
}

/** The money still spendable on the order at this checkpoint. */
export function standingOrderRemainingBudget(
  record: StandingOrderRecord,
  context: StandingOrderContext,
): { readonly daily: number; readonly total: number } {
  const spentToday = record.spentDayIndex === context.dayIndex ? record.spentToday : 0;
  return {
    daily: record.terms.dailyBudget - spentToday,
    total: record.terms.totalBudget - record.spentTotal,
  };
}

/**
 * Decide one order at one checkpoint. A draft, paused or cancelled order cannot run; a closed
 * seller, missing qualification or tool, short stock, price above the ceiling, or an exhausted
 * budget stops it with the closed-set reason. Otherwise it buys exactly the target quantity from
 * exactly the named seller.
 */
export function decideStandingOrder(
  record: StandingOrderRecord,
  context: StandingOrderContext,
): StandingOrderDecision {
  const orderId = record.terms.orderId;
  if (record.status !== 'active') {
    if (record.status === 'cancelled') return { kind: 'stop', orderId, reason: 'cancelled' };
    return { kind: 'not-running', orderId, status: record.status };
  }
  if (!isTime(context.at) || !Number.isSafeInteger(context.dayIndex) || context.dayIndex < 0)
    return { kind: 'stop', orderId, reason: 'breached', detail: 'invalid-checkpoint' };
  if (context.at >= record.terms.expiresAt)
    return { kind: 'stop', orderId, reason: 'expired', detail: 'expiry-passed' };
  if (context.at < record.terms.due.firstDueAt) return { kind: 'no-trigger', orderId };
  if (context.buyerStock > record.terms.triggerStockBelow) return { kind: 'no-trigger', orderId };
  if (!context.sellerOpen)
    return { kind: 'stop', orderId, reason: 'seller-closed', detail: record.terms.sellerId };
  if (context.qualificationHeld === false)
    return {
      kind: 'stop',
      orderId,
      reason: 'qualification-missing',
      detail: record.terms.commodity,
    };
  if (context.toolPresent === false)
    return { kind: 'stop', orderId, reason: 'tool-missing', detail: record.terms.commodity };
  const quantity = record.terms.targetQuantity;
  if (context.sellerStockHeldBy !== undefined)
    return { kind: 'stop', orderId, reason: 'out-of-stock', detail: context.sellerStockHeldBy };
  if (context.sellerStock < quantity)
    return { kind: 'stop', orderId, reason: 'out-of-stock', detail: record.terms.sellerId };
  if (context.unitPrice > record.terms.maxUnitPrice)
    return { kind: 'stop', orderId, reason: 'price-above-limit', detail: record.terms.sellerId };
  const total = quantity * context.unitPrice;
  const remaining = standingOrderRemainingBudget(record, context);
  if (total > remaining.daily || total > remaining.total)
    return { kind: 'stop', orderId, reason: 'budget-exhausted', detail: record.terms.orderId };
  if (context.buyerCash !== undefined && total > context.buyerCash + 1e-9)
    return { kind: 'stop', orderId, reason: 'budget-exhausted', detail: 'buyer-cash' };
  return { kind: 'execute', orderId, quantity, unitPrice: context.unitPrice, total };
}

/** Apply one execution to the order's spend bookkeeping; no other field changes. */
export function applyStandingOrderExecution(
  record: StandingOrderRecord,
  decision: Extract<StandingOrderDecision, { kind: 'execute' }>,
  dayIndex: number,
): StandingOrderRecord {
  const spentToday = record.spentDayIndex === dayIndex ? record.spentToday : 0;
  return {
    ...record,
    spentToday: spentToday + decision.total,
    spentTotal: record.spentTotal + decision.total,
    spentDayIndex: dayIndex,
  };
}

/**
 * What earlier executions in the same checkpoint already moved. Cash is netted per wallet: a
 * party's purchases of any commodity and its sales on another order both count, so two orders on
 * different commodities can never spend the same balance. Stock is netted per owner and commodity:
 * a seller's sale lowers it, a buyer's purchase raises it. A caller that reads stock and cash from a
 * projection adds these deltas to decide each order on the position the previous decisions left.
 */
export type StandingOrderCheckpointProgress = {
  /** Net cash change by party id: negative after a purchase, positive after a sale. */
  readonly cashByParty: Readonly<Record<string, number>>;
  /** Net stock change by `standingOrderProgressKey(owner, commodity)`. */
  readonly stockByPartyCommodity: Readonly<Record<string, number>>;
};

/** The key a stock progress map uses: one owner's position in one commodity. */
export function standingOrderProgressKey(partyId: string, commodity: string): string {
  return `${partyId}\u0000${commodity}`;
}

/** The day index a checkpoint instant falls in; budgets reset when it changes. */
export const STANDING_ORDER_DAY_MS = 86_400_000;
export function standingOrderDayIndex(at: number): number {
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('invalid-standing-order-instant');
  return Math.floor(at / STANDING_ORDER_DAY_MS);
}

/**
 * Settle every order at one checkpoint in deterministic id order. Each active order is decided at
 * most once; an execution is applied to the next ledger. The progress object is updated after each
 * execution so a later order on the same seller's stock or the same wallet sees the updated
 * position, and `onDecision` lets the caller advance any state it owns (a batch store) before the
 * next order's context is read.
 */
export function settleStandingOrders(input: {
  readonly ledger: StandingOrderLedger;
  readonly contexts: (
    record: StandingOrderRecord,
    progress: StandingOrderCheckpointProgress,
  ) => StandingOrderContext;
  readonly onDecision?: (record: StandingOrderRecord, decision: StandingOrderDecision) => void;
}): StandingOrderCheckpointResult {
  assertStandingOrderLedger(input.ledger);
  const orders: Record<string, StandingOrderRecord> = { ...input.ledger.orders };
  const decisions: StandingOrderDecision[] = [];
  const cashByParty: Record<string, number> = {};
  const stockByPartyCommodity: Record<string, number> = {};
  for (const id of Object.keys(orders).sort((a, b) => a.localeCompare(b, 'en'))) {
    const record = orders[id];
    if (record === undefined) continue;
    const context = input.contexts(record, { cashByParty, stockByPartyCommodity });
    const decision = decideStandingOrder(record, context);
    decisions.push(decision);
    if (decision.kind === 'execute') {
      orders[id] = applyStandingOrderExecution(record, decision, context.dayIndex);
      const { buyerId, sellerId, commodity } = record.terms;
      cashByParty[buyerId] = (cashByParty[buyerId] ?? 0) - decision.total;
      cashByParty[sellerId] = (cashByParty[sellerId] ?? 0) + decision.total;
      const buyerKey = standingOrderProgressKey(buyerId, commodity);
      const sellerKey = standingOrderProgressKey(sellerId, commodity);
      stockByPartyCommodity[buyerKey] = (stockByPartyCommodity[buyerKey] ?? 0) + decision.quantity;
      stockByPartyCommodity[sellerKey] =
        (stockByPartyCommodity[sellerKey] ?? 0) - decision.quantity;
    }
    input.onDecision?.(record, decision);
  }
  return {
    decisions,
    next: { version: STANDING_ORDER_LEDGER_VERSION, orders },
  };
}
