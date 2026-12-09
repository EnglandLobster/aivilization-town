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

/** One committed distribution, kept for audit and replay. */
export type PartnershipDistribution = {
  readonly partnershipId: string;
  readonly enterpriseId: string;
  readonly total: number;
  readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
  readonly at: number;
};

/** The membership facts a partnership has committed. */
export type PartnershipLedger = {
  readonly partnerships: Readonly<Record<string, PartnershipTerms>>;
  readonly contributions: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly distributions: readonly PartnershipDistribution[];
};

export type PartnershipDecision<T> =
  | { readonly accepted: true; readonly value: T }
  | { readonly accepted: false; readonly reason: string };

const refuse = (reason: string): { readonly accepted: false; readonly reason: string } => ({
  accepted: false,
  reason,
});

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** A founding ledger: definition terms applied as committed facts, with no contributions yet. */
export function createPartnershipLedger(
  partnerships: Readonly<Record<string, PartnershipTerms>> = {},
): PartnershipLedger {
  for (const terms of Object.values(partnerships)) assertPartnershipTerms(terms);
  return { partnerships: { ...partnerships }, contributions: {}, distributions: [] };
}

/** The charter shares as integer micro-units, allocated by largest remainder deterministically. */
export function partnershipShareAmounts(
  terms: PartnershipTerms,
  total: number,
): readonly { readonly memberId: string; readonly amount: number }[] {
  assertPartnershipTerms(terms);
  if (!isFiniteNonNegative(total)) throw new Error('invalid-partnership-distribution:total');
  const scale = 1_000_000;
  const units = Math.round(total * scale);
  const members = [...terms.members].sort((left, right) =>
    left.memberId < right.memberId ? -1 : left.memberId > right.memberId ? 1 : 0,
  );
  const raw = members.map((member) => ({
    member,
    exact: (units * member.profitShareBps) / 10_000,
  }));
  const floors = raw.map((entry) => ({
    memberId: entry.member.memberId,
    units: Math.floor(entry.exact),
    remainder: entry.exact - Math.floor(entry.exact),
  }));
  let left = units - floors.reduce((sum, entry) => sum + entry.units, 0);
  const order = [...floors].sort((a, b) =>
    b.remainder === a.remainder
      ? a.memberId < b.memberId
        ? -1
        : a.memberId > b.memberId
          ? 1
          : 0
      : b.remainder - a.remainder,
  );
  for (const entry of order) {
    if (left <= 0) break;
    entry.units += 1;
    left -= 1;
  }
  return floors.map((entry) => ({
    memberId: entry.memberId,
    amount: entry.units / scale,
  }));
}

/**
 * The balanced transfer that moves every partner's committed contribution into the firm. The firm
 * is credited once; each partner is debited their own contribution. A member without a balance is
 * the application layer's problem (it must refuse before committing); the arithmetic is exact.
 */
export function partnershipContributionTransaction(input: {
  readonly partnershipId: string;
  readonly enterpriseId: string;
  readonly terms: PartnershipTerms;
}): PartnershipDecision<AccountingTransaction> {
  if (!isName(input.partnershipId)) return refuse('partnership:invalid-id');
  if (!isName(input.enterpriseId)) return refuse('partnership:invalid-enterprise');
  try {
    assertPartnershipTerms(input.terms);
  } catch (error) {
    return refuse(`partnership:${error instanceof Error ? error.message : String(error)}`);
  }
  const total = input.terms.members.reduce((sum, member) => sum + member.contribution, 0);
  if (total <= 0) return refuse('partnership:no-contribution');
  const entries = input.terms.members
    .filter((member) => member.contribution > 0)
    .map((member) => ({
      account: economicAccount('agent', member.memberId),
      amount: -member.contribution,
    }));
  entries.push({
    account: economicAccount('enterprise', input.enterpriseId),
    amount: total,
  });
  return {
    accepted: true,
    value: {
      transactionId: `partnership:${input.partnershipId}:contributions`,
      reason: 'partnership-contribution',
      entries,
    },
  };
}

/**
 * The balanced transfer that pays a surplus to the members by their charter shares. The firm is
 * debited the total and the members are credited their shares; the shares always sum to the total.
 */
export function partnershipDistributionTransaction(input: {
  readonly partnershipId: string;
  readonly enterpriseId: string;
  readonly terms: PartnershipTerms;
  readonly total: number;
  readonly at: number;
}): PartnershipDecision<{
  readonly shares: readonly { readonly memberId: string; readonly amount: number }[];
  readonly transaction: AccountingTransaction;
}> {
  if (!isName(input.partnershipId)) return refuse('partnership:invalid-id');
  if (!isName(input.enterpriseId)) return refuse('partnership:invalid-enterprise');
  if (!Number.isSafeInteger(input.at) || input.at < 0) return refuse('partnership:invalid-at');
  if (!isFiniteNonNegative(input.total)) return refuse('partnership:invalid-total');
  if (input.total === 0) return refuse('partnership:zero-total');
  try {
    assertPartnershipTerms(input.terms);
  } catch (error) {
    return refuse(`partnership:${error instanceof Error ? error.message : String(error)}`);
  }
  const shares = partnershipShareAmounts(input.terms, input.total);
  const entries = [
    { account: economicAccount('enterprise', input.enterpriseId), amount: -input.total },
    ...shares
      .filter((share) => share.amount > 0)
      .map((share) => ({
        account: economicAccount('agent', share.memberId),
        amount: share.amount,
      })),
  ];
  return {
    accepted: true,
    value: {
      shares,
      transaction: {
        transactionId: `partnership:${input.partnershipId}:distribution:${input.at}`,
        reason: 'partnership-distribution',
        entries,
      },
    },
  };
}

/** Register a formed partnership and record the contribution amounts each member paid. */
export function applyPartnershipFormed(
  ledger: PartnershipLedger,
  input: {
    readonly partnershipId: string;
    readonly terms: PartnershipTerms;
    readonly at: number;
  },
): PartnershipLedger {
  assertPartnershipTerms(input.terms);
  if (ledger.partnerships[input.partnershipId] !== undefined)
    throw new Error(`partnership:duplicate:${input.partnershipId}`);
  const contributions = Object.fromEntries(
    input.terms.members.map((member) => [member.memberId, member.contribution]),
  );
  return {
    ...ledger,
    partnerships: { ...ledger.partnerships, [input.partnershipId]: structuredClone(input.terms) },
    contributions: { ...ledger.contributions, [input.partnershipId]: contributions },
  };
}

/** Record one distribution; the shares must sum to the total it names. */
export function applyPartnershipDistribution(
  ledger: PartnershipLedger,
  distribution: PartnershipDistribution,
): PartnershipLedger {
  const terms = ledger.partnerships[distribution.partnershipId];
  if (terms === undefined) throw new Error(`partnership:unknown:${distribution.partnershipId}`);
  if (!isFiniteNonNegative(distribution.total) || distribution.total <= 0)
    throw new Error('partnership:invalid-distribution-total');
  const sum = distribution.shares.reduce((total, share) => total + share.amount, 0);
  if (Math.abs(sum - distribution.total) > 1e-9) throw new Error('partnership:shares-do-not-sum');
  for (const share of distribution.shares) {
    if (!terms.members.some((member) => member.memberId === share.memberId))
      throw new Error(`partnership:unknown-member:${share.memberId}`);
  }
  return { ...ledger, distributions: [...ledger.distributions, structuredClone(distribution)] };
}

/** True when the charter makes the members jointly liable. */
export function partnershipJointlyLiable(terms: PartnershipTerms): boolean {
  return terms.jointLiability;
}
