import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { CommerceEvent, CommerceState, Order, StockTransfer } from './model';

/** The author of the statement an automatic confirmation adds to the order. */
export const ORDER_AUTO_CONFIRM_AUTHOR = 'order-settlement-v2';

/**
 * When a delivered order was delivered: its recorded `deliveredAt` (order-settlement-v2), else the
 * time of its latest hand-over or parcel-collection statement. Undefined when it has none.
 */
export function orderDeliveredAt(o: Order): number | undefined {
  if (o.deliveredAt !== undefined) return o.deliveredAt;
  for (let i = o.statements.length - 1; i >= 0; i--) {
    const st = o.statements[i]!;
    if (st.kind === 'delivery' || st.kind === 'parcel-collected') return st.at;
  }
  return undefined;
}

/**
 * order-settlement-v2: the instant a delivered order confirms itself unless the buyer confirms or
 * disputes it first: its delivery plus its window (the policy default for an order made before
 * the town enabled v2). Undefined when the town runs v1 or the order is not delivered.
 */
export function orderConfirmationDueAt(s: CommerceState, o: Order): number | undefined {
  const policy = s.orderSettlement;
  if (!policy || o.status !== 'delivered') return undefined;
  const deliveredAt = orderDeliveredAt(o);
  if (deliveredAt === undefined) return undefined;
  return deliveredAt + (o.confirmationTimeoutMs ?? policy.defaultConfirmationTimeoutMs);
}

/** The next instant a delivered order is due to confirm itself; undefined: none. O(orders). */
export function nextOrderConfirmationDue(s: CommerceState): number | undefined {
  if (!s.orderSettlement) return undefined;
  let next: number | undefined;
  for (const o of Object.values(s.orders)) {
    const due = orderConfirmationDueAt(s, o);
    if (due !== undefined && (next === undefined || due < next)) next = due;
  }
  return next;
}

export type OrderAutoConfirmation = {
  readonly orderIds: readonly string[];
  readonly events: readonly CommerceEvent[];
  readonly transactions: readonly AccountingTransaction[];
  readonly stockTransfers: readonly StockTransfer[];
};

/**
 * order-settlement-v2, at a clock boundary: every delivered order whose confirmation window has
 * passed at `at` and that no court case is open on (`hasOpenCase`, the court's fact) is confirmed
 * as the buyer's confirmation would: its escrow goes to the seller, goods still held for an
 * on-site order go to the buyer, and it completes, with a statement saying the town confirmed it.
 * A disputed order is not delivered and waits; an order under a pending case waits for the ruling
 * or the lapse. Orders in due order, then by id. Escrow only moves out of escrow to its parties:
 * nothing is created. Undefined when nothing is due (or the town runs v1).
 */
export function settleExpiredDeliveredOrders(
  s: CommerceState,
  at: number,
  input: {
    readonly hasOpenCase: (orderId: string) => boolean;
    readonly transactionId: string;
    /** commerce-enterprise-sellers-v1: whether an enterprise seller may still be paid. */
    readonly enterprise?: { readonly operational: (id: string) => boolean };
  },
): OrderAutoConfirmation | undefined {
  if (!s.orderSettlement) return undefined;
  const due = Object.values(s.orders)
    .map((o) => ({ o, dueAt: orderConfirmationDueAt(s, o) }))
    .filter(
      (x): x is { o: Order; dueAt: number } =>
        x.dueAt !== undefined && x.dueAt <= at && !input.hasOpenCase(x.o.id),
    )
    .sort((x, y) => x.dueAt - y.dueAt || (x.o.id < y.o.id ? -1 : x.o.id > y.o.id ? 1 : 0));
  if (due.length === 0) return undefined;
  const escrow = economicAccount('public-service', 'resident-commerce');
  const events: CommerceEvent[] = [];
  const transactions: AccountingTransaction[] = [];
  const stockTransfers: StockTransfer[] = [];
  for (const { o, dueAt } of due) {
    const sellerOperational =
      o.sellerAccount === undefined || input.enterprise?.operational(o.sellerAccount.id) === true;
    if (o.escrow > 0)
      transactions.push(
        createMoneyTransfer({
          transactionId: `${input.transactionId}:${o.id}`,
          reason: 'orders.auto-confirm',
          from: escrow,
          to:
            o.sellerAccount && !sellerOperational
              ? economicAccount('agent', o.buyerId)
              : sellerPartyAccount(o),
          amount: o.escrow,
        }),
      );
    if (o.stockHeld > 0)
      stockTransfers.push({
        from: 'escrow',
        to: o.buyerId,
        commodity: o.commodity,
        quantity: o.stockHeld,
      });
    const hours = Math.round(((dueAt - orderDeliveredAt(o)!) / 3_600_000) * 100) / 100;
    events.push({
      type: 'OrderChanged',
      order: {
        ...o,
        revision: o.revision + 1,
        escrow: 0,
        stockHeld: 0,
        status: sellerOperational ? 'completed' : 'refunded',
        refunded: sellerOperational ? o.refunded : o.refunded + o.escrow,
        statements: [
          ...o.statements,
          {
            authorId: ORDER_AUTO_CONFIRM_AUTHOR,
            kind: 'auto-confirmed',
            content: `Confirmed by the town ${hours}h after delivery: the buyer neither confirmed nor disputed it.`,
            at,
          },
          ...(sellerOperational
            ? []
            : [
                {
                  authorId: ORDER_AUTO_CONFIRM_AUTHOR,
                  kind: 'seller-enterprise-not-operational',
                  content:
                    'The seller enterprise no longer operates: the payment was returned to the buyer.',
                  at,
                },
              ]),
        ],
      },
    });
  }
  return { orderIds: due.map((x) => x.o.id), events, transactions, stockTransfers };
}
/** commerce-enterprise-sellers-v1: the account money the seller side of an order is paid into. */
function sellerPartyAccount(o: Order) {
  return o.sellerAccount
    ? economicAccount('enterprise', o.sellerAccount.id)
    : economicAccount('agent', o.sellerId);
}
