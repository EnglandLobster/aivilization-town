import { refusal, roundCents } from '@aivilization/sim-core';
import type { EnterpriseDomainEvent } from './aggregate';
import {
  assertValidEnterpriseState,
  normalizeEnterpriseState,
  type EnterpriseState,
} from './model';

/**
 * Closure dividend tax (E-08). An owner-initiated closure returns the firm's
 * cash and stock to its holders; the part of that return which is
 * accumulated profit (positive retained earnings) is a dividend in substance
 * and is taxed like one, so closing a firm is never a cheaper way to take
 * profit out than the scheduled dividend.
 *
 * Rate: tax = returned profit × dividendTaxRate. A scheduled dividend D costs
 * the firm D + D × rate, so taking profit P out by dividends costs between
 * P × rate / (1 + rate) (small payout ratios, the tax also drawn from profit)
 * and P × rate (payout ratio 1, the tax drawn from capital). Closure charges
 * the upper end, so it is never cheaper than any dividend route. Paid-in
 * capital comes back untaxed.
 *
 * The tax is paid from the firm's cash before distribution (the world records
 * it as `EnterpriseTaxRecorded` + a treasury transfer, then distributes the
 * remaining balance with `enterpriseCapitalDistributions`). When profit is
 * held as stock and cash cannot cover the tax, the uncovered part is reported,
 * not invented.
 *
 * Owner-departure closures burn the firm's assets (nothing is returned), so
 * they owe no closure tax.
 */
export const ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY = {
  version: 'enterprise-closure-dividend-tax-v1',
  base: 'positive-retained-earnings-returned-at-closure',
  rate: 'dividend-tax-rate-on-returned-profit',
  payment: 'from-cash-before-distribution',
} as const;

export type EnterpriseClosureDividendTaxPolicy = typeof ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY;

export type EnterpriseClosureDividendTaxAssessment = {
  readonly policyVersion: EnterpriseClosureDividendTaxPolicy['version'];
  readonly dividendTaxRate: number;
  readonly closingBalance: number;
  /** Market value of closing inventory the caller supplied (0 when omitted). */
  readonly inventoryValue: number;
  /** min(max(0, retainedEarnings), closingBalance + inventoryValue). */
  readonly taxableProfit: number;
  /** taxableProfit × dividendTaxRate in whole cents, before the cash cap. */
  readonly taxDue: number;
  /** The part of taxDue the firm's cash pays (≤ closingBalance). */
  readonly tax: number;
  /** taxDue − tax: profit held as stock that cash could not cover. */
  readonly uncoveredTax: number;
  /** Cash left for holders after the tax: closingBalance − tax. */
  readonly netReturnedBalance: number;
};

export function assertEnterpriseClosureDividendTaxPolicy(
  policy: EnterpriseClosureDividendTaxPolicy,
): void {
  const expected = Object.entries(ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY);
  if (
    Object.keys(policy).length !== expected.length ||
    expected.some(
      ([key, value]) => policy[key as keyof EnterpriseClosureDividendTaxPolicy] !== value,
    )
  ) {
    throw new Error('unsupported-enterprise-closure-dividend-tax-policy');
  }
}

export function assessEnterpriseClosureDividendTax(input: {
  readonly enterprise: EnterpriseState;
  /** The town tax policy's `dividendTaxRate` (the same rate scheduled dividends pay). */
  readonly dividendTaxRate: number;
  /** Optional market value of the closing inventory; omitted values stock at 0. */
  readonly inventoryValue?: number;
  readonly policy: EnterpriseClosureDividendTaxPolicy;
}): EnterpriseClosureDividendTaxAssessment {
  assertEnterpriseClosureDividendTaxPolicy(input.policy);
  if (
    !Number.isFinite(input.dividendTaxRate) ||
    input.dividendTaxRate < 0 ||
    input.dividendTaxRate > 1
  ) {
    throw new Error('dividendTaxRate must be in [0, 1]');
  }
  const inventoryValue = input.inventoryValue ?? 0;
  if (!Number.isFinite(inventoryValue) || inventoryValue < 0) {
    throw new Error('inventoryValue must be non-negative finite');
  }
  assertValidEnterpriseState(input.enterprise);
  const enterprise = normalizeEnterpriseState(input.enterprise);
  if (enterprise.status === 'closed') throw new Error(refusal('enterprise is already closed'));
  const closingBalance = enterprise.balance;
  const taxableProfit = Math.min(
    Math.max(0, enterprise.retainedEarnings ?? 0),
    closingBalance + inventoryValue,
  );
  // Money is whole cents, and so is a tax.
  const taxDue = roundCents(taxableProfit * input.dividendTaxRate);
  const tax = Math.min(taxDue, closingBalance);
  return {
    policyVersion: input.policy.version,
    dividendTaxRate: input.dividendTaxRate,
    closingBalance,
    inventoryValue,
    taxableProfit,
    taxDue,
    tax,
    uncoveredTax: taxDue - tax,
    netReturnedBalance: closingBalance - tax,
  };
}

/**
 * The enterprise-side fact for the closure tax: one `EnterpriseTaxRecorded`
 * (cash and retained earnings fall by the tax) to fold before
 * `EnterpriseClosed`, or nothing when no tax is due.
 */
export function enterpriseClosureTaxEvents(
  assessment: EnterpriseClosureDividendTaxAssessment,
): readonly EnterpriseDomainEvent[] {
  return assessment.tax > 0 ? [{ type: 'EnterpriseTaxRecorded', amount: assessment.tax }] : [];
}
