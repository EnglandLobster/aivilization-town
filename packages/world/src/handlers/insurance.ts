/**
 * `outside-insurance-v1` world handler (Track I1, RFC W2b §4 D7).
 *
 * The port prices and pays, but every unit leaves or enters through the boundary: a premium is an
 * `insurance-premium` outflow and a claim an `insurance-claim` inflow, both frozen BoP v3 classes.
 * The handler decides with the economy pricing/claims module and returns the event the applier
 * books. It reads committed facts only; the caller supplies the worst-state hazard rate the
 * `premises` law produced and the committed loss facts a claim cites.
 *
 * Rejections are stable reasons, never text judgements: `duplicate-cover`, `loss-fact-unknown`,
 * `subject-mismatch`, `outside-term`, `below-attachment`, `duplicate-claim`.
 */
import { type InsurancePolicy } from '@aivilization/economy';
import { type OutsideInsuranceTerms } from '@aivilization/economy';
import { createEventEnvelope, reasonOfError, type RefusalReason } from '@aivilization/sim-core';
import type { W2BEventOf } from '../w2bEvents';
import type { InsuranceBopFlow } from '../w2bEvents';

export type InsuranceEventContext = {
  readonly simulationId: string;
  readonly commandId: string;
  readonly issuedAt: number;
  readonly nextSequence: number;
};

function envelope<
  TType extends 'InsurancePolicyIssued' | 'InsuranceClaimSettled' | 'InsuranceClaimRefused',
>(
  context: InsuranceEventContext,
  type: TType,
  payload: W2BEventOf<TType>['payload'],
  offset: number,
): W2BEventOf<TType> {
  return createEventEnvelope({
    id: `${context.commandId}:event:${offset}`,
    simulationId: context.simulationId,
    commandId: context.commandId,
    type,
    payload,
    occurredAt: context.issuedAt,
    sequence: context.nextSequence + offset,
  });
}
