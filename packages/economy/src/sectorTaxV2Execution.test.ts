import { describe, expect, test } from 'vitest';
import { assessSectorSubsidy, planSectorSubsidyPayment } from './sectorTaxV2Execution';
import type { SectorTaxScheduleV2 } from './sectorTaxV2';

const schedule = (): SectorTaxScheduleV2 => ({
  version: 'sector-tax-v2',
  items: [
    { industryTag: 'food', rate: 0.05, threshold: 100 },
    { industryTag: 'retail', rate: -0.6, threshold: 0, budgetAccountId: 'budget-affairs' },
  ],
});

describe('sector-tax-v2 subsidy', () => {
  test('a negative rate is assessed as a positive subsidy magnitude', () => {
    const decision = assessSectorSubsidy({
      schedule: schedule(),
      industryTag: 'retail',
      base: 200,
    });
    expect(decision).toMatchObject({
      status: 'accepted',
      assessment: { amount: 120, budgetAccountId: 'budget-affairs' },
    });
  });

  test('a positive rate is refused on the subsidy channel', () => {
    expect(assessSectorSubsidy({ schedule: schedule(), industryTag: 'food', base: 1_000 })).toEqual(
      {
        status: 'rejected',
        reason: 'sector-subsidy:not-a-subsidy',
      },
    );
  });

  test('a subsidy is paid only when the named budget covers it', () => {
    const paid = planSectorSubsidyPayment({
      schedule: schedule(),
      industryTag: 'retail',
      base: 200,
      budgetAccountId: 'budget-affairs',
      budgetBalance: 200,
      recipientId: 'e-repair',
      recipientKind: 'enterprise',
      paymentId: 'subsidy-1',
    });
    expect(paid.status).toBe('accepted');
    if (paid.status !== 'accepted') throw new Error('not paid');
    expect(paid.assessment.amount).toBe(120);
    expect(
      paid.transaction.entries.some(
        (entry) =>
          entry.account.accountId === 'public-service:budget-affairs' && entry.amount === -120,
      ),
    ).toBe(true);
  });

  test('an insufficient budget refuses and builds no transaction', () => {
    const refused = planSectorSubsidyPayment({
      schedule: schedule(),
      industryTag: 'retail',
      base: 200,
      budgetAccountId: 'budget-affairs',
      budgetBalance: 50,
      recipientId: 'e-repair',
      recipientKind: 'enterprise',
      paymentId: 'subsidy-2',
    });
    expect(refused).toMatchObject({
      status: 'refused',
      reason: 'sector-subsidy:budget-insufficient',
    });
    expect('transaction' in refused).toBe(false);
  });
});
