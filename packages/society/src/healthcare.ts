import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { roundCents } from '@aivilization/economy';
export type MedicalTreatmentCostPolicy = {
  readonly currencyCostPerSecond: number;
};

/**
 * town-clinic-v1: care is given at a clinic (a place of kind `healthcare`) by its staff, residents
 * holding one of `staffOccupations` who are there and awake; the patient's fee is the public
 * clinic's income, paid into the treasury that pays its staff. Absent: the legacy consultation
 * anywhere, its fee leaving the town.
 */
export type ClinicTerms = {
  readonly version: 'town-clinic-v1';
  readonly staffOccupations: readonly string[];
};

/** Throws `invalid-clinic-terms`. */
export function assertClinicTerms(terms: ClinicTerms): void {
  if (
    terms === null ||
    typeof terms !== 'object' ||
    terms.version !== 'town-clinic-v1' ||
    !Array.isArray(terms.staffOccupations) ||
    terms.staffOccupations.length === 0 ||
    !terms.staffOccupations.every((o) => typeof o === 'string' && o.trim() === o && o !== '') ||
    new Set(terms.staffOccupations).size !== terms.staffOccupations.length
  )
    throw new Error('invalid-clinic-terms');
}

export type MedicalTreatmentCostDecision =
  | {
      readonly status: 'charged';
      readonly amount: number;
      readonly previousBalance: number;
      readonly nextBalance: number;
    }
  | {
      readonly status: 'uncharged';
      readonly reason: 'zero-cost';
    }
  | {
      readonly status: 'rejected';
      readonly reason: 'insufficient-balance' | 'policy-invalid';
      readonly detail: RefusalReason;
    };

export function evaluateMedicalTreatmentCost(input: {
  readonly balance: number;
  readonly durationSeconds: number;
  readonly policy: MedicalTreatmentCostPolicy;
}): MedicalTreatmentCostDecision {
  if (!isNonNegativeFinite(input.balance)) {
    return reject('policy-invalid', 'balance must be non-negative');
  }
  if (!isNonNegativeFinite(input.durationSeconds)) {
    return reject('policy-invalid', 'durationSeconds must be non-negative');
  }
  if (!isNonNegativeFinite(input.policy.currencyCostPerSecond)) {
    return reject('policy-invalid', 'currencyCostPerSecond must be non-negative');
  }

  const amount = roundCents(input.durationSeconds * input.policy.currencyCostPerSecond);
  if (amount === 0) {
    return { status: 'uncharged', reason: 'zero-cost' };
  }
  if (input.balance < amount) {
    return reject(
      refusal('insufficient-balance'),
      refusal('balance-short', { requiredCents: amount, availableCents: input.balance }),
    );
  }

  return {
    status: 'charged',
    amount,
    previousBalance: input.balance,
    nextBalance: input.balance - amount,
  };
}

function reject(
  reason: 'insufficient-balance' | 'policy-invalid',
  detail: RefusalReason,
): MedicalTreatmentCostDecision {
  return { status: 'rejected', reason, detail };
}

function isNonNegativeFinite(value: number): boolean {
  return Number.isFinite(value) && value >= 0;
}
