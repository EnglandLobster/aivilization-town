import { describe, expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import type { EnterpriseState } from './model';
import { evaluateLowCashReminder, lowCashReminderVisibleTo } from './lowCashReminder';
import type { LowCashReminderPolicy } from './lifecycleReminder';

const policy = (): LowCashReminderPolicy => ({
  version: 'enterprise-lifecycle-reminder-v1',
  mode: 'remind-only',
  threshold: 500,
  visibleTo: 'owner-only',
  consequences: 'none',
});

const enterprise = (overrides: Partial<EnterpriseState> = {}): EnterpriseState => ({
  enterpriseId: 'e-repair',
  name: 'Repair',
  ownerAgentId: asAgentId('r-owner'),
  occupationName: 'repair',
  balance: 400,
  inventory: {},
  maxEmployees: 2,
  employeeAgentIds: [],
  status: 'active',
  foundedAt: 0,
  cumulativeSales: 0,
  cumulativePurchases: 0,
  cumulativeWages: 0,
  ...overrides,
});

describe('enterprise remind-only lifecycle', () => {
  test('below the threshold produces one private fact and changes nothing else', () => {
    const state = enterprise();
    const reminder = evaluateLowCashReminder({ enterprise: state, policy: policy(), at: 10 });
    expect(reminder).toEqual({
      enterpriseId: 'e-repair',
      ownerAgentId: 'r-owner',
      at: 10,
      balance: 400,
      threshold: 500,
    });
    if (reminder === undefined) return;
    expect(lowCashReminderVisibleTo(reminder, 'r-owner')).toBe(true);
    expect(lowCashReminderVisibleTo(reminder, 'r-stranger')).toBe(false);
    // The input aggregate was not touched: no closure, no balance move.
    expect(state).toMatchObject({ status: 'active', balance: 400 });
    expect(state.closedAt).toBeUndefined();
  });

  test('is idempotent at one instant and silent above the threshold or after closure', () => {
    expect(
      evaluateLowCashReminder({
        enterprise: enterprise(),
        policy: policy(),
        at: 10,
        lastRemindedAt: 10,
      }),
    ).toBeUndefined();
    expect(
      evaluateLowCashReminder({
        enterprise: enterprise({ balance: 500 }),
        policy: policy(),
        at: 10,
      }),
    ).toBeUndefined();
    expect(
      evaluateLowCashReminder({
        enterprise: enterprise({ status: 'closed', closedAt: 1 }),
        policy: policy(),
        at: 10,
      }),
    ).toBeUndefined();
    expect(
      evaluateLowCashReminder({
        enterprise: enterprise({ status: 'bankrupt' }),
        policy: policy(),
        at: 10,
      }),
    ).toBeUndefined();
  });
});
