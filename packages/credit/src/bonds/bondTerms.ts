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
