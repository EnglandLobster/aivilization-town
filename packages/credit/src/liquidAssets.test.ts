import { asAgentId, asLoanId } from '@aivilization/sim-core';
import { describe, expect, test } from 'vitest';
import {
  LIQUID_ASSET_ASSESSMENT_POLICY,
  assessLiquidAssets,
  type LiquidAssetAssessmentPolicy,
} from './liquidAssets';
import { createBankState, normalizeBankState, type LoanState } from './model';

const agentId = asAgentId('resident');
const policy = LIQUID_ASSET_ASSESSMENT_POLICY;

function loan(overrides: Partial<LoanState>): LoanState {
  return {
    loanId: asLoanId('loan'),
    borrowerAgentId: agentId,
    principal: 1000,
    dailyInterestRate: 0.01,
    termDays: 30,
    issuedAt: 0,
    accruedInterest: 0,
    lastAccrualAt: 0,
    missedPayments: 0,
    status: 'active',
    ...overrides,
  };
}

describe('E-09 liquid asset assessment', () => {
  test('a resident with 100,000 in the bank and an empty wallet is not asset-poor', () => {
    const bank = normalizeBankState({
      ...createBankState({ reserves: 0 }),
      balance: 100_000,
      deposits: { resident: 100_000 },
    });
    expect(assessLiquidAssets({ bank, agentId, walletBalance: 0, policy })).toEqual({
      policyVersion: 'liquid-asset-assessment-v1',
      walletBalance: 0,
      depositBalance: 100_000,
      withdrawableDeposit: 100_000,
      liquidAssets: 100_000,
      outstandingDebt: 0,
      liquidNetWorth: 100_000,
    });
  });

  test('no bank means wallet only', () => {
    expect(
      assessLiquidAssets({ bank: undefined, agentId, walletBalance: 7, policy }),
    ).toMatchObject({
      liquidAssets: 7,
      depositBalance: 0,
      outstandingDebt: 0,
    });
  });

  test('loan proceeds count as cash; debt is reported but not netted', () => {
    const bank = normalizeBankState({
      ...createBankState({ reserves: 0 }),
      loans: { loan: loan({ accruedInterest: 10 }) },
    });
    expect(assessLiquidAssets({ bank, agentId, walletBalance: 1000, policy })).toMatchObject({
      liquidAssets: 1000,
      outstandingDebt: 1010,
      liquidNetWorth: -10,
    });
  });

  test('deposit held against delinquent debt is not liquid', () => {
    const bank = normalizeBankState({
      ...createBankState({ reserves: 0 }),
      balance: 1500,
      deposits: { resident: 1500 },
      loans: { loan: loan({ status: 'defaulted', principal: 1200 }) },
    });
    expect(assessLiquidAssets({ bank, agentId, walletBalance: 0, policy })).toMatchObject({
      depositBalance: 1500,
      withdrawableDeposit: 300,
      liquidAssets: 300,
      outstandingDebt: 1200,
    });
  });

  test('rejects a drifted policy and invalid wallet balances', () => {
    const drifted = { ...policy, debt: 'netted' } as unknown as LiquidAssetAssessmentPolicy;
    expect(() =>
      assessLiquidAssets({ bank: undefined, agentId, walletBalance: 0, policy: drifted }),
    ).toThrow(/unsupported/);
    expect(() =>
      assessLiquidAssets({ bank: undefined, agentId, walletBalance: -1, policy }),
    ).toThrow();
    expect(() =>
      assessLiquidAssets({ bank: undefined, agentId, walletBalance: NaN, policy }),
    ).toThrow();
  });
});
