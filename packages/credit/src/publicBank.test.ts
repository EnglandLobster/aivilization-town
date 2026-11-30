import { expect, test } from 'vitest';
import {
  applyPublicBankChange,
  assertPublicBankTerms,
  creditPolicyWithPublicBank,
  decidePublicBankChange,
  initialPublicBank,
} from './publicBank';
import type { CreditPolicy } from './policy';

const DEFAULT_CREDIT_POLICY: CreditPolicy = {
  policyVersion: 'credit-v1',
  depositDailyInterestRate: 0.001,
  loanDailyInterestRate: 0.01,
  loanTermDays: 30,
  accrualCadenceMs: 86_400_000,
  reserveRatio: 0.2,
  maxLoansPerAgent: 1,
  graceMissedPayments: 3,
  baseLoanLimit: 5000,
  creditLimitRepaidBonusRatio: 0.2,
  creditLimitDefaultPenaltyRatio: 0.5,
  creditLimitMinMultiplier: 0.1,
  creditLimitMaxMultiplier: 3,
  source: 'fixture',
};

const source = {
  kind: 'public-decision' as const,
  proposalId: 'p',
  actorId: 'a',
  procedureRevision: 1,
};

test('the three bank values change only within bounds, by revision; the rest of the policy stays', () => {
  const founded = initialPublicBank(DEFAULT_CREDIT_POLICY, 0);
  expect(founded.revision).toBe(1);
  const terms = { depositDailyInterestRate: 0.005, loanDailyInterestRate: 0.02, reserveRatio: 0.5 };
  const change = decidePublicBankChange({
    state: founded,
    expectedRevision: 1,
    terms,
    at: 10,
    source,
  });
  const next = applyPublicBankChange(founded, change);
  expect(next).toMatchObject({ revision: 2, terms, changedAt: 10, source });
  expect(creditPolicyWithPublicBank(DEFAULT_CREDIT_POLICY, next)).toEqual({
    ...DEFAULT_CREDIT_POLICY,
    ...terms,
  });
  expect(() =>
    decidePublicBankChange({ state: next, expectedRevision: 1, terms, at: 11, source }),
  ).toThrow('public-bank-revision-conflict');
  for (const bad of [
    { ...terms, depositDailyInterestRate: 0.03 },
    { ...terms, loanDailyInterestRate: 0.06 },
    { ...terms, reserveRatio: 0.05 },
    { ...terms, reserveRatio: Number.NaN },
    { ...terms, extra: 1 },
  ])
    expect(() => assertPublicBankTerms(bad as never)).toThrow('invalid-public-bank-terms');
});
