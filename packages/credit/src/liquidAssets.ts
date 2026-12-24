/**
 * How a means test (safety net, relief) values a resident's liquid position.
 * Liquid assets are wallet cash plus the deposit the resident could withdraw
 * from the town bank today (credit-v2 hold excluded). Debt is reported but not
 * netted: cash held from a loan is still cash in hand, so netting it would let
 * a borrower qualify for relief while holding the loan proceeds.
 */
export const LIQUID_ASSET_ASSESSMENT_POLICY = {
  version: 'liquid-asset-assessment-v1',
  assets: 'wallet-plus-withdrawable-town-bank-deposit',
  debt: 'reported-not-netted',
} as const;

export type LiquidAssetAssessmentPolicy = typeof LIQUID_ASSET_ASSESSMENT_POLICY;
