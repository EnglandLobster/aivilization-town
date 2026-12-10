import { describe, expect, test } from 'vitest';
import {
  applyClaimRegister,
  decideClaimAssignment,
  EMPTY_CLAIM_REGISTER,
  registeredHolder,
  registerClaimEntry,
} from './register';
import { bondDueInstants, bondPaymentAt, dueBondPaymentIndexes } from '../bonds/schedule';
import type { PublicBondTerms } from '../bonds/bondTerms';

const DAY = 86_400_000;

describe('claim register', () => {
  test('after an assignment the obligor pays only the registered holder', () => {
    const entry = registerClaimEntry(EMPTY_CLAIM_REGISTER, {
      claimId: 'bond:i:a',
      kind: 'bond',
      obligorId: 'treasury',
      originalCreditorId: 'a',
      face: 100,
      transferRestricted: false,
      createdAt: 0,
    });
    if (!entry.accepted) throw new Error(entry.reason);
    const register = applyClaimRegister(EMPTY_CLAIM_REGISTER, entry.value);
    expect(registeredHolder(register, 'bond:i:a', 'a')).toBe('a');
    expect(
      decideClaimAssignment(register, {
        assignmentId: 's1',
        claimId: 'bond:i:a',
        assignorId: 'b',
        assigneeId: 'c',
        price: 90,
        at: 1,
      }),
    ).toEqual({ accepted: false, reason: 'not-the-holder' });
    const assigned = decideClaimAssignment(register, {
      assignmentId: 's1',
      claimId: 'bond:i:a',
      assignorId: 'a',
      assigneeId: 'c',
      price: 90,
      at: 1,
    });
    if (!assigned.accepted) throw new Error(assigned.reason);
    const next = applyClaimRegister(register, assigned.value.entry, assigned.value.assignment);
    expect(registeredHolder(next, 'bond:i:a', 'a')).toBe('c');
    expect(
      decideClaimAssignment(next, {
        assignmentId: 's2',
        claimId: 'bond:i:a',
        assignorId: 'a',
        assigneeId: 'd',
        price: 1,
        at: 2,
      }),
    ).toEqual({ accepted: false, reason: 'not-the-holder' });
  });

  test('a restricted or unknown right is refused; an unregistered loan enters at assignment', () => {
    expect(
      decideClaimAssignment(EMPTY_CLAIM_REGISTER, {
        assignmentId: 'x',
        claimId: 'loan:1',
        assignorId: 'a',
        assigneeId: 'b',
        price: 1,
        at: 0,
      }),
    ).toEqual({ accepted: false, reason: 'unknown-claim' });
    const unregistered = {
      claimId: 'loan:1',
      kind: 'receivable' as const,
      obligorId: 'borrower',
      originalCreditorId: 'lender',
      face: 50,
      transferRestricted: true,
    };
    expect(
      decideClaimAssignment(EMPTY_CLAIM_REGISTER, {
        assignmentId: 'x',
        claimId: 'loan:1',
        assignorId: 'lender',
        assigneeId: 'b',
        price: 1,
        at: 0,
        unregistered,
      }),
    ).toEqual({ accepted: false, reason: 'transfer-restricted' });
    expect(
      decideClaimAssignment(EMPTY_CLAIM_REGISTER, {
        assignmentId: 'x',
        claimId: 'loan:1',
        assignorId: 'lender',
        assigneeId: 'borrower',
        price: 1,
        at: 0,
        unregistered: { ...unregistered, transferRestricted: false },
      }),
    ).toEqual({ accepted: false, reason: 'assignee-is-obligor' });
  });
});

describe('public bond schedule', () => {
  const bond: PublicBondTerms = {
    version: 'public-debt-v1',
    bondId: 'i',
    issuerId: 'treasury',
    faceValue: 1_000,
    couponBps: 730,
    termDays: 70,
    useOfProceeds: ['roads'],
    issuedAt: 0,
  };

  test('coupons each period and the principal with the last one', () => {
    expect(bondDueInstants(bond, 30)).toEqual([30 * DAY, 60 * DAY, 70 * DAY]);
    expect(bondPaymentAt(bond, 30, 1_000, 0)).toEqual({
      bondId: 'i',
      dueAt: 30 * DAY,
      coupon: 6,
      principal: 0,
    });
    expect(bondPaymentAt(bond, 30, 1_000, 2)).toEqual({
      bondId: 'i',
      dueAt: 70 * DAY,
      coupon: 2,
      principal: 1_000,
    });
    expect(dueBondPaymentIndexes(bond, 30, 1, 65 * DAY)).toEqual([1]);
  });
});
