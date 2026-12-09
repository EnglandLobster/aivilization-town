/**
 * `credit-guarantee-v1` contract (W2a.1): a third party's agreed obligation on a loan.
 *
 * A guarantee transfers only existing balances on breach, along the guarantee chain; the guaranteed
 * amount never exceeds the agreed cap. Visibility is part of the privacy matrix: a guarantor sees
 * whom they guaranteed, but not whom the debtor guaranteed in turn. Narrowing this after launch
 * would be a semantic change, so it is frozen here (RFC §4 D14).
 *
 * Shape and the visibility predicate only; recourse arrives with Track H.
 */

export const CREDIT_GUARANTEE_VERSION = 'credit-guarantee-v1' as const;
export type CreditGuaranteeVersion = typeof CREDIT_GUARANTEE_VERSION;

/** One guarantee: guarantor, debtor, creditor and the cap the guarantor agreed to. */
export type GuaranteeTerms = {
  readonly version: CreditGuaranteeVersion;
  readonly guaranteeId: string;
  readonly contractId: string;
  readonly guarantorId: string;
  readonly debtorId: string;
  readonly creditorId: string;
  /** The largest amount recourse may take from the guarantor's existing balance. */
  readonly maxAmount: number;
  readonly agreedAt: number;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** The parties that may see a guarantee at all. */
export function guaranteeParties(terms: GuaranteeTerms): readonly string[] {
  return [terms.guarantorId, terms.debtorId, terms.creditorId];
}

/**
 * True only for a party to this guarantee. A guarantor never sees a second-layer guarantee the
 * debtor gave to someone else: visibility is per contract, not per person.
 */
export function canViewGuarantee(terms: GuaranteeTerms, viewerId: string): boolean {
  return guaranteeParties(terms).includes(viewerId);
}

/** Throws `invalid-guarantee:<detail>`. */
export function assertGuaranteeTerms(terms: GuaranteeTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-guarantee:shape');
  if (terms.version !== CREDIT_GUARANTEE_VERSION)
    throw new Error(`invalid-guarantee:version:${String(terms.version)}`);
  if (!isName(terms.guaranteeId) || !isName(terms.contractId))
    throw new Error('invalid-guarantee:id');
  if (!isName(terms.guarantorId) || !isName(terms.debtorId) || !isName(terms.creditorId))
    throw new Error('invalid-guarantee:party');
  const parties = new Set([terms.guarantorId, terms.debtorId, terms.creditorId]);
  if (parties.size !== 3) throw new Error('invalid-guarantee:party-collision');
  if (
    typeof terms.maxAmount !== 'number' ||
    !Number.isFinite(terms.maxAmount) ||
    terms.maxAmount < 0
  )
    throw new Error('invalid-guarantee:max-amount');
  if (!Number.isSafeInteger(terms.agreedAt) || terms.agreedAt < 0)
    throw new Error('invalid-guarantee:agreed-at');
}
