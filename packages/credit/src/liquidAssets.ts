import type { AgentId } from '@aivilization/sim-core';
import { getAgentDepositBalance, outstandingDebt, withdrawableDepositBalance } from './creditV2';
import type { BankState } from './model';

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

export type LiquidAssetAssessment = {
  readonly policyVersion: LiquidAssetAssessmentPolicy['version'];
  readonly walletBalance: number;
  readonly depositBalance: number;
  readonly withdrawableDeposit: number;
  /** walletBalance + withdrawableDeposit: the figure a means test compares. */
  readonly liquidAssets: number;
  /** Active loans plus unresolved defaulted debt owed to the town bank. */
  readonly outstandingDebt: number;
  /** liquidAssets − outstandingDebt (may be negative); informational. */
  readonly liquidNetWorth: number;
};

export function assessLiquidAssets(input: {
  readonly bank: BankState | undefined;
  readonly agentId: AgentId;
  readonly walletBalance: number;
  readonly policy: LiquidAssetAssessmentPolicy;
}): LiquidAssetAssessment {
  if (
    Object.keys(input.policy).length !== Object.keys(LIQUID_ASSET_ASSESSMENT_POLICY).length ||
    Object.entries(LIQUID_ASSET_ASSESSMENT_POLICY).some(
      ([key, value]) => input.policy[key as keyof LiquidAssetAssessmentPolicy] !== value,
    )
  ) {
    throw new Error('unsupported-liquid-asset-assessment-policy');
  }
  if (!Number.isFinite(input.walletBalance) || input.walletBalance < 0) {
    throw new Error('walletBalance must be non-negative finite');
  }
  const depositBalance = getAgentDepositBalance(input.bank, input.agentId);
  const withdrawableDeposit = withdrawableDepositBalance(input.bank, input.agentId);
  const debt = input.bank === undefined ? 0 : outstandingDebt(input.bank, input.agentId);
  const liquidAssets = input.walletBalance + withdrawableDeposit;
  return {
    policyVersion: input.policy.version,
    walletBalance: input.walletBalance,
    depositBalance,
    withdrawableDeposit,
    liquidAssets,
    outstandingDebt: debt,
    liquidNetWorth: liquidAssets - debt,
  };
}
