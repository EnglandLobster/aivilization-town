import { describe, expect, test } from 'vitest';
import {
  assertPublicUtilityRationingTerms,
  assertPublicUtilityTariffTerms,
  publicUtilityTariffFor,
  type PublicUtilityRationingTerms,
  type PublicUtilityTariffTerms,
} from './utilityParameters';

const tariff = (): PublicUtilityTariffTerms => ({
  version: 'public-utility-tariff-v1',
  currency: 'cash',
  items: [{ carrier: 'water', meteredUnitPrice: 2, flatMonthlyPrice: 40, outsideUnitPrice: 8 }],
});

const rationing = (): PublicUtilityRationingTerms => ({
  version: 'public-utility-rationing-v1',
  rules: [
    {
      ruleId: 'peak',
      carrier: 'water',
      mode: 'priority',
      priorityOrder: ['household', 'business'],
      publishedAt: 0,
      periodDays: 30,
    },
  ],
});

describe('public utility parameters', () => {
  test('the tariff has no customer-kind column and validates its bounds', () => {
    expect(() => assertPublicUtilityTariffTerms(tariff())).not.toThrow();
    expect(publicUtilityTariffFor(tariff(), 'water', 'household')).toEqual(
      publicUtilityTariffFor(tariff(), 'water', 'enterprise'),
    );
    expect(() =>
      assertPublicUtilityTariffTerms({
        ...tariff(),
        items: [{ ...tariff().items[0]!, outsideUnitPrice: 1 }],
      }),
    ).toThrow('outside-not-above-domestic');
    expect(() =>
      assertPublicUtilityTariffTerms({
        ...tariff(),
        items: [tariff().items[0]!, tariff().items[0]!],
      }),
    ).toThrow('duplicate');
  });

  test('a rule is published before it binds and names its mode exactly', () => {
    expect(() => assertPublicUtilityRationingTerms(rationing())).not.toThrow();
    expect(() =>
      assertPublicUtilityRationingTerms({
        ...rationing(),
        rules: [{ ...rationing().rules[0]!, mode: 'priority', priorityOrder: [] }],
      }),
    ).toThrow('empty-priority');
    expect(() =>
      assertPublicUtilityRationingTerms({
        ...rationing(),
        rules: [{ ...rationing().rules[0]!, mode: 'proportional' }],
      }),
    ).toThrow('proportional-with-priority');
    expect(() =>
      assertPublicUtilityRationingTerms({
        ...rationing(),
        rules: [{ ...rationing().rules[0]!, publishedAt: -1 }],
      }),
    ).toThrow('published-at');
  });
});
