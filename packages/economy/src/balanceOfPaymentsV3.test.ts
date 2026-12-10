import { describe, expect, test } from 'vitest';
import {
  applyBopV3Flow,
  bopV3Totals,
  emptyBopV3Totals,
  reconcileBalanceOfPaymentsV3,
  type BopV3Flow,
} from './balanceOfPaymentsV3';

const premium: BopV3Flow = {
  version: 'balance-of-payments-v3',
  category: 'insurance-premium',
  amount: 100,
  fromId: 'agent:r-1',
  toId: 'outside:insurance-port',
  policyId: 'policy-1',
  at: 1,
};
const claim: BopV3Flow = {
  version: 'balance-of-payments-v3',
  category: 'insurance-claim',
  amount: 450,
  fromId: 'outside:insurance-port',
  toId: 'agent:r-1',
  policyId: 'policy-1',
  claimId: 'claim-1',
  at: 2,
};

describe('balance of payments v3', () => {
  test('the two classes fold and the circulating money change equals the boundary net inflow', () => {
    const totals = [premium, claim].reduce(applyBopV3Flow, emptyBopV3Totals());
    expect(totals.premiumsOut).toBe(100);
    expect(totals.claimsIn).toBe(450);
    expect(totals.netInsuranceInflow).toBe(350);
    const reconciliation = reconcileBalanceOfPaymentsV3({
      openingMoneySupply: 1_000,
      closingMoneySupply: 1_350,
      flows: [premium, claim],
      boundary: { credits: 450, debits: 100, unclassified: { count: 0, amount: 0 } },
    });
    expect(reconciliation.reconciled).toBe(true);
    expect(reconciliation.unclassifiedAmount).toBe(0);
    expect(reconciliation.residual).toBe(0);
    expect(reconciliation.moneyChange).toBe(reconciliation.boundaryNetInflow);
  });

  test('an unclassified flow or a residual is a finding, never rounded away', () => {
    const unclassified = reconcileBalanceOfPaymentsV3({
      openingMoneySupply: 1_000,
      closingMoneySupply: 1_350,
      flows: [premium, claim],
      boundary: { credits: 450, debits: 100, unclassified: { count: 1, amount: 25 } },
    });
    expect(unclassified.reconciled).toBe(false);
    expect(unclassified.unclassifiedAmount).toBe(25);
    const residual = reconcileBalanceOfPaymentsV3({
      openingMoneySupply: 1_000,
      closingMoneySupply: 1_400,
      flows: [premium, claim],
      boundary: { credits: 450, debits: 100, unclassified: { count: 0, amount: 0 } },
    });
    expect(residual.reconciled).toBe(false);
    expect(residual.residual).toBe(50);
  });

  test('a malformed flow is refused by the classifier', () => {
    expect(() => bopV3Totals([{ ...premium, category: 'goods' } as never])).toThrow('category');
    expect(() => applyBopV3Flow(emptyBopV3Totals(), { ...premium, amount: 0 })).toThrow('amount');
  });
});
