import { describe, expect, test } from 'vitest';
import {
  DEFAULT_PENSION_SCHEDULE,
  decidePensionTransfer,
  pensionBenefitAmount,
  pensionCohortFor,
} from './pensionSchedules';

describe('pension schedule', () => {
  test('the cohort is chosen by insurance class and age', () => {
    expect(
      pensionCohortFor({
        schedule: DEFAULT_PENSION_SCHEDULE,
        insuranceClass: 'standard',
        ageDays: 21_900,
      })?.cohortId,
    ).toBe('pension-v2-standard');
    expect(
      pensionCohortFor({
        schedule: DEFAULT_PENSION_SCHEDULE,
        insuranceClass: 'farm',
        ageDays: 30_000,
      })?.cohortId,
    ).toBe('pension-v2-farm');
    expect(
      pensionCohortFor({
        schedule: DEFAULT_PENSION_SCHEDULE,
        insuranceClass: 'standard',
        ageDays: 1_000,
      }),
    ).toBeUndefined();
  });

  test('the age bonus is deterministic and capped', () => {
    const cohort = pensionCohortFor({
      schedule: DEFAULT_PENSION_SCHEDULE,
      insuranceClass: 'standard',
      ageDays: 21_900,
    })!;
    expect(pensionBenefitAmount(cohort, 21_900)).toBe(120);
    expect(pensionBenefitAmount(cohort, 21_900 + 5 * 365)).toBe(130);
    expect(pensionBenefitAmount(cohort, 21_900 + 100 * 365)).toBe(160);
  });

  test('the benefit is paid on the retirement instant and every whole period after', () => {
    const atRetirement = decidePensionTransfer({
      schedule: DEFAULT_PENSION_SCHEDULE,
      scheduleId: 'pension-v2',
      residentId: 'r-elder',
      insuranceClass: 'standard',
      ageDays: 21_900,
      retiredAt: 0,
      at: 0,
    });
    expect(atRetirement).toMatchObject({ accepted: true, amount: 120, period: 'pension-v2:0' });

    const later = decidePensionTransfer({
      schedule: DEFAULT_PENSION_SCHEDULE,
      scheduleId: 'pension-v2',
      residentId: 'r-elder',
      insuranceClass: 'standard',
      ageDays: 21_900,
      retiredAt: 0,
      at: 30 * 86_400_000,
    });
    expect(later).toMatchObject({ accepted: true, period: 'pension-v2:1' });

    expect(
      decidePensionTransfer({
        schedule: DEFAULT_PENSION_SCHEDULE,
        scheduleId: 'pension-v2',
        residentId: 'r-elder',
        insuranceClass: 'standard',
        ageDays: 21_900,
        retiredAt: 0,
        at: 1,
      }),
    ).toEqual({ accepted: false, reason: 'pension-not-due' });
  });

  test('a benefit is never minted from the town treasury', () => {
    const decision = decidePensionTransfer({
      schedule: DEFAULT_PENSION_SCHEDULE,
      scheduleId: 'pension-v2',
      residentId: 'r-elder',
      insuranceClass: 'standard',
      ageDays: 21_900,
      retiredAt: 0,
      at: 0,
    });
    if (!decision.accepted) throw new Error(decision.reason);
    expect(decision.transaction.entries.some((entry) => entry.account.sector === 'external')).toBe(
      true,
    );
    expect(decision.transaction.entries.some((entry) => entry.account.sector === 'treasury')).toBe(
      false,
    );
  });
});
