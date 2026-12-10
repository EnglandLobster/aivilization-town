import { describe, expect, test } from 'vitest';
import {
  applyCustodyMovement,
  custodyIdFor,
  custodyLedgerTotal,
  decideCustodyDeposit,
  decideCustodyRelease,
  openCustodyAccount,
  type CustodyLedger,
} from './custodyLedger';
import {
  auctionStepOpen,
  listJudicialAuction,
  lowerJudicialAuction,
  nextAuctionAsk,
  sellJudicialAuction,
  settleAuctionWindows,
} from './custodyAuction';
import type { JudicialAuctionTerms } from './custody';

const DAY = 86_400_000;

function opened(): CustodyLedger {
  const decided = openCustodyAccount(
    {},
    { subjectKind: 'procedure', subjectId: 'case-1', releaserIds: ['admin'], at: 5 },
  );
  if (!decided.accepted) throw new Error(decided.reason);
  return { [decided.value.account.custodyId]: decided.value };
}

describe('court custody ledger', () => {
  test('an account is a domestic circulating account, one per subject', () => {
    const ledger = opened();
    const id = custodyIdFor('procedure', 'case-1');
    expect(ledger[id]?.account.inCirculation).toBe(true);
    expect(
      openCustodyAccount(ledger, {
        subjectKind: 'procedure',
        subjectId: 'case-1',
        releaserIds: ['a'],
        at: 6,
      }),
    ).toEqual({
      accepted: false,
      reason: 'custody:already-open',
    });
    expect(
      openCustodyAccount({}, { subjectKind: 'procedure', subjectId: 'x', releaserIds: [], at: 1 }),
    ).toEqual({
      accepted: false,
      reason: 'custody:releasers',
    });
  });

  test('deposits come from a payer’s balance; releases never exceed the balance', () => {
    let ledger = opened();
    const id = custodyIdFor('procedure', 'case-1');
    expect(decideCustodyDeposit(ledger, { custodyId: id, amount: 50, payerBalance: 10 })).toEqual({
      accepted: false,
      reason: 'custody:payer-insufficient-funds',
    });
    expect(decideCustodyDeposit(ledger, { custodyId: id, amount: 50, payerBalance: 60 })).toEqual({
      accepted: true,
      value: { balanceAfter: 50 },
    });
    ledger = applyCustodyMovement(ledger, id, 50);
    expect(custodyLedgerTotal(ledger)).toBe(50);
    expect(
      decideCustodyRelease(ledger, {
        custodyId: id,
        by: 'stranger',
        allocation: [{ partyId: 'x', amount: 1 }],
      }),
    ).toEqual({
      accepted: false,
      reason: 'custody:not-a-releaser',
    });
    expect(
      decideCustodyRelease(ledger, {
        custodyId: id,
        by: 'admin',
        allocation: [{ partyId: 'x', amount: 51 }],
      }),
    ).toEqual({
      accepted: false,
      reason: 'custody:allocation-exceeds-balance',
    });
    expect(
      decideCustodyRelease(ledger, {
        custodyId: id,
        by: 'anyone',
        procedural: true,
        allocation: [{ partyId: 'x', amount: 50 }],
      }),
    ).toEqual({
      accepted: true,
      value: { total: 50, balanceAfter: 0 },
    });
    expect(() => applyCustodyMovement(ledger, id, -60)).toThrow('custody-overdrawn');
  });
});

describe('judicial auction ladder', () => {
  const terms: JudicialAuctionTerms = {
    version: 'court-custody-v1',
    auctionId: 'auction-1',
    custodyId: 'custody:procedure:case-1',
    assetKind: 'goods',
    assetId: 'lot-1',
    startingPrice: 1_000,
    floorPrice: 700,
    stepBps: 1_000,
    listingWindowMs: 7 * DAY,
  };

  test('steps down by the agreed basis points to the floor, then withdraws unsold', () => {
    const listed = listJudicialAuction(terms, 0);
    if (!listed.accepted) throw new Error(listed.reason);
    expect(lowerJudicialAuction(terms, listed.value, 3 * DAY)).toEqual({
      accepted: false,
      reason: 'auction:window-open',
    });
    const steps = settleAuctionWindows(terms, listed.value, 100 * DAY);
    expect(steps.map((step) => [step.status, step.askPrice, step.listedAt])).toEqual([
      ['lowered', 900, 7 * DAY],
      ['lowered', 810, 14 * DAY],
      ['lowered', 729, 21 * DAY],
      ['lowered', 700, 28 * DAY],
      ['withdrawn', 700, 35 * DAY],
    ]);
    expect(nextAuctionAsk(terms, 710)).toBe(700);
  });

  test('settling window by window and all at once give the same ladder', () => {
    const listed = listJudicialAuction(terms, 0);
    if (!listed.accepted) throw new Error(listed.reason);
    const whole = settleAuctionWindows(terms, listed.value, 30 * DAY);
    let current = listed.value;
    const stepwise = [];
    for (let day = 1; day <= 30; day += 1)
      for (const step of settleAuctionWindows(terms, current, day * DAY)) {
        stepwise.push(step);
        current = step;
      }
    expect(stepwise).toEqual(whole);
  });

  test('a sale pays the open step’s ask; a closed step or a low bid is refused', () => {
    const listed = listJudicialAuction(terms, 0);
    if (!listed.accepted) throw new Error(listed.reason);
    expect(auctionStepOpen(terms, listed.value, 6 * DAY)).toBe(true);
    expect(sellJudicialAuction(terms, listed.value, { bid: 999, at: DAY })).toEqual({
      accepted: false,
      reason: 'auction:bid-below-ask',
    });
    expect(sellJudicialAuction(terms, listed.value, { bid: 1_000, at: 8 * DAY })).toEqual({
      accepted: false,
      reason: 'auction:step-closed',
    });
    const sold = sellJudicialAuction(terms, listed.value, { bid: 5_000, at: DAY });
    expect(sold.accepted && sold.value).toMatchObject({
      status: 'sold',
      soldPrice: 1_000,
      soldAt: DAY,
    });
    expect(listJudicialAuction({ ...terms, floorPrice: 2_000 }, 0)).toEqual({
      accepted: false,
      reason: 'invalid-judicial-auction-terms:floor-above-start',
    });
  });
});
