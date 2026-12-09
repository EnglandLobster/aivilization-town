/**
 * `standing-orders-v1` world handler (W1 Track B): the application edge around the pure standing
 * order decision. It parses the buyer's written terms, keeps the order ledger and, at a
 * checkpoint, asks `@aivilization/commerce` to decide every due order. It never chooses a seller,
 * a price or a quantity itself and never wakes a brain; an execution's balanced money movement is
 * attached to the same fact.
 */
import {
  createMoneyTransfer,
  economicAccount,
  getInventoryQuantity,
  type AccountingTransaction,
  type EconomicAccountSector,
} from '@aivilization/economy';
import {
  assertStandingOrderTerms,
  assertStandingOrderLedger,
  confirmStandingOrder,
  createActiveStandingOrder,
  createStandingOrderDraft,
  createStandingOrderLedger,
  setStandingOrderStatus,
  settleStandingOrders,
  standingOrderProgressKey,
  type StandingOrderCheckpointProgress,
  type StandingOrderContext,
  type StandingOrderLedger,
  type StandingOrderRecord,
  type StandingOrderTerms,
} from '@aivilization/commerce';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { W1EventOf } from '../w1Events';
import type { WorldProjection } from '../projection';

export type StandingOrderCommand = {
  readonly id: string;
  readonly simulationId: string;
  readonly issuedAt: number;
  readonly actorId: string;
  readonly payload: unknown;
};

export type StandingOrderHandlerResult =
  | {
      readonly accepted: true;
      readonly events: readonly W1EventOf<'StandingOrderChanged'>[];
      readonly next: StandingOrderLedger;
    }
  | { readonly accepted: false; readonly reason: string };

export type StandingOrderCheckpointResult = {
  readonly events: readonly (
    | W1EventOf<'StandingOrderExecuted'>
    | W1EventOf<'StandingOrderStopped'>
  )[];
  readonly transactions: readonly AccountingTransaction[];
  readonly next: StandingOrderLedger;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

function parseAction(payload: unknown): string {
  if (!isRecord(payload) || !isName(payload.action)) throw new Error('standing-order:action');
  return payload.action;
}

function parseTerms(payload: unknown, actorId: string): StandingOrderTerms {
  if (!isRecord(payload) || payload.terms === undefined)
    throw new Error('standing-order:terms-required');
  const terms = payload.terms as StandingOrderTerms;
  assertStandingOrderTerms(terms);
  if (terms.buyerId !== actorId) throw new Error('standing-order:buyer-mismatch');
  return terms;
}

function parseId(payload: unknown, field: string): string {
  if (!isRecord(payload) || !isName(payload[field])) throw new Error(`standing-order:${field}`);
  return payload[field];
}

function parseRevision(payload: unknown): number {
  if (!isRecord(payload) || !Number.isSafeInteger(payload.expectedRevision))
    throw new Error('standing-order:expected-revision');
  return payload.expectedRevision as number;
}

function changedEvent(input: {
  readonly command: StandingOrderCommand;
  readonly orderId: string;
  readonly status: 'draft' | 'active' | 'paused' | 'cancelled';
  readonly revision: number;
  readonly origin: 'resident' | 'founding-draft';
  readonly terms: StandingOrderRecord['terms'];
  readonly confirmedAt?: number;
  readonly sequence: number;
}): W1EventOf<'StandingOrderChanged'> {
  return createEventEnvelope({
    id: `${input.command.id}:order:${input.orderId}`,
    simulationId: input.command.simulationId,
    commandId: input.command.id,
    type: 'StandingOrderChanged',
    occurredAt: input.command.issuedAt,
    sequence: input.sequence,
    payload: {
      orderId: input.orderId,
      at: input.command.issuedAt,
      status: input.status,
      revision: input.revision,
      origin: input.origin,
      terms: input.terms,
      ...(input.confirmedAt === undefined ? {} : { confirmedAt: input.confirmedAt }),
    },
  });
}

/**
 * The resident's own write: set, confirm the exact revision, pause, resume or cancel. A draft is
 * never turned active here unless the command is the resident's explicit `confirm`.
 */
export function handleAgentSetStandingOrderCommand(input: {
  readonly command: StandingOrderCommand;
  readonly ledger: StandingOrderLedger;
  readonly nextSequence: number;
}): StandingOrderHandlerResult {
  let action: string;
  try {
    action = parseAction(input.command.payload);
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
  const orders: Record<string, StandingOrderRecord> = { ...input.ledger.orders };
  try {
    if (action === 'set') {
      const terms = parseTerms(input.command.payload, input.command.actorId);
      const existing = orders[terms.orderId];
      // A founding draft is only confirmed or cancelled; rewriting it through `set` would be a
      // second path to `active` that skips the exact-revision consent.
      if (existing !== undefined) return { accepted: false, reason: 'standing-order-exists' };
      const record = createActiveStandingOrder(terms, input.command.issuedAt);
      orders[terms.orderId] = record;
      return {
        accepted: true,
        events: [
          changedEvent({
            command: input.command,
            orderId: terms.orderId,
            status: record.status,
            revision: record.revision,
            origin: record.origin,
            terms: record.terms,
            ...(record.confirmedAt === undefined ? {} : { confirmedAt: record.confirmedAt }),
            sequence: input.nextSequence,
          }),
        ],
        next: { version: input.ledger.version, orders },
      };
    }
    if (action === 'seed-draft') {
      const terms = parseTerms(input.command.payload, input.command.actorId);
      const record = createStandingOrderDraft(terms, input.command.issuedAt);
      orders[terms.orderId] = record;
      return {
        accepted: true,
        events: [
          changedEvent({
            command: input.command,
            orderId: terms.orderId,
            status: record.status,
            revision: record.revision,
            origin: record.origin,
            terms: record.terms,
            ...(record.confirmedAt === undefined ? {} : { confirmedAt: record.confirmedAt }),
            sequence: input.nextSequence,
          }),
        ],
        next: { version: input.ledger.version, orders },
      };
    }
    const orderId = parseId(input.command.payload, 'orderId');
    const existing = orders[orderId];
    if (existing === undefined || existing.terms.buyerId !== input.command.actorId)
      return { accepted: false, reason: 'standing-order-not-found' };
    if (action === 'confirm') {
      const record = confirmStandingOrder(
        existing,
        parseRevision(input.command.payload),
        input.command.issuedAt,
      );
      orders[orderId] = record;
      return {
        accepted: true,
        events: [
          changedEvent({
            command: input.command,
            orderId,
            status: record.status,
            revision: record.revision,
            origin: record.origin,
            terms: record.terms,
            ...(record.confirmedAt === undefined ? {} : { confirmedAt: record.confirmedAt }),
            sequence: input.nextSequence,
          }),
        ],
        next: { version: input.ledger.version, orders },
      };
    }
    if (action === 'pause' || action === 'resume' || action === 'cancel') {
      const status = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'cancelled';
      const record = setStandingOrderStatus(existing, status);
      orders[orderId] = record;
      return {
        accepted: true,
        events: [
          changedEvent({
            command: input.command,
            orderId,
            status: record.status,
            revision: record.revision,
            origin: record.origin,
            terms: record.terms,
            ...(record.confirmedAt === undefined ? {} : { confirmedAt: record.confirmedAt }),
            sequence: input.nextSequence,
          }),
        ],
        next: { version: input.ledger.version, orders },
      };
    }
    return { accepted: false, reason: `standing-order:unknown-action:${action}` };
  } catch (error) {
    return { accepted: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** The seller's account sector, supplied by the application edge that knows the party. */
export type StandingOrderAccountOf = (partyId: string) => EconomicAccountSector;

/**
 * Merge all due orders at one checkpoint. Decisions run in deterministic id order; each execution
 * carries one balanced buyer-to-seller transaction. Nothing here creates or destroys money.
 */
type StandingOrderParty = {
  readonly balance: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly open: boolean;
};

function standingOrderParty(
  projection: WorldProjection,
  partyId: string,
): StandingOrderParty | undefined {
  const enterprise = projection.enterprises[partyId];
  if (enterprise !== undefined)
    return {
      balance: enterprise.balance,
      inventory: enterprise.inventory,
      open: enterprise.status !== 'closed',
    };
  const agent = projection.agents[partyId];
  if (agent !== undefined)
    return { balance: agent.balance, inventory: agent.inventory, open: true };
  return undefined;
}

export function handleStandingOrderCheckpoint(input: {
  readonly ledger: StandingOrderLedger;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly contexts?: (
    record: StandingOrderRecord,
    progress: StandingOrderCheckpointProgress,
  ) => StandingOrderContext;
  readonly accountOf: StandingOrderAccountOf;
  /**
   * The committed projection, when the caller has it. The handler then reads each party's stock
   * and cash itself and subtracts what earlier orders in this checkpoint already moved, so two
   * orders cannot both buy the last batch or spend the same cash.
   */
  readonly projection?: WorldProjection;
  /** The named seller's current unit price, from the market the caller owns. */
  readonly unitPriceOf?: (record: StandingOrderRecord, projection: WorldProjection) => number;
}): StandingOrderCheckpointResult {
  assertStandingOrderLedger(input.ledger);
  const contexts =
    input.contexts ??
    (input.projection === undefined
      ? undefined
      : (record: StandingOrderRecord, progress: StandingOrderCheckpointProgress) => {
          const buyer = standingOrderParty(input.projection!, record.terms.buyerId);
          const seller = standingOrderParty(input.projection!, record.terms.sellerId);
          if (buyer === undefined || seller === undefined)
            return {
              at: input.at,
              dayIndex: 0,
              buyerStock: 0,
              sellerOpen: false,
              sellerStock: 0,
              unitPrice: Number.NaN,
            };
          const buyerKey = standingOrderProgressKey(record.terms.buyerId, record.terms.commodity);
          const sellerKey = standingOrderProgressKey(record.terms.sellerId, record.terms.commodity);
          return {
            at: input.at,
            dayIndex: 0,
            buyerStock:
              getInventoryQuantity(buyer.inventory, record.terms.commodity) +
              (progress.boughtByBuyer[buyerKey] ?? 0),
            buyerCash: buyer.balance - (progress.spentByBuyer[buyerKey] ?? 0),
            sellerOpen: seller.open,
            sellerStock:
              getInventoryQuantity(seller.inventory, record.terms.commodity) -
              (progress.soldBySeller[sellerKey] ?? 0),
            unitPrice: input.unitPriceOf?.(record, input.projection!) ?? record.terms.maxUnitPrice,
          };
        });
  if (contexts === undefined)
    throw new Error('standing-order-checkpoint-needs-contexts-or-projection');
  const settled = settleStandingOrders({ ledger: input.ledger, contexts });
  const events: (W1EventOf<'StandingOrderExecuted'> | W1EventOf<'StandingOrderStopped'>)[] = [];
  const transactions: AccountingTransaction[] = [];
  let sequence = input.nextSequence;
  for (const decision of settled.decisions) {
    const record = settled.next.orders[decision.orderId] ?? input.ledger.orders[decision.orderId];
    if (decision.kind === 'execute') {
      const sellerId = record?.terms.sellerId ?? '';
      const buyerId = record?.terms.buyerId ?? '';
      const commodity = record?.terms.commodity ?? '';
      const transaction = createMoneyTransfer({
        transactionId: `${input.requestId}:${decision.orderId}`,
        reason: 'standing-order.purchase',
        from: economicAccount(input.accountOf(buyerId), buyerId),
        to: economicAccount(input.accountOf(sellerId), sellerId),
        amount: decision.total,
      });
      transactions.push(transaction);
      events.push(
        createEventEnvelope({
          id: `${input.requestId}:${decision.orderId}:executed`,
          simulationId: input.simulationId,
          type: 'StandingOrderExecuted',
          occurredAt: input.at,
          sequence: sequence++,
          payload: {
            orderId: decision.orderId,
            at: input.at,
            dayIndex: record?.spentDayIndex ?? 0,
            buyerId,
            sellerId,
            commodity,
            executed: {
              quantity: decision.quantity,
              unitPrice: decision.unitPrice,
              total: decision.total,
            },
            delivery: {
              commodity,
              quantity: decision.quantity,
              sellerId,
              buyerId,
            },
            transaction,
          },
        }),
      );
    } else if (decision.kind === 'stop') {
      events.push(
        createEventEnvelope({
          id: `${input.requestId}:${decision.orderId}:stopped`,
          simulationId: input.simulationId,
          type: 'StandingOrderStopped',
          occurredAt: input.at,
          sequence: sequence++,
          payload: {
            orderId: decision.orderId,
            at: input.at,
            ...(record === undefined ? {} : { buyerId: record.terms.buyerId }),
            ...(record === undefined ? {} : { sellerId: record.terms.sellerId }),
            ...(record === undefined ? {} : { commodity: record.terms.commodity }),
            stoppedBecause: decision.reason,
            ...(decision.detail === undefined ? {} : { detail: decision.detail }),
          },
        }),
      );
    }
  }
  return { events, transactions, next: settled.next };
}

/** A fresh ledger the application can persist before the first order. */
export function emptyStandingOrderLedger(): StandingOrderLedger {
  return createStandingOrderLedger();
}

/**
 * Apply a change fact to the ledger. It is replay-safe: the fact carries the final status and, for
 * writes, the written terms; spend starts at zero until an execution fact moves it.
 */
export function applyStandingOrderChanged(
  ledger: StandingOrderLedger,
  event: W1EventOf<'StandingOrderChanged'>,
): StandingOrderLedger {
  const payload = event.payload;
  const existing = ledger.orders[payload.orderId];
  const terms = payload.terms ?? existing?.terms;
  if (terms === undefined) throw new Error('standing-order-change-missing-terms');
  const confirmedAt = payload.confirmedAt ?? existing?.confirmedAt;
  if (payload.status === 'active' && confirmedAt === undefined)
    throw new Error(`standing-order-change-active-without-consent:${payload.orderId}`);
  if (existing !== undefined) {
    const from = existing.status;
    const to = payload.status;
    const allowed =
      (from === 'active' && (to === 'paused' || to === 'cancelled')) ||
      (from === 'paused' && (to === 'active' || to === 'cancelled')) ||
      (from === 'draft' && (to === 'active' || to === 'cancelled'));
    if (!allowed) throw new Error(`standing-order-invalid-transition:${from}->${to}`);
  }
  const record: StandingOrderRecord = {
    terms,
    status: payload.status,
    origin: payload.origin ?? existing?.origin ?? 'resident',
    revision: payload.revision,
    ...(existing?.createdAt === undefined
      ? { createdAt: payload.at }
      : { createdAt: existing.createdAt }),
    ...(confirmedAt === undefined ? {} : { confirmedAt }),
    spentToday: existing?.spentToday ?? 0,
    spentTotal: existing?.spentTotal ?? 0,
    spentDayIndex: existing?.spentDayIndex ?? 0,
  };
  return {
    version: ledger.version,
    orders: { ...ledger.orders, [payload.orderId]: record },
  };
}

/** Apply an execution fact's spend to the ledger; the money movement is the event's transaction. */
export function applyStandingOrderExecuted(
  ledger: StandingOrderLedger,
  event: W1EventOf<'StandingOrderExecuted'>,
): StandingOrderLedger {
  const payload = event.payload;
  const existing = ledger.orders[payload.orderId];
  if (existing === undefined) throw new Error('standing-order-execution-unknown-order');
  const executed = payload.executed;
  if (executed === undefined) throw new Error('standing-order-execution-missing-amount');
  const dayIndex = payload.dayIndex ?? existing.spentDayIndex;
  const spentToday = existing.spentDayIndex === dayIndex ? existing.spentToday : 0;
  return {
    version: ledger.version,
    orders: {
      ...ledger.orders,
      [payload.orderId]: {
        ...existing,
        spentToday: spentToday + executed.total,
        spentTotal: existing.spentTotal + executed.total,
        spentDayIndex: dayIndex,
      },
    },
  };
}
