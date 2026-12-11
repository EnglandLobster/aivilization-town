import { describe, expect, test } from 'vitest';
import { W4_BANKING_EVENT_TYPES } from '@aivilization/world';
import { OBSERVATION_FACT_KINDS_V6 } from '@aivilization/observability';
import {
  bankingFactsOf,
  isW4BankingObservedType,
  translateW4BankingFact,
  W4_BANKING_OBSERVED_EVENT_TYPES,
} from './w4Banking';

describe('W4 block Ⅰ v6 translator (block-owned pin)', () => {
  test('observes exactly its own family', () => {
    const family = new Set<string>(W4_BANKING_EVENT_TYPES);
    for (const type of W4_BANKING_OBSERVED_EVENT_TYPES) expect(family.has(type), type).toBe(true);
    expect([...W4_BANKING_OBSERVED_EVENT_TYPES].sort()).toEqual([...W4_BANKING_EVENT_TYPES].sort());
    expect(isW4BankingObservedType('InsolvencyFiled')).toBe(false);
    expect(translateW4BankingFact({ type: 'TaxAssessed', payload: {}, at: 0, eventIndex: 0 })).toBe(
      undefined,
    );
  });

  test('every family type translates (no untranslated count) and never throws on a malformed payload', () => {
    for (const type of W4_BANKING_EVENT_TYPES) {
      const result = translateW4BankingFact({ type, payload: {}, at: 0, eventIndex: 0 });
      expect(result?.recognized, type).toBe(true);
      expect(result?.untranslated, type).toBeUndefined();
      for (const fact of result?.facts ?? []) {
        expect(OBSERVATION_FACT_KINDS_V6).toContain(fact.kind);
        for (const value of Object.values(fact))
          if (typeof value === 'string') expect(value.trim().length).toBeGreaterThan(0);
      }
      expect(() =>
        translateW4BankingFact({
          type,
          payload: { loan: 7, sheet: [1], facility: null, distribution: { lines: 'x' } },
          at: 0,
          eventIndex: 0,
        }),
      ).not.toThrow();
    }
  });

  test('financial-account subjects are tagged; amounts are integer cents', () => {
    const [drawn] = bankingFactsOf('LiquidityWindowDrawn', {
      facility: { bankId: 'b', facilityId: 'w', principalCents: 1234 },
    });
    expect(drawn).toMatchObject({
      kind: 'bank-liquidity',
      flowSubject: 'financial:lender-of-last-resort',
      amountCents: 1234,
    });
    const [premium] = bankingFactsOf('DepositInsurancePremiumPaid', {
      bankId: 'b',
      premiumCents: 5,
    });
    expect(premium?.flowSubject).toBe('financial:deposit-insurance');
    const paid = bankingFactsOf('DepositInsurancePaid', {
      bankId: 'b',
      resolutionId: 'r',
      totalCents: 10,
      distribution: {
        lines: [{ partyId: 'x', tier: 'depositors', claimId: 'deposit:x', amountCents: 3 }],
      },
    });
    expect(paid.map((entry) => entry.kind)).toEqual(['deposit-insurance', 'bank-resolution']);
    const [sheet] = bankingFactsOf('BankSheetPublished', {
      sheet: { bankId: 'b', reservesCents: 9, equityCents: -4 },
      period: 'm1',
    });
    expect(sheet?.status).toBe('equity-negative');
  });
});
