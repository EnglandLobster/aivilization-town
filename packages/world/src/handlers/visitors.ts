/**
 * `visitors-v1` world handlers (Track V): the application edge that turns a door-step fact into a
 * committed event.
 *
 * A visitor's schedule is definition data; the handler only builds the arrival, the export
 * transaction of one purchase and the departure. It never chooses a place, a purchase or a review
 * for the visitor: those are the visitor's own decisions. Each purchase is a balanced
 * outside-wallet -> seller transfer, so the money-supply delta is exactly the export amount.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import {
  decideVisitorSpend,
  visitorDepartureLeftover,
  type VisitorBoundaryWallet,
  type VisitorIdentity,
} from '@aivilization/society';
import type { W2AEventOf } from '../w2aEvents';

export type VisitorSpendPlan =
  | {
      readonly accepted: true;
      readonly event: W2AEventOf<'VisitorSpent'>;
      readonly remaining: number;
      readonly transaction: AccountingTransaction;
    }
  | { readonly accepted: false; readonly reason: string };

/** The arrival event for one plan; it carries the boundary balance but moves no town money. */
export function planVisitorArrival(input: {
  readonly visitor: VisitorIdentity;
  readonly initialBalance: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): W2AEventOf<'VisitorArrived'> {
  if (!Number.isFinite(input.initialBalance) || input.initialBalance < 0)
    throw new Error('visitor-arrival-invalid-balance');
  return createEventEnvelope({
    id: `${input.requestId}:visitor-arrived`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'VisitorArrived',
    occurredAt: input.visitor.arrivesAt,
    sequence: input.nextSequence,
    payload: {
      visitorId: input.visitor.visitorId,
      at: input.visitor.arrivesAt,
      change: 'arrived',
      walletId: input.visitor.walletId,
      initialBalance: input.initialBalance,
    },
  });
}

/**
 * One in-town purchase. The caller supplies the visitor's current boundary balance and the seller
 * it chose; a purchase above the balance is refused, never clamped.
 */
export function planVisitorSpend(input: {
  readonly visitor: VisitorIdentity;
  readonly walletBalance: number;
  readonly amount: number;
  readonly sellerId: string;
  readonly sellerKind: 'agent' | 'enterprise';
  readonly at: number;
  readonly period: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): VisitorSpendPlan {
  const wallet: VisitorBoundaryWallet = {
    version: 'visitor-boundary-wallet-v1',
    walletId: input.visitor.walletId,
    balance: input.walletBalance,
  };
  const decision = decideVisitorSpend({ wallet, amount: input.amount });
  if (!decision.accepted) return { accepted: false, reason: decision.reason };
  const transaction = createMoneyTransfer({
    transactionId: `${input.requestId}:visitor-export`,
    reason: 'visitor-spending-export',
    from: economicAccount('external', input.visitor.walletId),
    to: economicAccount(input.sellerKind, input.sellerId),
    amount: decision.amount,
  });
  return {
    accepted: true,
    remaining: decision.remaining,
    transaction,
    event: createEventEnvelope({
      id: `${input.requestId}:visitor-spent`,
      simulationId: input.simulationId,
      commandId: input.requestId,
      type: 'VisitorSpent',
      occurredAt: input.at,
      sequence: input.nextSequence,
      payload: {
        visitorId: input.visitor.visitorId,
        at: input.at,
        amount: decision.amount,
        sellerId: input.sellerId,
        sellerKind: input.sellerKind,
        period: input.period,
        walletBalanceAfter: decision.remaining,
        transaction,
      },
    }),
  };
}

/** The departure event; the leftover is checked against the wallet and never enters the town. */
export function planVisitorDeparture(input: {
  readonly visitor: VisitorIdentity;
  readonly walletBalance: number;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): W2AEventOf<'VisitorDeparted'> {
  const leftover = visitorDepartureLeftover({
    version: 'visitor-boundary-wallet-v1',
    walletId: input.visitor.walletId,
    balance: input.walletBalance,
  });
  return createEventEnvelope({
    id: `${input.requestId}:visitor-departed`,
    simulationId: input.simulationId,
    commandId: input.requestId,
    type: 'VisitorDeparted',
    occurredAt: input.at,
    sequence: input.nextSequence,
    payload: {
      visitorId: input.visitor.visitorId,
      at: input.at,
      change: 'departed',
      walletId: input.visitor.walletId,
      leftover,
      walletBalanceAfter: leftover,
    },
  });
}
