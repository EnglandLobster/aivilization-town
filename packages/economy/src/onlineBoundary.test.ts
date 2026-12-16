import { describe, expect, test } from 'vitest';
import {
  balanceOfPaymentsReport,
  boundaryFlowsOfTransaction,
  classifyBoundaryAccount,
} from './boundary';
import { createAccountingTransaction, economicAccount } from './accounting';

describe('online-trade boundary flows', () => {
  test('online purchase and sale are goods flows on the online channel', () => {
    expect(
      classifyBoundaryAccount({
        sector: 'external',
        accountId: 'external:online-shop',
        reason: 'online-purchase',
      }),
    ).toBe('goods');
    const purchase = createAccountingTransaction({
      transactionId: 'online-buy-1',
      reason: 'online-purchase',
      entries: [
        { account: economicAccount('agent', 'a1'), amount: -1_200 },
        { account: economicAccount('external', 'online-shop'), amount: 1_000 },
        { account: economicAccount('external', 'online-delivery'), amount: 200 },
      ],
    });
    const flows = boundaryFlowsOfTransaction(purchase, { at: 5, commodity: '大米' });
    expect(flows).toHaveLength(2);
    expect(flows.every((flow) => flow.category === 'goods' && flow.channel === 'online')).toBe(
      true,
    );
    expect(flows.every((flow) => flow.direction === 'out')).toBe(true);
  });

  test('the report keeps online goods apart from physical imports of the same commodity', () => {
    const physical = createAccountingTransaction({
      transactionId: 'port-1',
      reason: 'external-trade-import',
      entries: [
        { account: economicAccount('agent', 'a1'), amount: -800 },
        { account: economicAccount('external', 'port'), amount: 800 },
      ],
    });
    const online = createAccountingTransaction({
      transactionId: 'online-1',
      reason: 'online-purchase',
      entries: [
        { account: economicAccount('agent', 'a1'), amount: -1_000 },
        { account: economicAccount('external', 'online-shop'), amount: 1_000 },
      ],
    });
    const flows = [
      ...boundaryFlowsOfTransaction(physical, { at: 1, commodity: '大米' }),
      ...boundaryFlowsOfTransaction(online, { at: 2, commodity: '大米' }),
    ];
    const report = balanceOfPaymentsReport({
      flows,
      source: {
        simulationId: 's',
        seed: 's',
        manifestDigest: 'a'.repeat(64),
      },
      evidence: 'scripted-town',
      window: { from: 0, to: 10 },
      currency: 'CNY',
      moneySupplyChange: -1_800,
    });
    const goods = report.flows.filter((line) => line.category === 'goods');
    expect(goods).toHaveLength(2);
    expect(goods.find((line) => line.channel === 'online')).toMatchObject({
      amount: 1_000,
      commodity: '大米',
      channel: 'online',
    });
    expect(goods.find((line) => line.channel === undefined)).toMatchObject({
      amount: 800,
      commodity: '大米',
    });
    expect(report.unclassified.count).toBe(0);
    expect(report.reconciliation.reconciled).toBe(true);
  });
});
