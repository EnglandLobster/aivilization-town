import { describe, expect, test } from 'vitest';
import {
  custodyMoneyGap,
  custodyMoneyReadings,
  moneyHeldWithCustody,
  reclassifiedOpenEscrow,
  reclassifyV2bEscrowPairs,
} from './custodyMoney';
import { quoteExternalDebtRate } from './custodyDebtRate';

describe('custody in the money supply', () => {
  test('custody balances count as held money, so the gap closes', () => {
    const custody = custodyMoneyReadings({ 'custody:b': 40, 'custody:a': 60 });
    expect(custody.map((reading) => reading.custodyId)).toEqual(['custody:a', 'custody:b']);
    expect(moneyHeldWithCustody({ domesticHeld: 900, custody })).toBe(1_000);
    expect(custodyMoneyGap({ domesticHeld: 900, custody, moneySupply: 1_000 })).toBe(0);
  });

  test('a v2b escrow pair is reclassified as domestic custody on the read side only', () => {
    const entries = reclassifyV2bEscrowPairs([
      { kind: 'funded', factId: 'e1', adjudicationId: 'adj-1', amount: 100 },
      { kind: 'funded', factId: 'e2', adjudicationId: 'adj-2', amount: 30 },
      { kind: 'returned', factId: 'e3', adjudicationId: 'adj-1', amount: 0 },
    ]);
    expect(entries).toEqual([
      {
        version: 'court-custody-v1',
        outOfCirculationFactId: 'e1',
        returnFactId: 'e3',
        custodyId: 'custody:adjudication:adj-1',
        amount: 100,
        readSideOnly: true,
      },
      {
        version: 'court-custody-v1',
        outOfCirculationFactId: 'e2',
        custodyId: 'custody:adjudication:adj-2',
        amount: 30,
        readSideOnly: true,
      },
    ]);
    // Inside the window, adding the open escrow back to the old reading closes the reconciliation.
    expect(reclassifiedOpenEscrow(entries)).toBe(30);
  });
});

describe('outside public-debt rate law', () => {
  const law = {
    version: 'public-debt-v1' as const,
    baseRateBps: 400,
    spreadPerDebtRatioBps: 300,
    defaultSpreadBps: 600,
    maximumRateBps: 2_000,
  };

  test('the rate rises with the public debt ratio and a current default, capped at the maximum', () => {
    expect(
      quoteExternalDebtRate(law, {
        outstandingPrincipal: 0,
        trailingRevenue: 100,
        defaulted: false,
      }).rateBps,
    ).toBe(400);
    expect(
      quoteExternalDebtRate(law, {
        outstandingPrincipal: 150,
        trailingRevenue: 100,
        defaulted: false,
      }).rateBps,
    ).toBe(850);
    expect(
      quoteExternalDebtRate(law, {
        outstandingPrincipal: 150,
        trailingRevenue: 100,
        defaulted: true,
      }).rateBps,
    ).toBe(1_450);
    expect(
      quoteExternalDebtRate(law, {
        outstandingPrincipal: 900,
        trailingRevenue: 100,
        defaulted: true,
      }).rateBps,
    ).toBe(2_000);
    expect(
      quoteExternalDebtRate(law, { outstandingPrincipal: 1, trailingRevenue: 0, defaulted: false })
        .rateBps,
    ).toBe(2_000);
  });
});
