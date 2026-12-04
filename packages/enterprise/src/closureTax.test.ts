import { asAgentId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import { applyEnterpriseDomainEvent, decideFoundEnterprise, ownershipPayments } from './aggregate';
import {
  ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY,
  assessEnterpriseClosureDividendTax,
  enterpriseClosureTaxEvents,
  type EnterpriseClosureDividendTaxPolicy,
} from './closureTax';
import { enterpriseCapitalDistributions } from './liquidation';
import { evaluateEnterpriseLifecycle } from './lifecycle';
import type { EnterpriseState } from './model';
import type { EnterprisePolicy } from './policy';

const owner = asAgentId('owner');
const partner = asAgentId('partner');
const closurePolicy = ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY;
const RATE = 0.1;

function firmPolicy(payoutRatio: number): EnterprisePolicy {
  return {
    policyVersion: 'enterprise-closure-tax-test',
    minimumInitialCapital: 0,
    maximumInitialCapital: 100_000,
    maximumEmployees: 5,
    dividend: { paymentCadenceMs: 1_000, minimumCashReserve: 0, payoutRatio },
  };
}

/** A firm founded with `capital` that then earned `profit` in cash. */
function firm(capital: number, profit: number): EnterpriseState {
  const founded = decideFoundEnterprise({
    existing: undefined,
    enterpriseId: 'firm',
    name: 'Firm',
    ownerAgentId: owner,
    occupationName: 'Maker',
    initialCapital: capital,
    maxEmployees: 2,
    occurredAt: 0,
    policy: firmPolicy(1),
  });
  if (founded.status !== 'accepted') throw new Error(founded.reason);
  let state = founded.events.reduce<EnterpriseState | undefined>(
    applyEnterpriseDomainEvent,
    undefined,
  );
  if (profit > 0) {
    state = applyEnterpriseDomainEvent(state, {
      type: 'EnterpriseServiceSaleRecorded',
      amount: profit,
    });
  }
  if (state === undefined) throw new Error('no firm');
  return state;
}

/** Closure as the world will settle it: tax first, then distribute the rest. */
function closeAndDistribute(enterprise: EnterpriseState, inventoryValue?: number) {
  const assessment = assessEnterpriseClosureDividendTax({
    enterprise,
    dividendTaxRate: RATE,
    policy: closurePolicy,
    ...(inventoryValue === undefined ? {} : { inventoryValue }),
  });
  const taxed = enterpriseClosureTaxEvents(assessment).reduce<EnterpriseState>(
    (state, event) => applyEnterpriseDomainEvent(state, event),
    enterprise,
  );
  const returned = enterpriseCapitalDistributions(taxed).reduce((sum, d) => sum + d.balance, 0);
  return { assessment, returned };
}

/** Scheduled dividends (mirroring the world's tax-on-top charge) until profit is gone, then close. */
function dividendsThenClose(enterprise: EnterpriseState, payoutRatio: number) {
  let state = enterprise;
  let toHolders = 0;
  let tax = 0;
  for (let t = 1_000; t <= 200_000; t += 1_000) {
    const decision = evaluateEnterpriseLifecycle({
      enterprise: state,
      evaluatedAt: t,
      policy: firmPolicy(payoutRatio),
    });
    const paid = decision.events.find((event) => event.type === 'EnterpriseDividendPaid');
    if (paid === undefined || paid.type !== 'EnterpriseDividendPaid') break;
    toHolders += ownershipPayments({ enterprise: state, totalAmount: paid.totalAmount }).reduce(
      (s, p) => s + p.amount,
      0,
    );
    state = applyEnterpriseDomainEvent(state, paid);
    const dividendTax = paid.totalAmount * RATE;
    if (state.balance >= dividendTax) {
      tax += dividendTax;
      state = applyEnterpriseDomainEvent(state, {
        type: 'EnterpriseTaxRecorded',
        amount: dividendTax,
      });
    }
  }
  const closure = closeAndDistribute(state);
  return { toHolders: toHolders + closure.returned, tax: tax + closure.assessment.tax };
}

describe('E-08 closure dividend tax', () => {
  test('returned profit pays the dividend rate; paid-in capital comes back untaxed', () => {
    const { assessment, returned } = closeAndDistribute(firm(1000, 1100));
    expect(assessment).toEqual({
      policyVersion: 'enterprise-closure-dividend-tax-v1',
      dividendTaxRate: RATE,
      closingBalance: 2100,
      inventoryValue: 0,
      taxableProfit: 1100,
      taxDue: 110,
      tax: 110,
      uncoveredTax: 0,
      netReturnedBalance: 1990,
    });
    expect(returned).toBeCloseTo(1990, 9);
    expect(enterpriseClosureTaxEvents(assessment)).toEqual([
      { type: 'EnterpriseTaxRecorded', amount: 110 },
    ]);
  });

  test('closing is never a cheaper way to take profit out than scheduled dividends', () => {
    const closeNow = closeAndDistribute(firm(1000, 1100));
    for (const payoutRatio of [1, 0.5, 0.2]) {
      const viaDividends = dividendsThenClose(firm(1000, 1100), payoutRatio);
      // Same money either way: holders + treasury = all cash.
      expect(viaDividends.toHolders + viaDividends.tax).toBeCloseTo(2100, 6);
      expect(closeNow.returned).toBeLessThanOrEqual(viaDividends.toHolders + 1e-6);
    }
    // At payout ratio 1 both routes are identical.
    expect(dividendsThenClose(firm(1000, 1100), 1).tax).toBeCloseTo(closeNow.assessment.tax, 9);
  });

  test('losses and zero rate owe nothing', () => {
    const loss = applyEnterpriseDomainEvent(firm(1000, 0), {
      type: 'EnterpriseTaxRecorded',
      amount: 300,
    });
    const assessed = assessEnterpriseClosureDividendTax({
      enterprise: loss,
      dividendTaxRate: RATE,
      policy: closurePolicy,
    });
    expect(assessed).toMatchObject({ taxableProfit: 0, tax: 0, netReturnedBalance: 700 });
    expect(enterpriseClosureTaxEvents(assessed)).toEqual([]);
    expect(
      assessEnterpriseClosureDividendTax({
        enterprise: firm(1000, 500),
        dividendTaxRate: 0,
        policy: closurePolicy,
      }),
    ).toMatchObject({ taxableProfit: 500, tax: 0, netReturnedBalance: 1500 });
  });

  test('profit held as stock is taxable when valued, and cash caps what can be paid', () => {
    const stocked: EnterpriseState = { ...firm(0, 1000), balance: 40, inventory: { grain: 10 } };
    const assessed = assessEnterpriseClosureDividendTax({
      enterprise: stocked,
      dividendTaxRate: RATE,
      inventoryValue: 960,
      policy: closurePolicy,
    });
    expect(assessed).toMatchObject({
      taxableProfit: 1000,
      taxDue: 100,
      tax: 40,
      uncoveredTax: 60,
      netReturnedBalance: 0,
    });
    // Unvalued stock is not taxed beyond the cash on hand.
    expect(
      assessEnterpriseClosureDividendTax({
        enterprise: stocked,
        dividendTaxRate: RATE,
        policy: closurePolicy,
      }),
    ).toMatchObject({ taxableProfit: 40, tax: 4, netReturnedBalance: 36 });
  });

  test('holders share the net return pro rata', () => {
    const shared: EnterpriseState = {
      ...firm(1000, 1000),
      ownershipShares: { [owner]: 3, [partner]: 1 },
    };
    const assessment = assessEnterpriseClosureDividendTax({
      enterprise: shared,
      dividendTaxRate: RATE,
      policy: closurePolicy,
    });
    const taxed = enterpriseClosureTaxEvents(assessment).reduce<EnterpriseState>(
      (state, event) => applyEnterpriseDomainEvent(state, event),
      shared,
    );
    expect(enterpriseCapitalDistributions(taxed).map((d) => [d.agentId, d.balance])).toEqual([
      ['owner', 1425],
      ['partner', 475],
    ]);
  });

  test('rejects invalid inputs', () => {
    const enterprise = firm(1000, 100);
    const assess = (overrides: Partial<Parameters<typeof assessEnterpriseClosureDividendTax>[0]>) =>
      assessEnterpriseClosureDividendTax({
        enterprise,
        dividendTaxRate: RATE,
        policy: closurePolicy,
        ...overrides,
      });
    expect(() => assess({ dividendTaxRate: 1.5 })).toThrow(/dividendTaxRate/);
    expect(() => assess({ dividendTaxRate: Number.NaN })).toThrow(/dividendTaxRate/);
    expect(() => assess({ inventoryValue: -1 })).toThrow(/inventoryValue/);
    expect(() => assess({ enterprise: { ...enterprise, status: 'closed' } })).toThrow(/closed/);
    expect(() =>
      assess({
        policy: {
          ...closurePolicy,
          rate: 'gross-up',
        } as unknown as EnterpriseClosureDividendTaxPolicy,
      }),
    ).toThrow(/unsupported/);
  });
});
