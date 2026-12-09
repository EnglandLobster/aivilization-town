/**
 * The real pension payout handler (Track V, RFC §4 D16, §7 Track V).
 *
 * Track P decides that a resident retired and names a schedule id. This handler turns that fact
 * plus the definition's age/insurance-class schedule into one external transfer posting. The money
 * enters from the outside pension fund, so the circulating supply rises by exactly the benefit and
 * no treasury account and no mint is involved.
 */
import { createEventEnvelope } from '@aivilization/sim-core';
import { decidePensionTransfer, type PensionSchedule } from '@aivilization/economy';
import type { WorldProjection } from '../projection';
import type { W2AEventOf } from '../w2aEvents';

export type PensionTransferPlan =
  | { readonly accepted: true; readonly event: W2AEventOf<'TransferSchedulePosted'> }
  | { readonly accepted: false; readonly reason: string };

export type PensionPayoutInput = {
  readonly schedule: PensionSchedule;
  readonly scheduleId: string;
  readonly residentId: string;
  /** The definition's insured class for this resident. */
  readonly insuranceClass: string;
  readonly ageDays: number;
  /** The retirement instant Track P's fact recorded. */
  readonly retiredAt: number;
  readonly at: number;
  readonly projection: WorldProjection;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

/**
 * The benefit due exactly at `at`, if any. Before the retirement instant, between period
 * boundaries, or for an unknown cohort the plan is a stable refusal and no event is emitted.
 */
export function planPensionTransfer(input: PensionPayoutInput): PensionTransferPlan {
  if (input.projection.agents[input.residentId] === undefined)
    return { accepted: false, reason: 'pension-unknown-resident' };
  const decision = decidePensionTransfer({
    schedule: input.schedule,
    scheduleId: input.scheduleId,
    residentId: input.residentId,
    insuranceClass: input.insuranceClass,
    ageDays: input.ageDays,
    retiredAt: input.retiredAt,
    at: input.at,
  });
  if (!decision.accepted) return { accepted: false, reason: decision.reason };
  return {
    accepted: true,
    event: createEventEnvelope({
      id: `${input.requestId}:pension-posted`,
      simulationId: input.simulationId,
      commandId: input.requestId,
      type: 'TransferSchedulePosted',
      occurredAt: input.at,
      sequence: input.nextSequence,
      payload: {
        scheduleId: decision.scheduleId,
        kind: 'pension',
        beneficiaryId: decision.residentId,
        period: decision.period,
        amount: decision.amount,
        at: decision.dueAt,
        transaction: decision.transaction,
      },
    }),
  };
}
