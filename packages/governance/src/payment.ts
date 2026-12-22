import { refusal } from '@aivilization/sim-core';
import { PUBLIC_PAYMENTS_GRANT, type PublicGovernanceState } from './model';
import { assertPublicGrant } from './validation';
/** Explicit trusted extension at town creation; a resident procedure cannot grant itself spending power. */
export function enablePublicPaymentsAuthority(state: PublicGovernanceState): PublicGovernanceState {
  if (state.grant.payments) throw Error('public-payments-already-enabled');
  const grant = {
    ...state.grant,
    actions: [...state.grant.actions, 'pay' as const],
    payments: PUBLIC_PAYMENTS_GRANT,
  };
  assertPublicGrant(grant);
  return { ...state, grant };
}
/**
 * The whole approved amount moves, or nothing does: no partial payment and no public debt. The
 * application supplies the current source balance and whether the named recipient can receive.
 */
export function decidePublicPaymentFunding(input: {
  readonly amount: number;
  readonly sourceBalance: number | undefined;
  readonly recipientAvailable: boolean;
}): { readonly accepted: true } | { readonly accepted: false; readonly reason: string } {
  if (input.sourceBalance === undefined)
    return { accepted: false, reason: refusal('public-payment-source-not-found') };
  if (!input.recipientAvailable)
    return { accepted: false, reason: refusal('public-payment-recipient-not-available') };
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    return { accepted: false, reason: 'invalid-public-payment-amount' };
  if (input.sourceBalance < input.amount)
    return { accepted: false, reason: refusal('public-payment-source-insufficient') };
  return { accepted: true };
}
