import { describe, expect, test } from 'vitest';
import {
  bopV4CategoryOf,
  bopV4FinancialNet,
  bopV4FlowsOf,
  computeMonetaryAggregates,
  DEPOSIT_INSURANCE_FUND_ACCOUNT_ID,
  LENDER_OF_LAST_RESORT_ACCOUNT_ID,
  yuanToCents,
} from './w4Banking';

describe('monetary aggregates (BC4)', () => {
  test('C = M0 − reserves, M1 = C + D^D, M2 = M1 + D^T, multiplier M2/M0', () => {
    const aggregates = computeMonetaryAggregates({
      m0Cents: 10_000,
      reservesCents: 3_000,
      demandDepositsCents: 9_000,
      termDepositsCents: 1_000,
    });
    expect(aggregates).toEqual({
      version: 'monetary-aggregates-v1',
      m0Cents: 10_000,
      currencyCents: 7_000,
      m1Cents: 16_000,
      m2Cents: 17_000,
      multiplierBps: 17_000,
    });
    expect(
      computeMonetaryAggregates({
        m0Cents: 0,
        reservesCents: 0,
        demandDepositsCents: 0,
        termDepositsCents: 0,
      }).multiplierBps,
    ).toBeUndefined();
    expect(yuanToCents(12.345)).toBe(1_235);
  });
});

describe('balance of payments v4: the financial account', () => {
  const external = (accountId: string, amount: number) => ({
    account: { accountId, sector: 'external' },
    amount,
  });
  const vault = (amount: number) => ({ account: { accountId: 'bank:b', sector: 'bank' }, amount });

  test('the window and the fund are financial; a draw is an inflow, a repayment an outflow', () => {
    const draw = bopV4FlowsOf(
      {
        transactionId: 't1',
        reason: 'liquidity-window-draw',
        entries: [external(LENDER_OF_LAST_RESORT_ACCOUNT_ID, -25), vault(25)],
      },
      7,
    );
    expect(draw).toEqual([
      {
        version: 'balance-of-payments-v4',
        category: 'financial:lender-of-last-resort',
        direction: 'inflow',
        amountCents: 2_500,
        fromId: LENDER_OF_LAST_RESORT_ACCOUNT_ID,
        toId: 'bank:b',
        instrumentId: 't1',
        at: 7,
      },
    ]);
    const premium = bopV4FlowsOf(
      {
        transactionId: 't2',
        reason: 'deposit-insurance-premium',
        entries: [vault(-1), external(DEPOSIT_INSURANCE_FUND_ACCOUNT_ID, 1)],
      },
      8,
    );
    expect(premium[0]).toMatchObject({
      category: 'financial:deposit-insurance',
      direction: 'outflow',
      amountCents: 100,
    });
    expect(bopV4FinancialNet([...draw, ...premium])).toEqual({
      'financial:public-debt': 0,
      'financial:lender-of-last-resort': 2_500,
      'financial:deposit-insurance': -100,
    });
  });

  test('the W3 outside public debt is read as financial, never a transfer (write side unchanged)', () => {
    expect(bopV4CategoryOf('public-debt-outside-subscription', 'external:outside:port')).toBe(
      'financial:public-debt',
    );
    expect(bopV4CategoryOf('public-debt-receiver-repayment', 'external:outside:upper-level')).toBe(
      'financial:public-debt',
    );
    expect(bopV4CategoryOf('external-trade', 'external:outside:port')).toBeUndefined();
    expect(
      bopV4FlowsOf(
        {
          transactionId: 't3',
          reason: 'external-trade',
          entries: [
            external('external:port', 5),
            { account: { accountId: 'agent:a', sector: 'agent' }, amount: -5 },
          ],
        },
        1,
      ),
    ).toEqual([]);
  });
});
