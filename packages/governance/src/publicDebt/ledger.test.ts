import { describe, expect, test } from 'vitest';
import {
  applyPublicDebtHolding,
  applyPublicDebtIssue,
  applyPublicDebtPaymentIndex,
  applyPublicDebtStatus,
  decideDebtService,
  decidePublicDebtIssuance,
  decidePublicDebtSubscription,
  publicSpendingAllowed,
  EMPTY_PUBLIC_DEBT_LEDGER,
  type DebtServiceStep,
  type PublicDebtLedger,
} from './ledger';
import type { PublicDebtTerms } from './contracts';

const DAY = 86_400_000;
const terms: PublicDebtTerms = {
  version: 'public-debt-v1',
  maxMultipleOfTrailingRevenue: 1.5,
  absoluteCap: 1_000_000,
  annualDebtServiceBps: 1_500,
  receivershipAfterDays: 90,
  essentialServices: ['debt-service', 'courts'],
  receivershipRule: {
    revenueToDebtFirst: true,
    taxRatesFrozen: true,
    discretionaryPlansPaused: true,
  },
  couponPeriodDays: 30,
};
const issuance = (issuanceId: string, principal: number) => ({
  version: 'public-debt-v1' as const,
  issuanceId,
  principal,
  couponBps: 1_000,
  termDays: 365,
  purpose: ['roads'],
  authorizedBy: 'r',
  issuedAt: 0,
});

function issued(): PublicDebtLedger {
  const decided = decidePublicDebtIssuance(EMPTY_PUBLIC_DEBT_LEDGER, {
    issuance: issuance('i1', 50_000),
    resolutionPassed: true,
    resolutionMatches: true,
    trailingRevenue: 400_000,
    terms,
    issuerId: 'treasury',
  });
  if (!decided.accepted) throw new Error(decided.reason);
  let ledger = applyPublicDebtIssue(EMPTY_PUBLIC_DEBT_LEDGER, decided.value);
  const holding = decidePublicDebtSubscription(ledger, {
    issuanceId: 'i1',
    subscriberId: 'a',
    amount: 36_500,
    payerBalance: 40_000,
    at: DAY,
  });
  if (!holding.accepted) throw new Error(holding.reason);
  ledger = applyPublicDebtHolding(ledger, 'i1', holding.value);
  return ledger;
}

function apply(ledger: PublicDebtLedger, steps: readonly DebtServiceStep[]): PublicDebtLedger {
  let next = ledger;
  for (const step of steps)
    if (step.kind === 'pay')
      next = applyPublicDebtPaymentIndex(next, step.payment.issuanceId, step.payment.index);
    else if (step.kind === 'default')
      next = applyPublicDebtStatus(next, {
        status: 'defaulted',
        at: step.at,
        issuanceId: step.payment.issuanceId,
      });
    else if (step.kind === 'receivership')
      next = applyPublicDebtStatus(next, {
        status: 'receivership',
        at: step.at,
        advanceDelta: step.advance,
      });
    else if (step.kind === 'repay-upper-level')
      next = applyPublicDebtStatus(next, {
        status: next.status,
        at: step.at,
        advanceDelta: -step.amount,
      });
    else next = applyPublicDebtStatus(next, { status: 'recovered', at: step.at });
  return next;
}

describe('public debt', () => {
  test('issuance needs a passed resolution and stays under every ceiling', () => {
    const base = { resolutionMatches: true, trailingRevenue: 400_000, terms, issuerId: 'treasury' };
    expect(
      decidePublicDebtIssuance(EMPTY_PUBLIC_DEBT_LEDGER, {
        ...base,
        issuance: issuance('i', 10),
        resolutionPassed: false,
      }),
    ).toEqual({ accepted: false, reason: 'resolution-not-passed' });
    expect(
      decidePublicDebtIssuance(EMPTY_PUBLIC_DEBT_LEDGER, {
        ...base,
        issuance: issuance('i', 61_000),
        resolutionPassed: true,
      }),
    ).toEqual({ accepted: false, reason: 'above-ceiling' });
    expect(
      decidePublicDebtIssuance(issued(), {
        ...base,
        issuance: issuance('i2', 20_000),
        resolutionPassed: true,
      }),
    ).toEqual({ accepted: false, reason: 'above-ceiling' });
  });

  test('subscriptions are real money; outside money only at or below the coupon', () => {
    const ledger = issued();
    expect(
      decidePublicDebtSubscription(ledger, {
        issuanceId: 'i1',
        subscriberId: 'b',
        amount: 100,
        payerBalance: 50,
        at: DAY,
      }),
    ).toEqual({ accepted: false, reason: 'subscriber-insufficient-funds' });
    expect(
      decidePublicDebtSubscription(ledger, {
        issuanceId: 'i1',
        subscriberId: 'outside:port',
        amount: 100,
        payerBalance: Infinity,
        at: DAY,
        outsideQuoteBps: 1_200,
      }),
    ).toEqual({ accepted: false, reason: 'outside-rate-above-coupon' });
    expect(
      decidePublicDebtSubscription(ledger, {
        issuanceId: 'i1',
        subscriberId: 'b',
        amount: 100,
        payerBalance: 500,
        at: 31 * DAY,
      }),
    ).toEqual({ accepted: false, reason: 'subscription-closed' });
  });

  test('default tightens, receivership pays holders through the upper level, repayment recovers', () => {
    let ledger = issued();
    // Day 30: the coupon is paid from a sufficient treasury.
    const first = decideDebtService(ledger, { treasury: 1_000, now: 30 * DAY, terms });
    expect(first.map((step) => step.kind)).toEqual(['pay']);
    expect(first[0]!.kind === 'pay' && first[0]!.payment.total).toBe(300);
    ledger = apply(ledger, first);
    // Day 60: the treasury cannot pay; the town defaults and only essentials may be funded.
    const second = decideDebtService(ledger, { treasury: 100, now: 60 * DAY, terms });
    expect(second.map((step) => step.kind)).toEqual(['default']);
    ledger = apply(ledger, second);
    expect(publicSpendingAllowed(ledger, 'roads', terms)).toBe(false);
    expect(publicSpendingAllowed(ledger, 'courts', terms)).toBe(true);
    // Day 150: past the window, the upper level pays every arrear; the treasury repays what it can.
    const third = decideDebtService(ledger, { treasury: 200, now: 150 * DAY, terms });
    expect(third.map((step) => step.kind)).toEqual([
      'receivership',
      'pay',
      'pay',
      'pay',
      'pay',
      'repay-upper-level',
    ]);
    ledger = apply(ledger, third);
    expect(ledger.status).toBe('receivership');
    expect(ledger.upperLevelAdvance).toBe(4 * 300 - 200);
    const fourth = decideDebtService(ledger, { treasury: 5_000, now: 151 * DAY, terms });
    expect(fourth.map((step) => step.kind)).toEqual(['repay-upper-level', 'recover']);
    ledger = apply(ledger, fourth);
    expect(ledger).toMatchObject({ status: 'recovered', upperLevelAdvance: 0 });
    expect(publicSpendingAllowed(ledger, 'roads', terms)).toBe(true);
  });

  test('settling one boundary at a time and several at once give the same payments', () => {
    const whole = apply(
      issued(),
      decideDebtService(issued(), { treasury: 100_000, now: 120 * DAY, terms }),
    );
    let stepped = issued();
    for (const day of [30, 60, 90, 120])
      stepped = apply(
        stepped,
        decideDebtService(stepped, { treasury: 100_000, now: day * DAY, terms }),
      );
    expect(stepped).toEqual(whole);
  });
});
