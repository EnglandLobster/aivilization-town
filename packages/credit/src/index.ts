export * from './aggregate';
export * from './lifecycle';
export * from './model';
export * from './policy';

export type CreditModuleStatus = {
  readonly packageName: '@aivilization/credit';
  readonly owns: 'town-bank-deposit-loan-and-credit-history-invariants';
};

export * from './estateCustomerModel';
export * from './estateCustomers';
export * from './publicBank';
export * from './creditV2';
export * from './liquidAssets';
export * from './securedCredit';
export * from './secured';
export * from './guarantee';
export * from './guarantee/guaranteeRegister';

// W3 Wave 0 contracts: the insolvency procedure, assignable claims, the public-bond instrument and
// instalment mortgages.
export * from './insolvency/contracts';
export * from './claims/transferableClaims';
export * from './bonds/bondTerms';
// W3 block Ⅰ: the insolvency case and waterfall, the claim register and the bond schedule.
export * from './insolvency/procedure';
export * from './insolvency/distribution';
export * from './claims/register';
export * from './bonds/schedule';
export * from './mortgage/contracts';
export * from './mortgage/ledger';

// W4 Wave 0 contracts (block Ⅰ): the commercial bank ledger, the outside liquidity window, the
// outside deposit-insurance fund, bank resolution and pledge enforcement; insolvency v2 is appended
// to `insolvency/contracts.ts` above. Block Ⅰ adds its folds and decisions beside these.
export * from './commercialBank/contracts';
export * from './liquidity/contracts';
export * from './depositInsurance/contracts';
export * from './bankResolution/contracts';
export * from './pledgeEnforcement/contracts';

// W4 block Ⅰ: the folds and decisions beside the Wave 0 contracts above (the ledger, BC2/BC3 and
// the charter decision; the window; the fund; the resolution; the enforcement decision).
export * from './commercialBank/ledger';
export * from './commercialBank/charter';
export * from './liquidity/window';
export * from './depositInsurance/fund';
export * from './bankResolution/resolution';
export * from './pledgeEnforcement/enforcement';
