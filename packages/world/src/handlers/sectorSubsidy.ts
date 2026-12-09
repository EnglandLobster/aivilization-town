/**
 * `sector-tax-v2` subsidy handler (Track V, RFC §4 D13).
 *
 * A negative classified rate is a subsidy. It is planned against the named budget account's current
 * balance: a sufficient balance pays a balanced domestic transfer and leaves the circulating supply
 * unchanged; a shortfall produces a refusal fact and no money movement. This handler never mints,
 * never overdraws and never borrows (W2a has no public debt).
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  planSectorSubsidyPayment,
  type SectorSubsidyRecipientKind,
  type SectorTaxScheduleV2,
} from '@aivilization/economy';
import type { WorldProjection } from '../projection';
import type { W2AEventOf } from '../w2aEvents';
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';

export type SectorSubsidyPlan =
  | { readonly status: 'none' }
  | {
      readonly status: 'refused';
      readonly reason: string;
      readonly event: W2AEventOf<'SectorSubsidyRefused'>;
    }
  | { readonly status: 'paid'; readonly event: W2AEventOf<'SectorSubsidyPaid'> };

/** The budget account balance another slice already owns; missing means zero. */
export function budgetBalanceOf(projection: WorldProjection, budgetAccountId: string): number {
  return projection.publicBudget?.serviceBalances[budgetAccountId] ?? 0;
}

/**
 * Plan one subsidy period. `base` is the assessed tax base (a sale or output value); the rate,
 * threshold and budget account come from the definition's schedule, never from the recipient.
 */
export function planSectorSubsidy(input: {
  readonly schedule: SectorTaxScheduleV2;
  readonly industryTag: string;
  readonly base: number;
  readonly budgetAccountId: string;
  readonly recipientId: string;
  readonly recipientKind: SectorSubsidyRecipientKind;
  readonly period: string;
  readonly at: number;
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): SectorSubsidyPlan {
  const available = budgetBalanceOf(input.projection, input.budgetAccountId);
  const decision = planSectorSubsidyPayment({
    schedule: input.schedule,
    industryTag: input.industryTag,
    base: input.base,
    budgetAccountId: input.budgetAccountId,
    budgetBalance: available,
    recipientId: input.recipientId,
    recipientKind: input.recipientKind,
    paymentId: input.requestId,
  });
  if (decision.status === 'none') return { status: 'none' };
  if (decision.status === 'refused') {
    return {
      status: 'refused',
      reason: decision.reason,
      event: createEventEnvelope({
        id: `${input.requestId}:sector-subsidy-refused`,
        simulationId: input.simulationId,
        commandId: input.requestId,
        type: 'SectorSubsidyRefused',
        occurredAt: input.at,
        sequence: input.nextSequence,
        payload: {
          industryTag: input.industryTag,
          period: input.period,
          budgetAccountId: input.budgetAccountId,
          recipientId: input.recipientId,
          requestedAmount: decision.assessment?.amount ?? 0,
          available,
          reason: decision.reason,
          at: input.at,
        },
      }),
    };
  }
  // Rebuild the transaction through the shared economy helper so the payload carries the exact
  // balanced transfer the applier re-checks; the decision's transaction is already balanced.
  const transaction = createMoneyTransfer({
    transactionId: decision.transaction.transactionId,
    reason: 'sector-subsidy',
    from: economicAccount('public-service', input.budgetAccountId),
    to: economicAccount(input.recipientKind, input.recipientId),
    amount: decision.assessment.amount,
  });
  return {
    status: 'paid',
    event: createEventEnvelope({
      id: `${input.requestId}:sector-subsidy-paid`,
      simulationId: input.simulationId,
      commandId: input.requestId,
      type: 'SectorSubsidyPaid',
      occurredAt: input.at,
      sequence: input.nextSequence,
      payload: {
        industryTag: input.industryTag,
        period: input.period,
        amount: decision.assessment.amount,
        budgetAccountId: input.budgetAccountId,
        recipientId: input.recipientId,
        at: input.at,
        transaction,
      },
    }),
  };
}
