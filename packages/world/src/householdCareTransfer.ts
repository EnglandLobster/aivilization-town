/**
 * One checked paired-cash movement for household care. Voluntary, scheduled and replay paths use
 * the same validator so a writer can never stage a transfer the reducer will reject (or vice versa).
 * The tolerance is in town currency units and only absorbs floating-point representation noise.
 */
export type HouseholdCareTransferCheck =
  | {
      readonly ok: true;
      readonly payerAfter: number;
      readonly beneficiaryAfter: number;
    }
  | { readonly ok: false; readonly reason: string };

export function validateHouseholdCareTransfer(
  payerBefore: number,
  beneficiaryBefore: number,
  amount: number,
): HouseholdCareTransferCheck {
  if (![payerBefore, beneficiaryBefore, amount].every((v) => Number.isFinite(v)))
    return { ok: false, reason: 'household-care-non-finite' };
  if (amount <= 0) return { ok: false, reason: 'household-care-amount-not-positive' };
  if (payerBefore < amount) return { ok: false, reason: 'household-care-payer-insufficient' };
  const payerAfter = payerBefore - amount;
  const beneficiaryAfter = beneficiaryBefore + amount;
  if (!(payerAfter >= 0)) return { ok: false, reason: 'household-care-payer-negative' };
  const payerDelta = payerBefore - payerAfter;
  const beneficiaryDelta = beneficiaryAfter - beneficiaryBefore;
  const tolerance = 1e-9;
  if (
    !(payerDelta > 0) ||
    !(beneficiaryDelta > 0) ||
    Math.abs(payerDelta - amount) > tolerance ||
    Math.abs(beneficiaryDelta - amount) > tolerance ||
    Math.abs(payerDelta - beneficiaryDelta) > tolerance
  )
    return { ok: false, reason: 'household-care-unrepresentable-amount' };
  return { ok: true, payerAfter, beneficiaryAfter };
}
