import { describe, expect, test } from 'vitest';
import {
  assertDefinitionTransferRule,
  definitionTransferBoundariesBetween,
  nextDefinitionTransferBoundary,
  definitionTransferAccountId,
  definitionTransferDueAt,
  definitionTransferPeriod,
  definitionTransferPeriodIndex,
  dueDefinitionTransferRules,
  postDefinitionTransfers,
  type DefinitionTransferSchedule,
} from './index';

const DAY = 86_400_000;

const schedule: DefinitionTransferSchedule = {
  version: 'definition-transfers-v1',
  currency: 'CNY',
  rules: [
    { ruleId: 'superior', kind: 'superior-grant', cadence: 'monthly', perCapita: 2, perOffice: 10 },
    {
      ruleId: 'remit',
      kind: 'remittance',
      cadence: 'monthly',
      fixedAmount: 30,
      householdId: 'house-1',
    },
    { ruleId: 'annual', kind: 'superior-grant', cadence: 'annual', fixedAmount: 100 },
  ],
};

describe('definition transfer schedule', () => {
  test('periods are stable, traceable and cadence-specific', () => {
    expect(definitionTransferPeriodIndex('monthly', 0)).toBe(0);
    expect(definitionTransferPeriodIndex('monthly', 30 * DAY)).toBe(1);
    expect(definitionTransferPeriod('monthly', 30 * DAY)).toBe('monthly:1');
    expect(definitionTransferPeriod('quarterly', 90 * DAY)).toBe('quarterly:1');
    expect(definitionTransferDueAt('monthly', 30 * DAY)).toBe(true);
    expect(definitionTransferDueAt('monthly', 15 * DAY)).toBe(false);
    expect(definitionTransferDueAt('monthly', 0)).toBe(false);
  });

  test('only rules whose cadence boundary is reached are due', () => {
    const monthly = dueDefinitionTransferRules(schedule, 30 * DAY);
    expect(monthly.map((entry) => entry.rule.ruleId)).toEqual(['superior', 'remit']);
    const annual = dueDefinitionTransferRules(schedule, 365 * DAY);
    expect(annual.map((entry) => entry.rule.ruleId)).toEqual(['annual']);
  });

  test('postings name the rule, the period and the account, and every transaction balances', () => {
    const postings = postDefinitionTransfers({
      schedule,
      at: 30 * DAY,
      eligiblePeople: 4,
      filledOffices: 2,
    });
    expect(postings.map((posting) => posting.ruleId)).toEqual(['superior', 'remit']);
    const grant = postings[0]!;
    expect(grant.amount).toBe(28);
    expect(grant.period).toBe('monthly:1');
    expect(grant.periodIndex).toBe(1);
    expect(grant.accountId).toBe('treasury:public-treasury');
    expect(grant.transaction.reason).toContain('transfer');
    expect(grant.transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);

    const remittance = postings[1]!;
    expect(remittance.accountId).toBe('collective:house-1');
    expect(remittance.householdId).toBe('house-1');
    expect(
      remittance.transaction.entries.find((entry) => entry.amount > 0)?.account.accountId,
    ).toBe('collective:house-1');
  });

  test('zero-amount rules post nothing and a negative magnitude is refused', () => {
    const alone: DefinitionTransferSchedule = {
      ...schedule,
      rules: [{ ruleId: 'g', kind: 'superior-grant', cadence: 'monthly', perCapita: 0 }],
    };
    expect(
      postDefinitionTransfers({
        schedule: alone,
        at: 30 * DAY,
        eligiblePeople: 9,
        filledOffices: 0,
      }),
    ).toEqual([]);
    expect(() =>
      postDefinitionTransfers({
        schedule: {
          ...alone,
          rules: [{ ...alone.rules[0]!, perCapita: -1 }],
        },
        at: 30 * DAY,
        eligiblePeople: 1,
        filledOffices: 0,
      }),
    ).toThrow('invalid-transfer-amount');
  });

  test('account convention refuses a remittance without a household', () => {
    expect(() =>
      definitionTransferAccountId({ ruleId: 'r', kind: 'remittance', cadence: 'monthly' }),
    ).toThrow('remittance-household');
  });
});

describe('definition transfer boundaries', () => {
  test('every boundary in (from, to] is listed once, ascending', () => {
    expect(definitionTransferBoundariesBetween('monthly', 0, 30 * DAY - 1)).toEqual([]);
    expect(definitionTransferBoundariesBetween('monthly', 30 * DAY - 1, 30 * DAY + 1)).toEqual([
      30 * DAY,
    ]);
    expect(definitionTransferBoundariesBetween('monthly', 30 * DAY, 60 * DAY)).toEqual([60 * DAY]);
    expect(definitionTransferBoundariesBetween('monthly', 0, 90 * DAY)).toEqual([
      30 * DAY,
      60 * DAY,
      90 * DAY,
    ]);
    expect(() => definitionTransferBoundariesBetween('monthly', -1, 1)).toThrow(
      'invalid-transfer-interval',
    );
  });

  test('the next boundary is the earliest of any rule', () => {
    expect(nextDefinitionTransferBoundary(schedule, 0)).toBe(30 * DAY);
    expect(nextDefinitionTransferBoundary(schedule, 30 * DAY)).toBe(60 * DAY);
    expect(nextDefinitionTransferBoundary({ ...schedule, rules: [] }, 0)).toBeUndefined();
  });

  test('a remittance names its recipient resident or a household account', () => {
    expect(
      definitionTransferAccountId({
        ruleId: 'r',
        kind: 'remittance',
        cadence: 'monthly',
        fixedAmount: 1,
        householdId: 'h',
        recipientResidentId: 'r1',
      }),
    ).toBe('agent:r1');
    expect(() =>
      assertDefinitionTransferRule({
        ruleId: 'g',
        kind: 'superior-grant',
        cadence: 'monthly',
        fixedAmount: 1,
        recipientResidentId: 'r1',
      }),
    ).toThrow('invalid-definition-transfer:grant-recipient');
    expect(() =>
      assertDefinitionTransferRule({
        ruleId: 'r',
        kind: 'remittance',
        cadence: 'monthly',
        fixedAmount: 1,
        householdId: 'h',
        recipientResidentId: ' r1',
      }),
    ).toThrow('invalid-definition-transfer:recipient');
  });
});
