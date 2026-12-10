/**
 * The public-bond instrument (RFC W3 §4 D7).
 *
 * `governance` owns whether a town may issue and under which ceiling; `credit` owns the bond as a
 * contract a holder can own, transfer and be paid on. The terms are public: face value, coupon,
 * term and the dedicated use. A bond is a domestic claim; outside subscription is a boundary flow
 * the port quotes under the external rate law.
 *
 * Wave 0 freezes the instrument shape and structural validators only.
 */

export const PUBLIC_BOND_VERSION = 'public-debt-v1' as const;
export type PublicBondVersion = typeof PUBLIC_BOND_VERSION;

export type PublicBondTerms = {
  readonly version: typeof PUBLIC_BOND_VERSION;
  readonly bondId: string;
  readonly issuerId: string;
  readonly faceValue: number;
  readonly couponBps: number;
  readonly termDays: number;
  /** What the proceeds may fund; the dedicated account receives them. */
  readonly useOfProceeds: readonly string[];
  readonly dedicatedAccountId?: string;
  readonly issuedAt: number;
};

/** One scheduled coupon or principal payment. */
export type PublicBondPayment = {
  readonly bondId: string;
  readonly dueAt: number;
  readonly coupon: number;
  readonly principal: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-public-bond-terms:<detail>`. */
export function assertPublicBondTerms(terms: PublicBondTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-bond-terms:shape');
  if (terms.version !== PUBLIC_BOND_VERSION) throw new Error('invalid-public-bond-terms:version');
  if (!isName(terms.bondId) || !isName(terms.issuerId))
    throw new Error('invalid-public-bond-terms:identity');
  if (!isAmount(terms.faceValue) || terms.faceValue <= 0)
    throw new Error('invalid-public-bond-terms:face-value');
  if (!isBps(terms.couponBps)) throw new Error('invalid-public-bond-terms:coupon');
  if (!Number.isSafeInteger(terms.termDays) || terms.termDays <= 0)
    throw new Error('invalid-public-bond-terms:term');
  if (!isArrayOf<string>(terms.useOfProceeds) || terms.useOfProceeds.length === 0)
    throw new Error('invalid-public-bond-terms:use-of-proceeds');
  if (!terms.useOfProceeds.every(isName)) throw new Error('invalid-public-bond-terms:use-line');
  if (terms.dedicatedAccountId !== undefined && !isName(terms.dedicatedAccountId))
    throw new Error('invalid-public-bond-terms:dedicated-account');
  if (!isTime(terms.issuedAt)) throw new Error('invalid-public-bond-terms:issued-at');
}
