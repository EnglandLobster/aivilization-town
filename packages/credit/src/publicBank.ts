import type { CreditPolicy } from './policy';

/**
 * The three town-bank values a public decision may set (public-offices-v1: the bank governor's
 * lever, also open to the direct procedure). Everything else in the credit policy stays as founded.
 * A change applies from the next accrual: deposit interest at the next daily settlement, the loan
 * rate to loans issued afterwards (an issued loan keeps the rate it was contracted at), the
 * reserve ratio to the next loan decision. Nothing already settled is recomputed.
 */
export const PUBLIC_BANK_RATES_POLICY = {
  version: 'public-bank-rates-v1',
  bounds: {
    depositDailyInterestRate: { min: 0, max: 0.01 },
    loanDailyInterestRate: { min: 0, max: 0.05 },
    reserveRatio: { min: 0.1, max: 1 },
  },
} as const;
export type PublicBankTerms = {
  readonly depositDailyInterestRate: number;
  readonly loanDailyInterestRate: number;
  readonly reserveRatio: number;
};
export type PublicBankSource =
  | { readonly kind: 'founding' }
  | {
      readonly kind: 'public-decision';
      readonly proposalId: string;
      readonly actorId: string;
      readonly procedureRevision: number;
    };
export type PublicBankState = {
  readonly policyVersion: typeof PUBLIC_BANK_RATES_POLICY.version;
  readonly revision: number;
  readonly terms: PublicBankTerms;
  readonly changedAt: number;
  readonly source: PublicBankSource;
};
export type PublicBankChanged = {
  readonly previousRevision: number;
  readonly next: PublicBankState;
};
const KEYS = ['depositDailyInterestRate', 'loanDailyInterestRate', 'reserveRatio'] as const;

/** Exact keys, each within its bound, and deposits never paid more than loans earn. */
export function assertPublicBankTerms(t: PublicBankTerms): void {
  const ok =
    !!t &&
    typeof t === 'object' &&
    !Array.isArray(t) &&
    Object.keys(t).length === KEYS.length &&
    KEYS.every((k) => {
      const v = t[k],
        b = PUBLIC_BANK_RATES_POLICY.bounds[k];
      return typeof v === 'number' && Number.isFinite(v) && v >= b.min && v <= b.max;
    }) &&
    t.depositDailyInterestRate <= t.loanDailyInterestRate;
  if (!ok) throw Error('invalid-public-bank-terms');
}
export function publicBankTermsOf(policy: CreditPolicy): PublicBankTerms {
  return {
    depositDailyInterestRate: policy.depositDailyInterestRate,
    loanDailyInterestRate: policy.loanDailyInterestRate,
    reserveRatio: policy.reserveRatio,
  };
}
/** The founding values, recorded so a later change can be reversed to them. */
export function initialPublicBank(policy: CreditPolicy, at: number): PublicBankState {
  const terms = publicBankTermsOf(policy);
  assertPublicBankTerms(terms);
  return {
    policyVersion: PUBLIC_BANK_RATES_POLICY.version,
    revision: 1,
    terms,
    changedAt: at,
    source: { kind: 'founding' },
  };
}
export function decidePublicBankChange(input: {
  readonly state: PublicBankState;
  readonly expectedRevision: number;
  readonly terms: PublicBankTerms;
  readonly at: number;
  readonly source: Extract<PublicBankSource, { kind: 'public-decision' }>;
}): PublicBankChanged {
  assertPublicBankTerms(input.terms);
  if (input.expectedRevision !== input.state.revision) throw Error('public-bank-revision-conflict');
  return {
    previousRevision: input.state.revision,
    next: {
      policyVersion: PUBLIC_BANK_RATES_POLICY.version,
      revision: input.state.revision + 1,
      terms: { ...input.terms },
      changedAt: input.at,
      source: { ...input.source },
    },
  };
}
export function applyPublicBankChange(
  state: PublicBankState,
  change: PublicBankChanged,
): PublicBankState {
  assertPublicBankTerms(change.next.terms);
  if (
    change.previousRevision !== state.revision ||
    change.next.revision !== state.revision + 1 ||
    change.next.policyVersion !== PUBLIC_BANK_RATES_POLICY.version ||
    change.next.changedAt < state.changedAt
  )
    throw Error('invalid-public-bank-change');
  return structuredClone(change.next);
}
/** The credit policy in force: the founded policy with the three publicly set values. */
export function creditPolicyWithPublicBank(
  policy: CreditPolicy,
  state: PublicBankState | undefined,
): CreditPolicy {
  return state ? { ...policy, ...state.terms } : policy;
}
