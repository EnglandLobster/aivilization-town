import { describe, expect, test } from 'vitest';
import {
  assertLowCashReminderPolicy,
  isEnterpriseLifecycleMode,
  type LowCashReminderPolicy,
} from './lifecycleReminder';
import { assertPartnershipTerms, isPartnershipForm, type PartnershipTerms } from './partnership';

const partnership = (): PartnershipTerms => ({
  version: 'partnership-v1',
  form: 'general',
  members: [
    { memberId: 'r-manager', contribution: 10_000, profitShareBps: 6_000 },
    { memberId: 'r-chef', contribution: 5_000, profitShareBps: 4_000 },
  ],
  jointLiability: true,
});

describe('partnership contract', () => {
  test('accepts a charter-conformant general partnership', () => {
    expect(() => assertPartnershipTerms(partnership())).not.toThrow();
    expect(isPartnershipForm('limited')).toBe(true);
    expect(isPartnershipForm('cooperative')).toBe(false);
  });

  test('rejects shares that do not sum, one member and a non-joint general form', () => {
    expect(() =>
      assertPartnershipTerms({
        ...partnership(),
        members: [{ memberId: 'a', contribution: 1, profitShareBps: 5_000 }],
      }),
    ).toThrow('members');
    expect(() => assertPartnershipTerms({ ...partnership(), jointLiability: false })).toThrow(
      'general-must-be-joint',
    );
    expect(() =>
      assertPartnershipTerms({
        ...partnership(),
        members: partnership().members.map((member) => ({ ...member, profitShareBps: 1_000 })),
      }),
    ).toThrow('shares-do-not-sum');
    expect(() =>
      assertPartnershipTerms({ ...partnership(), form: 'cooperative' as never }),
    ).toThrow('form');
  });
});

const reminder = (): LowCashReminderPolicy => ({
  version: 'enterprise-lifecycle-reminder-v1',
  mode: 'remind-only',
  threshold: 500,
  visibleTo: 'owner-only',
  consequences: 'none',
});

describe('low-cash reminder contract', () => {
  test('accepts remind-only and rejects any consequence', () => {
    expect(() => assertLowCashReminderPolicy(reminder())).not.toThrow();
    expect(isEnterpriseLifecycleMode('remind-only')).toBe(true);
    expect(isEnterpriseLifecycleMode('kill')).toBe(false);
    expect(() =>
      assertLowCashReminderPolicy({ ...reminder(), mode: 'auto-close' as never }),
    ).toThrow('mode');
    expect(() =>
      assertLowCashReminderPolicy({ ...reminder(), consequences: 'public' as never }),
    ).toThrow('consequences');
    expect(() => assertLowCashReminderPolicy({ ...reminder(), visibleTo: 'all' as never })).toThrow(
      'visibility',
    );
  });
});
