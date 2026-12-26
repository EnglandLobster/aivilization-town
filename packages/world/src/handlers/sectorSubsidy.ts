/**
 * The subsidy of a trade: a negative rate in the town's classified schedule. It is paid out of the
 * treasury, as relief is, whole or not at all: a treasury that has not got it leaves a refusal on
 * record. Money moves between two accounts of the town, none is made.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import {
  createMoneyTransfer,
  economicAccount,
  sectorTaxLineForTag,
  type SectorTaxSchedule,
} from '@aivilization/economy';
import type { WorldProjection } from '../projection';
import { freeTreasuryCents } from '../superiorAdvance';
import type { W2AEventOf } from '../w2aEvents';

/** What a firm of the trade is paid for a period's sales, or why not; undefined: nothing is due. */
export function sectorSubsidyEvent(input: {
  readonly projection: WorldProjection;
  readonly schedule: SectorTaxSchedule;
  readonly industryTag: string;
  /** What it sold in the period, in cents. */
  readonly base: number;
  readonly enterpriseId: string;
  readonly period: string;
  readonly at: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
}): W2AEventOf<'SectorSubsidyPaid' | 'SectorSubsidyRefused'> | undefined {
  const { industryTag, base, enterpriseId: recipientId, period, at, requestId } = input;
  const line = sectorTaxLineForTag(input.schedule, industryTag);
  if (line === undefined || line.rate >= 0 || base <= line.threshold) return undefined;
  const amount = Math.round((base - line.threshold) * -line.rate);
  if (amount <= 0) return undefined;
  const envelope = {
    simulationId: input.simulationId,
    commandId: requestId,
    occurredAt: at,
    sequence: input.nextSequence,
  };
  const available = freeTreasuryCents(input.projection);
  if (amount > available)
    return createEventEnvelope({
      ...envelope,
      id: `${requestId}:sector-subsidy-refused`,
      type: 'SectorSubsidyRefused' as const,
      payload: {
        industryTag,
        period,
        recipientId,
        requestedAmount: amount,
        available,
        reason: 'sector-subsidy:treasury-short',
        at,
      },
    });
  return createEventEnvelope({
    ...envelope,
    id: `${requestId}:sector-subsidy-paid`,
    type: 'SectorSubsidyPaid' as const,
    payload: {
      industryTag,
      period,
      amount,
      recipientId,
      at,
      transaction: createMoneyTransfer({
        transactionId: `${requestId}:sector-subsidy`,
        reason: 'sector-subsidy',
        from: economicAccount('treasury', 'public-treasury'),
        to: economicAccount('enterprise', recipientId),
        amount,
      }),
    },
  });
}
