export const BOP_FINANCIAL_CATEGORIES = [
  'financial:public-debt',
  'financial:lender-of-last-resort',
  'financial:deposit-insurance',
] as const;
export type BopFinancialCategory = (typeof BOP_FINANCIAL_CATEGORIES)[number];

/** The outside lender-of-last-resort window's account. */
export const LENDER_OF_LAST_RESORT_ACCOUNT_ID = 'external:lender-of-last-resort' as const;
/** The outside deposit-insurance fund's account. */
export const DEPOSIT_INSURANCE_FUND_ACCOUNT_ID = 'external:deposit-insurance-fund' as const;

const PUBLIC_DEBT_REASONS: readonly string[] = [
  'public-debt-subscription',
  'public-debt-outside-subscription',
  'public-debt-payment',
  'public-debt-receiver-advance',
  'public-debt-receiver-repayment',
];

/** The financial category of one outside entry, or undefined when it is current account. */
export function bopFinancialCategoryOf(
  reason: string,
  outsideAccountId: string,
): BopFinancialCategory | undefined {
  if (outsideAccountId === LENDER_OF_LAST_RESORT_ACCOUNT_ID)
    return 'financial:lender-of-last-resort';
  if (outsideAccountId === DEPOSIT_INSURANCE_FUND_ACCOUNT_ID) return 'financial:deposit-insurance';
  if (PUBLIC_DEBT_REASONS.includes(reason) && outsideAccountId.includes('outside:'))
    return 'financial:public-debt';
  return undefined;
}
