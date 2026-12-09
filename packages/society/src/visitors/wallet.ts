/**
 * The non-resident boundary wallet (Track V, RFC §4 D10).
 *
 * A visitor's wallet is an account outside the town's circulating money set. While the visitor is
 * in town every purchase is an export of a service or a good: the seller is paid from the boundary
 * wallet and the circulating supply grows by exactly that amount. The leftover never enters: at
 * departure the wallet simply stops being referenced, so the boundary balance is conserved without
 * a burn, a mint or a transfer into a domestic account.
 */

export const VISITOR_WALLET_VERSION = 'visitor-boundary-wallet-v1' as const;
export type VisitorWalletVersion = typeof VISITOR_WALLET_VERSION;

export type VisitorBoundaryWallet = {
  readonly version: VisitorWalletVersion;
  readonly walletId: string;
  readonly balance: number;
};

export type VisitorSpendDecision =
  | { readonly accepted: true; readonly remaining: number; readonly amount: number }
  | { readonly accepted: false; readonly reason: string };

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-visitor-wallet:<detail>`. */
export function assertVisitorBoundaryWallet(wallet: VisitorBoundaryWallet): void {
  if (wallet === null || typeof wallet !== 'object' || Array.isArray(wallet))
    throw new Error('invalid-visitor-wallet:shape');
  if (wallet.version !== VISITOR_WALLET_VERSION)
    throw new Error(`invalid-visitor-wallet:version:${String(wallet.version)}`);
  if (!isName(wallet.walletId)) throw new Error('invalid-visitor-wallet:id');
  if (!Number.isFinite(wallet.balance) || wallet.balance < 0)
    throw new Error('invalid-visitor-wallet:balance');
}

/**
 * Decide one in-town purchase from a boundary wallet. Only the visitor's own balance bounds it;
 * no domestic account is touched here (the world handler builds the export transaction).
 */
export function decideVisitorSpend(input: {
  readonly wallet: VisitorBoundaryWallet;
  readonly amount: number;
}): VisitorSpendDecision {
  assertVisitorBoundaryWallet(input.wallet);
  if (!Number.isFinite(input.amount) || input.amount <= 0)
    return { accepted: false, reason: 'visitor-spend-invalid-amount' };
  if (input.amount > input.wallet.balance)
    return { accepted: false, reason: 'visitor-wallet-insufficient' };
  return {
    accepted: true,
    amount: input.amount,
    remaining: input.wallet.balance - input.amount,
  };
}

/** The balance a departing visitor takes home; it never was part of the town's circulation. */
export function visitorDepartureLeftover(wallet: VisitorBoundaryWallet): number {
  assertVisitorBoundaryWallet(wallet);
  return wallet.balance;
}
