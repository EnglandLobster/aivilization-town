/**
 * `balance-of-payments-v1`: a pluggable, default-off read-side facility. The policy is recorded in
 * the manifest, so the town's state either carries the optional BoP sub-projection or does not.
 */
export const BALANCE_OF_PAYMENTS_VERSION = 'balance-of-payments-v1' as const;

export type BalanceOfPaymentsPolicy = {
  readonly version: typeof BALANCE_OF_PAYMENTS_VERSION;
};

export const BALANCE_OF_PAYMENTS_POLICY = {
  version: BALANCE_OF_PAYMENTS_VERSION,
} as const satisfies BalanceOfPaymentsPolicy;

export function assertBalanceOfPaymentsPolicy(policy: BalanceOfPaymentsPolicy): void {
  if (policy === null || typeof policy !== 'object')
    throw new Error('invalid-balance-of-payments-policy');
  if (policy.version !== BALANCE_OF_PAYMENTS_VERSION)
    throw new Error('invalid-balance-of-payments-policy');
}
