/**
 * `town-clinic-v1` (gen2): the fee for a consultation at the town clinic, as one world event.
 *
 * The clinic is public: its doctor and nurse hold public posts paid from the treasury, and a
 * patient's fee is the clinic's income into that same treasury (before, a consultation's fee left
 * the town to an outside account and no one at the clinic took part). One balanced transfer from
 * the patient to the treasury, re-checked on the pre-state by the applier; the money supply never
 * changes. The consultation itself (health, the illness ended, the time it takes) stays with
 * `AgentSeeDoctor`'s own events.
 */
import {
  assertMoneySupplyDelta,
  createMoneyTransfer,
  economicAccount,
  type AccountingTransaction,
} from '@aivilization/economy';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { registerWorldEventApplier } from './applierRegistry';

export const CLINIC_CARE_VERSION = 'town-clinic-v1';

export type ClinicFeeChargedPayload = {
  readonly policyVersion: typeof CLINIC_CARE_VERSION;
  readonly patientId: string;
  readonly placeId: string;
  /** The clinic's staff on duty who saw the patient (sorted). */
  readonly staffIds: readonly string[];
  /** Cents. */
  readonly amount: number;
  readonly transaction: AccountingTransaction;
};

/** The payload for a fee, or why it cannot be paid. */
export function clinicFeePayload(input: {
  readonly projection: WorldProjection;
  readonly eventId: string;
  readonly patientId: string;
  readonly placeId: string;
  readonly staffIds: readonly string[];
  readonly amount: number;
}): ClinicFeeChargedPayload | string {
  const w = input.projection;
  const patient = w.agents[input.patientId];
  if (patient === undefined) return 'clinic-unknown-patient';
  if (w.treasury === undefined) return 'see-doctor-clinic-without-treasury';
  if (!(Number.isSafeInteger(input.amount) && input.amount > 0)) return 'clinic-fee-amount';
  if (patient.balance < input.amount) return 'see-doctor-fee-unaffordable';
  return {
    policyVersion: CLINIC_CARE_VERSION,
    patientId: input.patientId,
    placeId: input.placeId,
    staffIds: [...input.staffIds],
    amount: input.amount,
    transaction: createMoneyTransfer({
      transactionId: `${input.eventId}:fee`,
      reason: 'clinic-fee',
      from: economicAccount('agent', input.patientId),
      to: economicAccount('treasury', 'public-treasury'),
      amount: input.amount,
    }),
  };
}

/** Re-checks the recorded fee on the pre-state, then moves exactly it. */
export function applyClinicFeeProjection(
  w: WorldProjection,
  e: WorldEvent,
): WorldProjection | undefined {
  if (e.type !== 'ClinicFeeCharged') return undefined;
  const p = e.payload;
  const patient = w.agents[p.patientId];
  assertMoneySupplyDelta({ transaction: p.transaction, moneySupplyDelta: 0 });
  const [debit, credit] = p.transaction.entries;
  if (
    p.policyVersion !== CLINIC_CARE_VERSION ||
    patient === undefined ||
    w.treasury === undefined ||
    patient.balance < p.amount ||
    debit?.account.accountId !== `agent:${p.patientId}` ||
    credit?.account.accountId !== 'treasury:public-treasury' ||
    credit.amount !== p.amount
  )
    throw Error('clinic-fee-proof-mismatch');
  return {
    ...w,
    agents: { ...w.agents, [p.patientId]: { ...patient, balance: patient.balance - p.amount } },
    treasury: w.treasury + p.amount,
  };
}

registerWorldEventApplier(applyClinicFeeProjection);
