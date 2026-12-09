import { describe, expect, test } from 'vitest';
import {
  assertGuaranteeTerms,
  canViewGuarantee,
  guaranteeParties,
  type GuaranteeTerms,
} from './guarantee';

const terms = (): GuaranteeTerms => ({
  version: 'credit-guarantee-v1',
  guaranteeId: 'g-1',
  contractId: 'loan-1',
  guarantorId: 'r-guarantor',
  debtorId: 'r-debtor',
  creditorId: 'bank',
  maxAmount: 1_000,
  agreedAt: 0,
});

describe('credit guarantee contract', () => {
  test('only the three parties can see a guarantee', () => {
    expect(() => assertGuaranteeTerms(terms())).not.toThrow();
    expect(guaranteeParties(terms())).toEqual(['r-guarantor', 'r-debtor', 'bank']);
    expect(canViewGuarantee(terms(), 'r-guarantor')).toBe(true);
    expect(canViewGuarantee(terms(), 'stranger')).toBe(false);
  });

  test('rejects a party collision, a negative cap and a bad version', () => {
    expect(() => assertGuaranteeTerms({ ...terms(), guarantorId: 'r-debtor' })).toThrow(
      'party-collision',
    );
    expect(() => assertGuaranteeTerms({ ...terms(), maxAmount: -1 })).toThrow('max-amount');
    expect(() => assertGuaranteeTerms({ ...terms(), agreedAt: -1 })).toThrow('agreed-at');
    expect(() => assertGuaranteeTerms({ ...terms(), version: 'x' as never })).toThrow('version');
  });
});
