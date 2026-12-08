import { describe, expect, test } from 'vitest';
import {
  activePledgeFor,
  assertBilateralLoanContract,
  assertNoDoublePledge,
  assertPledgeDefaultTransfer,
  assertPledgeRegistration,
  type BilateralLoanContract,
  type PledgeRegistration,
} from './index';

const pledge: PledgeRegistration = {
  version: 'secured-credit-v1',
  pledgeId: 'pledge-1',
  assetId: 'batch-1',
  assetKind: 'durable-batch',
  debtorId: 'r1',
  lenderId: 'bank',
  value: 100,
  registeredAt: 10,
  status: 'active',
};

const loan: BilateralLoanContract = {
  version: 'secured-credit-v1',
  contractId: 'loan-1',
  lenderId: 'bank',
  borrowerId: 'r1',
  principal: 100,
  currency: 'CNY',
  interestRateBps: 500,
  dueAt: 1_000,
  pledgeIds: ['pledge-1'],
  defaultAfterMissed: 3,
};

describe('secured-credit-v1 contract', () => {
  test('accepts a pledge, a loan and a default transfer', () => {
    expect(() => assertPledgeRegistration(pledge)).not.toThrow();
    expect(() => assertBilateralLoanContract(loan)).not.toThrow();
    expect(() => assertNoDoublePledge([pledge])).not.toThrow();
    expect(activePledgeFor([pledge], 'batch-1')).toEqual(pledge);
    expect(activePledgeFor([{ ...pledge, status: 'released' }], 'batch-1')).toBeUndefined();
    expect(() =>
      assertPledgeDefaultTransfer({
        version: 'secured-credit-v1',
        contractId: 'loan-1',
        pledgeId: 'pledge-1',
        assetId: 'batch-1',
        fromId: 'r1',
        toId: 'bank',
        at: 100,
      }),
    ).not.toThrow();
  });

  test('a thing is never pledged twice while the first lien is active', () => {
    const second = { ...pledge, pledgeId: 'pledge-2', lenderId: 'other' };
    expect(() => assertNoDoublePledge([pledge, second])).toThrow(
      'invalid-pledge-double-pledge:batch-1',
    );
    expect(() => assertNoDoublePledge([{ ...pledge, status: 'released' }, second])).not.toThrow();
  });

  test('refuses a self-pledge, bad value and unknown asset kind', () => {
    expect(() => assertPledgeRegistration({ ...pledge, lenderId: 'r1' })).toThrow(
      'invalid-pledge:self',
    );
    expect(() => assertPledgeRegistration({ ...pledge, value: 0 })).toThrow('invalid-pledge:value');
    expect(() => assertPledgeRegistration({ ...pledge, assetKind: 'house' as never })).toThrow(
      'invalid-pledge:asset-kind',
    );
    expect(() => assertPledgeRegistration({ ...pledge, status: 'lost' as never })).toThrow(
      'invalid-pledge:status',
    );
    expect(() => assertPledgeRegistration({ ...pledge, version: 'x' as never })).toThrow(
      'invalid-pledge:version',
    );
    expect(() => assertPledgeRegistration(null as never)).toThrow('invalid-pledge:shape');
    expect(() => assertBilateralLoanContract({ ...loan, borrowerId: 'bank' })).toThrow(
      'invalid-bilateral-loan:self',
    );
    expect(() => assertBilateralLoanContract({ ...loan, interestRateBps: -1 })).toThrow(
      'invalid-bilateral-loan:rate',
    );
    expect(() => assertBilateralLoanContract({ ...loan, interestRateBps: 100_001 })).toThrow(
      'invalid-bilateral-loan:rate',
    );
    expect(() => assertBilateralLoanContract({ ...loan, pledgeIds: ['a', 'a'] })).toThrow(
      'invalid-bilateral-loan:duplicate-pledge',
    );
    expect(() => assertBilateralLoanContract({ ...loan, defaultAfterMissed: 0 })).toThrow(
      'invalid-bilateral-loan:default-after',
    );
    expect(() => assertBilateralLoanContract({ ...loan, version: 'x' as never })).toThrow(
      'invalid-bilateral-loan:version',
    );
    expect(() => assertBilateralLoanContract(null as never)).toThrow(
      'invalid-bilateral-loan:shape',
    );
    expect(() =>
      assertPledgeDefaultTransfer({
        version: 'secured-credit-v1',
        contractId: 'loan-1',
        pledgeId: 'pledge-1',
        assetId: 'batch-1',
        fromId: 'r1',
        toId: 'r1',
        at: 100,
      }),
    ).toThrow('invalid-pledge-default-transfer:self');
    expect(() =>
      assertPledgeDefaultTransfer({
        version: 'x' as never,
        contractId: 'loan-1',
        pledgeId: 'p',
        assetId: 'a',
        fromId: 'r1',
        toId: 'bank',
        at: 1,
      }),
    ).toThrow('invalid-pledge-default-transfer:version');
    expect(() => assertPledgeDefaultTransfer(null as never)).toThrow(
      'invalid-pledge-default-transfer:shape',
    );
  });
});
