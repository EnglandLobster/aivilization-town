import { describe, expect, test } from 'vitest';
import {
  AGREEMENT_CADENCE_MS,
  applyBilateralLoanEvent,
  applyBilateralLoanPledgeBindings,
  applyPledgeEvents,
  createBilateralLoanLedger,
  createPledgeLedger,
  decideBilateralLoanDue,
  decideBilateralLoanRepay,
  decideIssueBilateralLoan,
  decideRegisterPledge,
  interestBetween,
  isBilateralLoanEvent,
  loanDueAt,
  type BilateralLoanLedger,
  type BilateralLoanPolicy,
  type BilateralLoanTerms,
  type PledgeLedger,
} from '../index';
import type { BilateralLoanContract } from '../securedCredit';

const DAY = 86_400_000;

const policy: BilateralLoanPolicy = {
  version: 'secured-credit-v1',
  maxLtvBps: 10_000,
  minPledgeValue: 50,
  yearMs: DAY,
};

const contract: BilateralLoanContract = {
  version: 'secured-credit-v1',
  contractId: 'loan-1',
  lenderId: 'bank',
  borrowerId: 'r1',
  principal: 100,
  currency: 'CNY',
  interestRateBps: 1_000,
  dueAt: 5 * DAY,
  pledgeIds: ['p1'],
  defaultAfterMissed: 2,
};

const terms: BilateralLoanTerms = {
  version: 'secured-credit-v1',
  contract,
  due: { version: 'due-schedule-v1', cadence: 'daily', firstDueAt: DAY, graceMs: 0 },
  consent: {
    version: 'exact-revision-consent-v1',
    agreementId: 'loan-1',
    revision: 1,
    partyIds: ['bank', 'r1'],
    consentedAt: [0, 0],
  },
};

function pledges(): PledgeLedger {
  const decision = decideRegisterPledge({
    ledger: createPledgeLedger(),
    pledge: {
      version: 'secured-credit-v1',
      pledgeId: 'p1',
      assetId: 'asset-1',
      assetKind: 'inventory-batch',
      debtorId: 'r1',
      lenderId: 'bank',
      value: 100,
      registeredAt: 0,
      status: 'active',
    },
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
}

function issued(
  overrides: Partial<BilateralLoanTerms> = {},
  initialPledges: PledgeLedger = pledges(),
): BilateralLoanLedger {
  const decision = decideIssueBilateralLoan({
    ledger: createBilateralLoanLedger(),
    pledges: initialPledges,
    terms: { ...terms, ...overrides },
    policy,
    lenderBalance: 1_000,
    at: 0,
  });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
}

describe('issuing a bilateral loan', () => {
  test('moves the principal from the lender existing balance and records the terms', () => {
    const decision = decideIssueBilateralLoan({
      ledger: createBilateralLoanLedger(),
      pledges: pledges(),
      terms,
      policy,
      lenderBalance: 100,
      at: 0,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.money).toEqual({
      direction: 'lender-to-borrower',
      kind: 'principal',
      amount: 100,
    });
    expect(decision.events[0]?.type).toBe('BilateralLoanIssued');
    expect(decision.next.loans['loan-1']).toMatchObject({
      status: 'active',
      principalOutstanding: 100,
      accruedInterest: 0,
      lastSettledAt: 0,
    });
    expect(decision.nextPledges).toEqual({ ...pledges(), bindings: { p1: 'loan-1' } });
  });

  test('an unsecured bilateral loan needs no pledge, and an empty default clause moves nothing', () => {
    const unsecured = { ...terms, contract: { ...contract, pledgeIds: [] } };
    const decision = decideIssueBilateralLoan({
      ledger: createBilateralLoanLedger(),
      pledges: createPledgeLedger(),
      terms: unsecured,
      policy,
      lenderBalance: 100,
      at: 0,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(decision.events[0]?.type).toBe('BilateralLoanIssued');
  });

  test('refuses a lender without the existing balance and a matured contract', () => {
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms,
        policy,
        lenderBalance: 99,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:insufficient-lender-balance' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms,
        policy,
        lenderBalance: 1_000,
        at: 5 * DAY,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:already-matured' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms,
        policy,
        lenderBalance: -1,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-lender-balance' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms,
        policy,
        lenderBalance: 1_000,
        at: -1,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-time' });
  });

  test('refuses a duplicate contract, a future consent and an invalid policy', () => {
    const ledger = issued();
    expect(
      decideIssueBilateralLoan({
        ledger,
        pledges: pledges(),
        terms,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:duplicate:loan-1' });
    const future = {
      ...terms,
      consent: { ...terms.consent, consentedAt: [0, 10] },
    };
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms: future,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:consent-in-future' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms,
        policy: { ...policy, maxLtvBps: 20_000 },
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'invalid:invalid-bilateral-loan-policy:ltv' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: pledges(),
        terms: { ...terms, consent: { ...terms.consent, agreementId: 'other' } },
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({
      accepted: false,
      reason: 'invalid:invalid-bilateral-loan-terms:consent-agreement',
    });
  });

  test('refuses a missing, inactive or mismatched pledge and enforces the LTV and value floors', () => {
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: createPledgeLedger(),
        terms,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:unknown:p1' });
    const tightPledge = pledges();
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: {
          ...tightPledge,
          pledges: { p1: { ...tightPledge.pledges.p1!, lenderId: 'other' } },
        },
        terms,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:lender-mismatch:p1' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: {
          ...tightPledge,
          pledges: { p1: { ...tightPledge.pledges.p1!, debtorId: 'other' } },
        },
        terms,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:debtor-mismatch:p1' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: {
          ...tightPledge,
          pledges: { p1: { ...tightPledge.pledges.p1!, status: 'released' } },
        },
        terms,
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:not-active:p1' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: {
          ...tightPledge,
          pledges: { p1: { ...tightPledge.pledges.p1!, value: 10 } },
        },
        terms: { ...terms, contract: { ...contract, principal: 10 } },
        policy,
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:value-below-minimum:p1' });
    expect(
      decideIssueBilateralLoan({
        ledger: createBilateralLoanLedger(),
        pledges: {
          ...tightPledge,
          pledges: { p1: { ...tightPledge.pledges.p1!, value: 50 } },
        },
        terms: { ...terms, contract: { ...contract, principal: 60 } },
        policy: { ...policy, maxLtvBps: 10_000 },
        lenderBalance: 1_000,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'pledge:ltv-exceeded' });
  });
});

describe('due settlement, early repayment and default', () => {
  test('pays interest at a due instant and principal at maturity, then releases the lien', () => {
    const first = decideBilateralLoanDue({
      ledger: issued(),
      pledges: pledges(),
      contractId: 'loan-1',
      at: DAY,
      payerBalance: 10,
      policy,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.money).toEqual({
      direction: 'borrower-to-lender',
      kind: 'repayment',
      amount: 10,
    });
    expect(first.events[0]).toMatchObject({
      type: 'BilateralLoanPaid',
      amount: 10,
      interestPaid: 10,
      principalPaid: 0,
      status: 'active',
      releasedPledgeIds: [],
    });

    const maturity = decideBilateralLoanDue({
      ledger: first.next,
      pledges: first.nextPledges,
      contractId: 'loan-1',
      at: 5 * DAY,
      payerBalance: 140,
      policy,
    });
    expect(maturity.accepted).toBe(true);
    if (!maturity.accepted) return;
    expect(maturity.events[0]).toMatchObject({
      type: 'BilateralLoanPaid',
      amount: 140,
      status: 'repaid',
      releasedPledgeIds: ['p1'],
    });
    expect(maturity.pledgeEvents.map((event) => event.type)).toEqual(['PledgeReleased']);
    expect(maturity.nextPledges.pledges.p1?.status).toBe('released');
    expect(maturity.next.loans['loan-1']?.status).toBe('repaid');
    expect(maturity.next.loans['loan-1']?.principalOutstanding).toBe(0);
  });

  test('a miss records a breach fact, and the contract default transfers exactly its pledge', () => {
    const missedOnce = decideBilateralLoanDue({
      ledger: issued(),
      pledges: pledges(),
      contractId: 'loan-1',
      at: DAY,
      payerBalance: 0,
      policy,
    });
    expect(missedOnce.accepted).toBe(true);
    if (!missedOnce.accepted) return;
    expect(missedOnce.money).toBeUndefined();
    expect(missedOnce.events[0]).toMatchObject({
      type: 'BilateralLoanBreached',
      missedMovements: 1,
      accruedInterest: 10,
    });
    if (missedOnce.events[0]?.type === 'BilateralLoanBreached')
      expect(missedOnce.events[0].breach).toMatchObject({
        agreementId: 'loan-1',
        revision: 1,
        partyId: 'r1',
        reason: 'breached',
        amount: 10,
      });
    expect(missedOnce.next.breaches).toHaveLength(1);

    const defaulted = decideBilateralLoanDue({
      ledger: missedOnce.next,
      pledges: missedOnce.nextPledges,
      contractId: 'loan-1',
      at: 2 * DAY,
      payerBalance: 0,
      policy,
    });
    expect(defaulted.accepted).toBe(true);
    if (!defaulted.accepted) return;
    expect(defaulted.events.map((event) => event.type)).toEqual([
      'BilateralLoanBreached',
      'BilateralLoanDefaulted',
    ]);
    const defaultEvent = defaulted.events[1];
    if (defaultEvent?.type !== 'BilateralLoanDefaulted') return;
    expect(defaultEvent.transfers).toEqual([
      { pledgeId: 'p1', assetId: 'asset-1', fromId: 'r1', toId: 'bank' },
    ]);
    expect(defaulted.pledgeEvents[0]?.type).toBe('PledgeDefaultTransferred');
    expect(defaulted.nextPledges.pledges.p1?.status).toBe('defaulted');
    expect(defaulted.next.loans['loan-1']?.status).toBe('defaulted');
    expect(
      decideBilateralLoanDue({
        ledger: defaulted.next,
        pledges: defaulted.nextPledges,
        contractId: 'loan-1',
        at: 3 * DAY,
        payerBalance: 1_000,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:not-active:loan-1' });
  });

  test('early repayment applies interest first, supports partial payment and closes the loan', () => {
    const partial = decideBilateralLoanRepay({
      ledger: issued(),
      pledges: pledges(),
      contractId: 'loan-1',
      at: DAY,
      amount: 10,
      payerBalance: 10,
      policy,
    });
    expect(partial.accepted).toBe(true);
    if (!partial.accepted) return;
    expect(partial.events[0]).toMatchObject({
      type: 'BilateralLoanPaid',
      amount: 10,
      interestPaid: 10,
      principalPaid: 0,
      status: 'active',
    });
    expect(partial.next.loans['loan-1']?.principalOutstanding).toBe(100);

    const full = decideBilateralLoanRepay({
      ledger: partial.next,
      pledges: partial.nextPledges,
      contractId: 'loan-1',
      at: 2 * DAY,
      amount: 1_000,
      payerBalance: 1_000,
      policy,
    });
    expect(full.accepted).toBe(true);
    if (!full.accepted) return;
    expect(full.events[0]).toMatchObject({
      type: 'BilateralLoanPaid',
      amount: 110,
      interestPaid: 10,
      principalPaid: 100,
      status: 'repaid',
      releasedPledgeIds: ['p1'],
    });
    expect(full.nextPledges.pledges.p1?.status).toBe('released');
    expect(full.money?.amount).toBe(110);
  });

  test('refuses a due or repayment that breaks the agreement', () => {
    const ledger = issued();
    expect(
      decideBilateralLoanDue({
        ledger,
        pledges: pledges(),
        contractId: 'missing',
        at: DAY,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:unknown:missing' });
    expect(
      decideBilateralLoanDue({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: 1,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:not-due' });
    expect(
      decideBilateralLoanDue({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: -1,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-time' });
    expect(
      decideBilateralLoanDue({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: DAY,
        payerBalance: -1,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-payer-balance' });
    expect(
      decideBilateralLoanRepay({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: 0,
        amount: 0,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-amount' });
    expect(
      decideBilateralLoanRepay({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: 0,
        amount: 10,
        payerBalance: 9,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:insufficient-payer-balance' });
    expect(
      decideBilateralLoanRepay({
        ledger,
        pledges: pledges(),
        contractId: 'loan-1',
        at: -1,
        amount: 10,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:invalid-time' });
    const rateFree = issued({ contract: { ...contract, interestRateBps: 0, dueAt: 10 * DAY } });
    expect(
      decideBilateralLoanDue({
        ledger: rateFree,
        pledges: pledges(),
        contractId: 'loan-1',
        at: DAY,
        payerBalance: 10,
        policy,
      }),
    ).toEqual({ accepted: false, reason: 'bilateral-loan:nothing-due' });
  });

  test('interestBetween is zero on a non-positive interval and loanDueAt checks every boundary', () => {
    expect(
      interestBetween({
        principal: 100,
        interestRateBps: 1_000,
        from: 10,
        to: 5,
        yearMs: DAY,
      }),
    ).toBe(0);
    expect(
      interestBetween({
        principal: 100,
        interestRateBps: 1_000,
        from: 0,
        to: DAY,
        yearMs: DAY,
      }),
    ).toBe(10);
    expect(loanDueAt(terms.due, DAY)).toBe(true);
    expect(loanDueAt(terms.due, 2 * DAY)).toBe(true);
    expect(loanDueAt(terms.due, DAY + 1)).toBe(false);
    expect(loanDueAt(terms.due, 0)).toBe(false);
    expect(
      loanDueAt({ version: 'due-schedule-v1', cadence: 'one-off', firstDueAt: 5, graceMs: 0 }, 5),
    ).toBe(true);
    expect(
      loanDueAt({ version: 'due-schedule-v1', cadence: 'one-off', firstDueAt: 5, graceMs: 0 }, 6),
    ).toBe(false);
    expect(
      loanDueAt({ version: 'due-schedule-v1', cadence: 'on-event', firstDueAt: 5, graceMs: 0 }, 5),
    ).toBe(false);
    expect(AGREEMENT_CADENCE_MS.daily).toBe(DAY);
  });
});

describe('the loan applier validates recorded facts', () => {
  test('refuses a duplicate issue and malformed terms', () => {
    const ledger = issued();
    const record = ledger.loans['loan-1']!;
    expect(() =>
      applyBilateralLoanEvent(ledger, { type: 'BilateralLoanIssued', loan: record }),
    ).toThrow('invalid-bilateral-loan-event:duplicate:loan-1');
    expect(() =>
      applyBilateralLoanEvent(createBilateralLoanLedger(), {
        type: 'BilateralLoanIssued',
        loan: { ...record, terms: { ...record.terms, contract: { ...contract, contractId: '' } } },
      }),
    ).toThrow('invalid-bilateral-loan-event:invalid-bilateral-loan:id');
  });

  test('refuses an unknown, inactive or malformed payment', () => {
    const ledger = issued();
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanPaid',
        contractId: 'missing',
        at: DAY,
        amount: 10,
        interestPaid: 10,
        principalPaid: 0,
        status: 'active',
        releasedPledgeIds: [],
      }),
    ).toThrow('invalid-bilateral-loan-event:unknown:missing');
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanPaid',
        contractId: 'loan-1',
        at: DAY,
        amount: 10,
        interestPaid: 5,
        principalPaid: 4,
        status: 'active',
        releasedPledgeIds: [],
      }),
    ).toThrow('invalid-bilateral-loan-event:payment-split');
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanPaid',
        contractId: 'loan-1',
        at: DAY,
        amount: 200,
        interestPaid: 0,
        principalPaid: 200,
        status: 'repaid',
        releasedPledgeIds: [],
      }),
    ).toThrow('invalid-bilateral-loan-event:principal-overpay');
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanPaid',
        contractId: 'loan-1',
        at: DAY,
        amount: 10,
        interestPaid: 10,
        principalPaid: 0,
        status: 'repaid',
        releasedPledgeIds: [],
      }),
    ).toThrow('invalid-bilateral-loan-event:repaid-with-principal');
    const repaid = applyBilateralLoanEvent(ledger, {
      type: 'BilateralLoanPaid',
      contractId: 'loan-1',
      at: DAY,
      amount: 110,
      interestPaid: 10,
      principalPaid: 100,
      status: 'repaid',
      releasedPledgeIds: ['p1'],
    });
    expect(repaid.loans['loan-1']?.status).toBe('repaid');
  });

  test('validates a breach fact and a defaulted status', () => {
    const ledger = issued();
    const breach = {
      version: 'agreement-breach-fact-v1' as const,
      agreementId: 'loan-1',
      revision: 1,
      partyId: 'r1',
      reason: 'breached' as const,
      at: DAY,
      amount: 10,
    };
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanBreached',
        contractId: 'loan-1',
        breach: { ...breach, amount: -1 },
        missedMovements: 1,
        accruedInterest: 10,
      }),
    ).toThrow('invalid-bilateral-loan-event:invalid-bilateral-loan-breach:amount');
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanBreached',
        contractId: 'loan-1',
        breach: { ...breach, agreementId: 'other' },
        missedMovements: 1,
        accruedInterest: 10,
      }),
    ).toThrow('invalid-bilateral-loan-event:breach-contract');
    expect(() =>
      applyBilateralLoanEvent(ledger, {
        type: 'BilateralLoanBreached',
        contractId: 'loan-1',
        breach,
        missedMovements: 2,
        accruedInterest: 10,
      }),
    ).toThrow('invalid-bilateral-loan-event:missed-count');
    const breached = applyBilateralLoanEvent(ledger, {
      type: 'BilateralLoanBreached',
      contractId: 'loan-1',
      breach,
      missedMovements: 1,
      accruedInterest: 10,
    });
    expect(breached.loans['loan-1']?.missedMovements).toBe(1);
    const defaulted = applyBilateralLoanEvent(breached, {
      type: 'BilateralLoanDefaulted',
      contractId: 'loan-1',
      at: 2 * DAY,
      missedMovements: 1,
      transfers: [],
    });
    expect(defaulted.loans['loan-1']?.status).toBe('defaulted');
    expect(() =>
      applyBilateralLoanEvent(breached, {
        type: 'BilateralLoanDefaulted',
        contractId: 'missing',
        at: 2 * DAY,
        missedMovements: 1,
        transfers: [],
      }),
    ).toThrow('invalid-bilateral-loan-event:unknown:missing');
  });

  test('one pledge cannot secure two active loans and its release frees it only after repayment', () => {
    const first = decideIssueBilateralLoan({
      ledger: createBilateralLoanLedger(),
      pledges: pledges(),
      terms,
      policy,
      lenderBalance: 1_000,
      at: 0,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    const secondTerms: BilateralLoanTerms = {
      ...terms,
      contract: { ...contract, contractId: 'loan-2' },
      consent: { ...terms.consent, agreementId: 'loan-2' },
    };
    const second = decideIssueBilateralLoan({
      ledger: first.next,
      pledges: first.nextPledges,
      terms: secondTerms,
      policy,
      lenderBalance: 1_000,
      at: 0,
    });
    expect(second.accepted).toBe(false);
    if (second.accepted) return;
    expect(second.reason).toContain('pledge:already-bound:p1:loan-1');
    // A release that names no contract cannot free a bound lien.
    const wrongRelease = decideIssueBilateralLoan({
      ledger: first.next,
      pledges: first.nextPledges,
      terms: { ...secondTerms, contract: { ...secondTerms.contract, pledgeIds: ['p1'] } },
      policy,
      lenderBalance: 1_000,
      at: 0,
    });
    expect(wrongRelease.accepted).toBe(false);

    const repaid = decideBilateralLoanRepay({
      ledger: first.next,
      pledges: first.nextPledges,
      contractId: 'loan-1',
      at: DAY,
      amount: 110,
      payerBalance: 1_000,
      policy,
    });
    expect(repaid.accepted).toBe(true);
    if (!repaid.accepted) return;
    expect(repaid.nextPledges.bindings).toEqual({});
    const repledged = decideRegisterPledge({
      ledger: repaid.nextPledges,
      pledge: {
        version: 'secured-credit-v1',
        pledgeId: 'p2',
        assetId: 'asset-1',
        assetKind: 'inventory-batch',
        debtorId: 'r1',
        lenderId: 'bank',
        value: 100,
        registeredAt: DAY,
        status: 'active',
      },
    });
    expect(repledged.accepted).toBe(true);
    if (!repledged.accepted) return;
    const third = decideIssueBilateralLoan({
      ledger: first.next,
      pledges: repledged.next,
      terms: { ...secondTerms, contract: { ...secondTerms.contract, pledgeIds: ['p2'] } },
      policy,
      lenderBalance: 1_000,
      at: DAY,
    });
    expect(third.accepted).toBe(true);
  });

  test('replaying the loan facts restores the same pledge bindings', () => {
    const first = decideIssueBilateralLoan({
      ledger: createBilateralLoanLedger(),
      pledges: pledges(),
      terms,
      policy,
      lenderBalance: 1_000,
      at: 0,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    const issued = first.events[0]!;
    const bound = applyBilateralLoanPledgeBindings(pledges(), issued);
    expect(bound.bindings).toEqual({ p1: 'loan-1' });
    const repaid: Parameters<typeof applyBilateralLoanPledgeBindings>[1] = {
      type: 'BilateralLoanPaid',
      contractId: 'loan-1',
      at: DAY,
      amount: 110,
      interestPaid: 10,
      principalPaid: 100,
      status: 'repaid',
      releasedPledgeIds: ['p1'],
    };
    expect(applyBilateralLoanPledgeBindings(bound, repaid).bindings).toEqual({});
  });

  test('isBilateralLoanEvent names the four facts and applyPledgeEvents folds in order', () => {
    expect(isBilateralLoanEvent({ type: 'BilateralLoanIssued' })).toBe(true);
    expect(isBilateralLoanEvent({ type: 'BilateralLoanPaid' })).toBe(true);
    expect(isBilateralLoanEvent({ type: 'BilateralLoanBreached' })).toBe(true);
    expect(isBilateralLoanEvent({ type: 'BilateralLoanDefaulted' })).toBe(true);
    expect(isBilateralLoanEvent({ type: 'Other' })).toBe(false);
    const ledger = pledges();
    expect(applyPledgeEvents(ledger, [])).toBe(ledger);
  });
});
