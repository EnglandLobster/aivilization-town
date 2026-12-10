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
export * from './mortgage/contracts';
export * from './mortgage/ledger';
