export * from './resourcePrincipal';
export * from './aggregate';
export * from './lifecycle';
export * from './model';
export * from './policy';
export * from './earnedPayroll';

export type EnterpriseModuleStatus = {
  readonly packageName: '@aivilization/enterprise';
  readonly owns: 'enterprise-aggregate-and-lifecycle-invariants';
};
export * from './productionEmployment';

export * from './control';
export * from './insiders';
export * from './liquidation';
export * from './closureTax';
export * from './enterprisePnl';
export * from './partnership';
export * from './lifecycleReminder';
export * from './partnership/partnershipRegister';
export * from './lowCashReminder';
export * from './charterMapping';
export * from './employmentDirective';

// W3 Wave 0 contract: the double-entry ledger reports fold from (RFC W3 §6, W2a base debt).
export * from './ledger/contracts';
// W3 block Ⅰ: the ledger fold (balance sheet, income statement, insolvency inventory).
export * from './ledger/ledger';

// W4 Wave 0 contract (block Ⅱ): branches, located stock and segment accounts.
export * from './branches/contracts';
// W4 block Ⅱ: the branch network's decisions and fold.
export * from './branches/network';
