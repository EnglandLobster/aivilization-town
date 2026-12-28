/** The refusals of this package that a person may meet, each with its facts. */
import type {} from '@aivilization/sim-core';

declare module '@aivilization/sim-core' {
  interface RefusalCatalog {
    /** Lending this much would leave the bank short of its reserve. */
    'insufficient-bank-reserves': null;
    'bank has insufficient liquidity': null;
    'defaulted-debt-outstanding': null;
    'loan-limit': { readonly open: number };
    'loan-not-defaulted': null;
    'loan-not-found': null;
    'withdrawal-exceeds-deposit': {
      readonly requestedCents: number;
      readonly availableCents: number;
    };
    'credit-limit': { readonly limitCents: number };
    /** Firm loan asked above the firm's loan cap or the unsecured cap. */
    'firm-credit-limit': {
      readonly requestedCents: number;
      readonly maxCents: number;
    };
    /** Firm loan asked above what its pledged collateral supports. */
    'firm-loan-above-collateral': {
      readonly requestedCents: number;
      readonly maxCents: number;
      readonly collateralValueCents: number;
    };
    /** Borrowing would leave the bank below its deposit reserve requirement. */
    'bank-reserve-short': {
      readonly requestedCents: number;
      readonly lendableCents: number;
      readonly reserveRatioBps: number;
    };
    /** Named firm collateral is not usable (not held, already pledged, or empty). */
    'firm-collateral-not-available': { readonly collateral: string };
    /** Monthly payment is too small to clear principal plus interest within the term cap. */
    'public-loan-payment-too-small': {
      readonly monthlyPaymentCents: number;
      readonly minMonthlyPaymentCents: number;
      readonly maxTermMonths: number;
    };
    'public-loan-project-invalid': { readonly project: string };
    'public-loan-lender-invalid': { readonly lender: string };
    'public-loan-above-limit': { readonly requestedCents: number; readonly maxCents: number };
    'guarantor-invalid': { readonly guarantorId: string };
  }
}
