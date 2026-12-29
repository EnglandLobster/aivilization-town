import { describe, expect, test } from 'vitest';
import {
  addBoundaryFlows,
  balanceOfPaymentsReport,
  balanceOfPaymentsReportFromFold,
  boundaryFlowsOfTransaction,
  emptyBoundaryFlowFold,
} from './boundary';
import { calculateCirculatingMoneyDelta, createMoneyTransfer, economicAccount } from './accounting';

const source = {
  simulationId: 'bop-test',
  seed: 'bop-test',
  manifestDigest: 'a'.repeat(64),
};

const transfer = (
  id: string,
  fromSector: 'agent' | 'enterprise' | 'treasury' | 'market' | 'external' | 'monetary-authority',
  toSector: 'agent' | 'enterprise' | 'treasury' | 'market' | 'external' | 'monetary-authority',
  amount: number,
  reason = 'test-flow',
) =>
  createMoneyTransfer({
    transactionId: id,
    reason,
    from: economicAccount(fromSector, `${fromSector}-1`),
    to: economicAccount(toSector, `${toSector}-1`),
    amount,
  });

describe('boundary flows', () => {
  test('an unknown outside account is unclassified and named', () => {
    const flows = boundaryFlowsOfTransaction(
      transfer('t4', 'agent', 'external', 3, 'mystery-account'),
      { at: 3 },
    );
    expect(flows[0]).toMatchObject({
      direction: 'out',
      category: 'unclassified',
      accountId: 'external:external-1',
    });
    const fold = addBoundaryFlows(emptyBoundaryFlowFold(), flows);
    expect(fold.unclassified).toEqual({
      count: 1,
      amount: 3,
      accounts: ['external:external-1'],
    });
  });
});

describe('balance-of-payments fold', () => {
  test('a residual that no flow explains is visible as unreconciled', () => {
    const report = balanceOfPaymentsReport({
      flows: [],
      source,
      evidence: 'replay',
      window: { from: 0, to: 1 },
      currency: 'credit',
      moneySupplyChange: 4,
    });
    expect(report.reconciliation.reconciled).toBe(false);
    expect(report.reconciliation.residual).toBe(4);
  });

  test('random transaction sequences always reconcile exactly', () => {
    // Deterministic xorshift32: the same sequence runs on every machine and every replay.
    let state = 0x9e3779b9;
    const random = () => {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 0x1_0000_0000;
    };
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
    const inside = [
      'agent',
      'enterprise',
      'collective',
      'estate',
      'treasury',
      'public-service',
      'bank',
    ] as const;
    const outside = ['market', 'external', 'monetary-authority', 'unknown-sector'] as const;
    const reasons = [
      'external-trade-export',
      'medical-treatment',
      'outside-market-spread',
      'minted-wage',
      'moved-in-with-savings',
      'mystery',
    ] as const;
    const transactions = Array.from({ length: 250 }, (_, index) => {
      const fromInside = random() < 0.5;
      const from = fromInside ? pick(inside) : pick(outside);
      const to = fromInside ? pick(outside) : pick(inside);
      const amount = Math.round((1 + random() * 100) * 100);
      const reason = pick(reasons);
      return createMoneyTransfer({
        transactionId: `r${index}`,
        reason,
        from: economicAccount(from as never, `${from}-${index}`),
        to: economicAccount(to as never, `${to}-${index}`),
        amount,
      });
    });
    let fold = emptyBoundaryFlowFold();
    let moneySupplyChange = 0;
    for (const [index, transaction] of transactions.entries()) {
      const flows = boundaryFlowsOfTransaction(transaction, { at: index });
      fold = addBoundaryFlows(fold, flows);
      moneySupplyChange += calculateCirculatingMoneyDelta(transaction);
    }
    const report = balanceOfPaymentsReportFromFold({
      fold,
      source,
      evidence: 'scripted-town',
      window: { from: 0, to: 1_000 },
      currency: 'credit',
      moneySupplyChange,
    });
    expect(report.reconciliation.reconciled).toBe(true);
    expect(report.reconciliation.residual).toBeCloseTo(0, 9);
    // Unknown outside sectors and 'mystery' external flows are named unclassified.
    expect(report.unclassified.count).toBeGreaterThan(0);
    expect(
      report.unclassified.accounts.some((account) => account.startsWith('unknown-sector:')),
    ).toBe(true);
  });
});
