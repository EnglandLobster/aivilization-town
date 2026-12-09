import { describe, expect, test } from 'vitest';
import { calculateCirculatingMoneyDelta } from '@aivilization/economy';
import type { PartnershipTerms } from '../partnership';
import {
  applyPartnershipDistribution,
  applyPartnershipFormed,
  createPartnershipLedger,
  partnershipContributionTransaction,
  partnershipDistributionTransaction,
  partnershipJointlyLiable,
  partnershipShareAmounts,
} from './partnershipRegister';

const terms = (overrides: Partial<PartnershipTerms> = {}): PartnershipTerms => ({
  version: 'partnership-v1',
  form: 'general',
  members: [
    { memberId: 'r-manager', contribution: 10_000, profitShareBps: 6_000 },
    { memberId: 'r-chef', contribution: 5_000, profitShareBps: 4_000 },
  ],
  jointLiability: true,
  ...overrides,
});

describe('partnership-v1 mechanism', () => {
  test('contributions are a balanced transfer into the firm, not new money', () => {
    const decision = partnershipContributionTransaction({
      partnershipId: 'p-1',
      enterpriseId: 'e-noodle',
      terms: terms(),
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(calculateCirculatingMoneyDelta(decision.value)).toBeCloseTo(0, 9);
    expect(decision.value.entries).toEqual([
      { account: { accountId: 'agent:r-manager', sector: 'agent' }, amount: -10_000 },
      { account: { accountId: 'agent:r-chef', sector: 'agent' }, amount: -5_000 },
      { account: { accountId: 'enterprise:e-noodle', sector: 'enterprise' }, amount: 15_000 },
    ]);
  });

  test('surplus shares always sum to the total, deterministically', () => {
    const shares = partnershipShareAmounts(terms(), 1_000);
    expect(shares).toEqual([
      { memberId: 'r-chef', amount: 400 },
      { memberId: 'r-manager', amount: 600 },
    ]);
    // A total that does not divide evenly is allocated by largest remainder, not lost.
    const thirds = terms({
      members: [
        { memberId: 'r-a', contribution: 1, profitShareBps: 3_333 },
        { memberId: 'r-b', contribution: 1, profitShareBps: 3_333 },
        { memberId: 'r-c', contribution: 1, profitShareBps: 3_334 },
      ],
    });
    const split = partnershipShareAmounts(thirds, 100);
    expect(split.reduce((sum, share) => sum + share.amount, 0)).toBeCloseTo(100, 9);
    expect(partnershipShareAmounts(thirds, 100)).toEqual(split);
  });

  test('a distribution moves the firm balance to the members and nothing else', () => {
    const decision = partnershipDistributionTransaction({
      partnershipId: 'p-1',
      enterpriseId: 'e-noodle',
      terms: terms(),
      total: 1_000,
      at: 10,
    });
    expect(decision.accepted).toBe(true);
    if (!decision.accepted) return;
    expect(calculateCirculatingMoneyDelta(decision.value.transaction)).toBeCloseTo(0, 9);
    expect(decision.value.shares).toEqual([
      { memberId: 'r-chef', amount: 400 },
      { memberId: 'r-manager', amount: 600 },
    ]);
    expect(decision.value.transaction.entries[0]).toEqual({
      account: { accountId: 'enterprise:e-noodle', sector: 'enterprise' },
      amount: -1_000,
    });
  });

  test('a formation cannot repeat and a distribution must sum to its total', () => {
    const formed = applyPartnershipFormed(createPartnershipLedger(), {
      partnershipId: 'p-1',
      terms: terms(),
      at: 1,
    });
    expect(formed.contributions['p-1']).toEqual({ 'r-manager': 10_000, 'r-chef': 5_000 });
    expect(() =>
      applyPartnershipFormed(formed, { partnershipId: 'p-1', terms: terms(), at: 2 }),
    ).toThrow('duplicate');
    expect(() =>
      applyPartnershipDistribution(formed, {
        partnershipId: 'p-1',
        enterpriseId: 'e-noodle',
        total: 100,
        shares: [{ memberId: 'r-manager', amount: 99 }],
        at: 2,
      }),
    ).toThrow('shares-do-not-sum');
    expect(() =>
      applyPartnershipDistribution(formed, {
        partnershipId: 'p-1',
        enterpriseId: 'e-noodle',
        total: 100,
        shares: [
          { memberId: 'r-manager', amount: 50 },
          { memberId: 'r-ghost', amount: 50 },
        ],
        at: 2,
      }),
    ).toThrow('unknown-member');
  });

  test('a general partnership is jointly liable by its charter', () => {
    expect(partnershipJointlyLiable(terms())).toBe(true);
    expect(partnershipJointlyLiable(terms({ form: 'limited', jointLiability: false }))).toBe(false);
  });
});
