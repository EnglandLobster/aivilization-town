/**
 * The `partnership-v1` mechanism (W2a Track H, RFC §4 D14).
 *
 * A partnership is a charter form, not a new aggregate. Contributions move real balances from the
 * partners' accounts into the firm; surplus is distributed by the charter's basis points. Both are
 * balanced domestic transfers, so circulating money never changes. The firm's own charters and the
 * shared `authority` kernel decide who may act for it; this module only computes the money and the
 * shares, and never invents cash or a member.
 *
 * Pure: no I/O, no wall clock, no randomness.
 */
import { economicAccount, type AccountingTransaction } from '@aivilization/economy';
import { assertPartnershipTerms, type PartnershipTerms } from '../partnership';

const refuse = (reason: string): { readonly accepted: false; readonly reason: string } => ({
  accepted: false,
  reason,
});
