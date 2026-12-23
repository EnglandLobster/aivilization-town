import { describe, expect, test } from 'vitest';
import {
  addBoundaryFlows,
  balanceOfPaymentsReport,
  balanceOfPaymentsReportFromFold,
  boundaryFlowsInWindow,
  boundaryFlowsOfTransaction,
  classifyBoundaryAccount,
  emptyBoundaryFlowFold,
} from './boundary';
import type { BoundaryFlow } from './boundary';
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
  test('a market buy is a goods inflow from the town point of view', () => {
    const flows = boundaryFlowsOfTransaction(transfer('t1', 'agent', 'market', 12), {
      at: 5,
      commodity: 'Apple',
    });
    expect(flows).toHaveLength(1);
    expect(flows[0]).toMatchObject({
      at: 5,
      direction: 'out',
      category: 'goods',
      amount: 12,
      commodity: 'Apple',
      accountId: 'market:market-1',
    });
    expect(calculateCirculatingMoneyDelta(transfer('t1', 'agent', 'market', 12))).toBe(-12);
  });

  test('an export credits the town from the external sector and is goods', () => {
    const flows = boundaryFlowsOfTransaction(
      transfer('t2', 'external', 'agent', 7, 'external-trade-export'),
      {
        at: 1,
        commodity: 'Wheat',
      },
    );
    expect(flows[0]).toMatchObject({ direction: 'in', category: 'goods', amount: 7 });
  });

  test('the outside spread is its own line and fees are not goods', () => {
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outside-market',
        reason: 'outside-market-spread',
      }),
    ).toBe('market-spread-and-fees');
  });

  test('the monetary authority is one named line', () => {
    const flows = boundaryFlowsOfTransaction(
      transfer('t3', 'monetary-authority', 'agent', 9, 'minted-wage'),
      { at: 2 },
    );
    expect(flows[0]).toMatchObject({ direction: 'in', category: 'monetary-authority' });
  });

  test('external services are services and migration is a transfer', () => {
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:medical-services',
        reason: 'medical-treatment',
      }),
    ).toBe('services');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outside-town',
        reason: 'moved-in-with-savings',
      }),
    ).toBe('transfers');
  });

  test('outwork fares are transport services, wages and brought-home savings are transfers', () => {
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-transport',
        reason: 'outwork-outbound-fare',
      }),
    ).toBe('services');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-transport',
        reason: 'outwork-return-fare',
      }),
    ).toBe('services');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-transport',
        reason: 'outwork-homebound-fare',
      }),
    ).toBe('services');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-transport',
        reason: 'outwork-return-to-work-fare',
      }),
    ).toBe('services');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-employer',
        reason: 'outwork-wage',
      }),
    ).toBe('transfers');
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:outwork-savings',
        reason: 'outwork-savings-brought-home',
      }),
    ).toBe('transfers');
    // Sending part of a wage already in one's account to a family member is a purely domestic
    // transfer: no outside entry, so no boundary flow.
    expect(
      boundaryFlowsOfTransaction(
        transfer('domestic-give', 'agent', 'agent', 7, 'payments.transfer'),
      ),
    ).toEqual([]);
  });

  test('a burn on departure is the monetary authority, not a trade', () => {
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:departure-estate',
        reason: 'departure-estate-burned',
      }),
    ).toBe('monetary-authority');
  });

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

  test('a wholly internal transfer has no boundary flow', () => {
    expect(boundaryFlowsOfTransaction(transfer('t5', 'agent', 'treasury', 4))).toEqual([]);
  });
});

describe('balance-of-payments fold', () => {
  test('the identity holds for a fixed scripted sequence', () => {
    const transactions = [
      transfer('a', 'external', 'agent', 10, 'external-trade-export'),
      transfer('b', 'agent', 'market', 4),
      transfer('c', 'agent', 'external', 1, 'outside-market-spread'),
      transfer('d', 'monetary-authority', 'agent', 3, 'minted-wage'),
      transfer('e', 'agent', 'treasury', 2),
    ];
    const flows = transactions.flatMap((t, index) =>
      boundaryFlowsOfTransaction(t, { at: index, commodity: 'Apple' }),
    );
    const moneySupplyChange = transactions.reduce(
      (sum, t) => sum + calculateCirculatingMoneyDelta(t),
      0,
    );
    const report = balanceOfPaymentsReport({
      flows,
      source,
      evidence: 'scripted-town',
      window: { from: 0, to: 10 },
      currency: 'credit',
      moneySupplyChange,
    });
    expect(report.reconciliation).toMatchObject({
      moneySupplyChange: 8,
      boundaryNet: 5,
      monetaryAuthorityNet: 3,
      reconciled: true,
    });
    expect(report.unclassified.count).toBe(0);
    expect(report.totals.byCategory.map((line) => line.category)).toEqual([
      'goods',
      'services',
      'transfers',
      'market-spread-and-fees',
      'monetary-authority',
      'unclassified',
    ]);
  });

  test('a window selects exactly its flows', () => {
    const flows: BoundaryFlow[] = [
      {
        at: 1,
        transactionId: 'a',
        reason: 'external-trade-export',
        direction: 'in',
        category: 'goods',
        amount: 5,
        accountId: 'external:external-market',
        sector: 'external',
        commodity: 'Apple',
      },
      {
        at: 3,
        transactionId: 'b',
        reason: 'medical-treatment',
        direction: 'out',
        category: 'services',
        amount: 2,
        accountId: 'external:medical-services',
        sector: 'external',
      },
    ];
    expect(boundaryFlowsInWindow(flows, { from: 0, to: 2 })).toHaveLength(1);
    const report = balanceOfPaymentsReport({
      flows,
      source,
      evidence: 'replay',
      window: { from: 0, to: 2 },
      currency: 'credit',
      moneySupplyChange: 5,
    });
    expect(report.reconciliation.reconciled).toBe(true);
    expect(report.flows).toHaveLength(1);
  });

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
