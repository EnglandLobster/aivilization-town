/**
 * `agreements-v1` (gen2): the money one agreement step moves, as one world event.
 *
 * Accepting an agreement, meeting an obligation and carrying out a ruling all move money the same
 * way: a list of transfers between residents, or from a resident to the public treasury (a fine),
 * committed together or not at all. Each transfer is a balanced double-entry transaction, so the
 * money supply never changes; the applier re-checks every balance on the pre-state as its proof.
 * Goods move through the world's own hand-over command (`AgentGiveResource`), not here.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export const AGREEMENT_SETTLEMENT_VERSION = 'agreements-v1';

export type AgreementSettlementTransfer = {
  readonly from: string;
  /** A resident; absent: the public treasury. */
  readonly to?: string;
  /** Yuan, as every world balance. */
  readonly amount: number;
  readonly transaction: AccountingTransaction;
};

export type AgreementSettlementPayload = {
  readonly policyVersion: typeof AGREEMENT_SETTLEMENT_VERSION;
  /** What the money settles: an agreement, an obligation or a case, by id. */
  readonly ref: string;
  readonly reason: 'agreement-leg' | 'obligation' | 'case' | 'filing-fee';
  readonly transfers: readonly AgreementSettlementTransfer[];
};

const no = (reason: string) => ({ accepted: false as const, reason });

/** Balances after the transfers, or why they cannot all be paid. */
function settle(
  w: WorldProjection,
  transfers: readonly { readonly from: string; readonly to?: string; readonly amount: number }[],
): { readonly agents: WorldProjection['agents']; readonly treasury?: number } | string {
  const agents = { ...w.agents };
  let treasury = w.treasury;
  for (const t of transfers) {
    const from = agents[t.from];
    if (from === undefined) return 'settlement-unknown-payer';
    if (!(Number.isFinite(t.amount) && t.amount > 0)) return 'settlement-amount';
    if (from.balance < t.amount) return 'insufficient-balance';
    agents[t.from] = { ...from, balance: from.balance - t.amount };
    if (t.to === undefined) {
      if (treasury === undefined) return 'settlement-no-treasury';
      treasury += t.amount;
    } else {
      const to = agents[t.to];
      if (to === undefined || t.to === t.from) return 'settlement-unknown-payee';
      agents[t.to] = { ...to, balance: to.balance + t.amount };
    }
  }
  return { agents, ...(treasury === undefined ? {} : { treasury }) };
}

/** One settlement event, decided on the current projection: every transfer is paid, or none. */
export function agreementSettlementEvent(input: {
  readonly projection: WorldProjection;
  readonly ref: string;
  readonly reason: AgreementSettlementPayload['reason'];
  readonly transfers: readonly {
    readonly from: string;
    readonly to?: string;
    readonly amount: number;
  }[];
  readonly requestId: string;
  readonly simulationId: string;
  readonly nextSequence: number;
}):
  | { readonly accepted: true; readonly event: WorldEvent }
  | { readonly accepted: false; readonly reason: string } {
  if (input.transfers.length === 0) return no('settlement-empty');
  const outcome = settle(input.projection, input.transfers);
  if (typeof outcome === 'string') return no(outcome);
  const eventId = `${input.requestId}:settlement`;
  const transfers = input.transfers.map((t, index) => ({
    from: t.from,
    ...(t.to === undefined ? {} : { to: t.to }),
    amount: t.amount,
    transaction: createMoneyTransfer({
      transactionId: `${eventId}:${index}`,
      reason: `agreement-${input.reason}`,
      from: economicAccount('agent', t.from),
      to:
        t.to === undefined
          ? economicAccount('treasury', 'public-treasury')
          : economicAccount('agent', t.to),
      amount: t.amount,
    }),
  }));
  return {
    accepted: true,
    // eslint-disable-next-line no-restricted-syntax -- validated envelope boundary: the payload satisfies its declared type
    event: createEventEnvelope({
      id: eventId,
      simulationId: input.simulationId,
      type: 'ResidentAgreementSettled' as const,
      sequence: input.nextSequence,
      occurredAt: input.projection.clock.now,
      payload: {
        policyVersion: AGREEMENT_SETTLEMENT_VERSION,
        ref: input.ref,
        reason: input.reason,
        transfers,
      } satisfies AgreementSettlementPayload,
    }) as unknown as WorldEvent,
  };
}

/** Re-checks the recorded transfers on the pre-state, then moves exactly them. */
export function applyAgreementSettlementProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ResidentAgreementSettled') return undefined;
  const p = e.payload;
  if (p.policyVersion !== AGREEMENT_SETTLEMENT_VERSION || e.occurredAt !== w.clock.now)
    throw Error('invalid-agreement-settlement');
  for (const t of p.transfers) {
    assertMoneySupplyDelta({ transaction: t.transaction, moneySupplyDelta: 0 });
    const [debit, credit] = t.transaction.entries;
    if (
      debit?.account.accountId !== `agent:${t.from}` ||
      credit?.account.accountId !==
        (t.to === undefined ? 'treasury:public-treasury' : `agent:${t.to}`) ||
      credit.amount !== t.amount
    )
      throw Error('agreement-settlement-proof-mismatch');
  }
  const outcome = settle(w, p.transfers);
  if (typeof outcome === 'string') throw Error(`agreement-settlement-proof-mismatch:${outcome}`);
  return {
    ...w,
    agents: outcome.agents,
    ...(outcome.treasury === undefined ? {} : { treasury: outcome.treasury }),
  };
}

registerWorldEventApplier(applyAgreementSettlementProjection);
