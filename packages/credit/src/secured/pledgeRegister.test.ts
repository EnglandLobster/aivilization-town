import { describe, expect, test } from 'vitest';
import {
  PLEDGE_RELEASE_REASONS,
  activePledgeOf,
  applyPledgeEvent,
  createPledgeLedger,
  createPledgeLienPort,
  decidePledgeDefault,
  decideRegisterPledge,
  decideReleasePledge,
  type PledgeLedger,
  type PledgeRegistration,
} from '../index';
import type { BilateralLoanContract } from '../securedCredit';

const pledge = (overrides: Partial<PledgeRegistration> = {}): PledgeRegistration => ({
  version: 'secured-credit-v1',
  pledgeId: 'p1',
  assetId: 'asset-1',
  assetKind: 'durable-batch',
  debtorId: 'r1',
  lenderId: 'bank',
  value: 100,
  registeredAt: 1,
  status: 'active',
  ...overrides,
});

const contract: BilateralLoanContract = {
  version: 'secured-credit-v1',
  contractId: 'loan-1',
  lenderId: 'bank',
  borrowerId: 'r1',
  principal: 100,
  currency: 'CNY',
  interestRateBps: 500,
  dueAt: 1_000,
  pledgeIds: ['p1'],
  defaultAfterMissed: 2,
};

function register(ledger: PledgeLedger, value: PledgeRegistration): PledgeLedger {
  const decision = decideRegisterPledge({ ledger, pledge: value });
  if (!decision.accepted) throw new Error(decision.reason);
  return decision.next;
}

describe('pledge registration and one thing never pledged twice', () => {
  test('registers an active lien, refuses a duplicate id and a second lien on the same asset', () => {
    const ledger = createPledgeLedger();
    const first = decideRegisterPledge({ ledger, pledge: pledge() });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    expect(first.events).toEqual([{ type: 'PledgeRegistered', pledge: pledge() }]);
    expect(activePledgeOf(first.next, 'asset-1')?.pledgeId).toBe('p1');

    expect(decideRegisterPledge({ ledger: first.next, pledge: pledge() })).toEqual({
      accepted: false,
      reason: 'pledge:duplicate-id:p1',
    });
    expect(
      decideRegisterPledge({
        ledger: first.next,
        pledge: pledge({ pledgeId: 'p2', lenderId: 'someone-else' }),
      }),
    ).toEqual({ accepted: false, reason: 'invalid-pledge-double-pledge:asset-1' });
  });

  test('refuses a non-owner, a value below the floor, a self pledge and a malformed pledge', () => {
    const ledger = createPledgeLedger();
    expect(decideRegisterPledge({ ledger, pledge: pledge(), assetOwnerId: 'other' })).toEqual({
      accepted: false,
      reason: 'pledge:not-owner:asset-1',
    });
    expect(decideRegisterPledge({ ledger, pledge: pledge(), assetOwnerId: 'r1' }).accepted).toBe(
      true,
    );
    expect(
      decideRegisterPledge({ ledger, pledge: pledge({ value: 5 }), minPledgeValue: 10 }),
    ).toEqual({ accepted: false, reason: 'pledge:value-below-minimum:asset-1' });
    expect(decideRegisterPledge({ ledger, pledge: pledge({ lenderId: 'r1' }) })).toEqual({
      accepted: false,
      reason: 'invalid:invalid-pledge:self',
    });
    expect(decideRegisterPledge({ ledger, pledge: pledge({ status: 'released' }) })).toEqual({
      accepted: false,
      reason: 'pledge:registration-must-be-active',
    });
    expect(
      decideRegisterPledge({ ledger, pledge: { ...pledge(), assetKind: 'house' as never } }),
    ).toEqual({ accepted: false, reason: 'invalid:invalid-pledge:asset-kind:house' });
  });

  test('release frees the asset and a released lien can be replaced', () => {
    const ledger = register(createPledgeLedger(), pledge());
    const released = decideReleasePledge({
      ledger,
      pledgeId: 'p1',
      at: 2,
      reason: 'manual',
    });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    expect(activePledgeOf(released.next, 'asset-1')).toBeUndefined();
    expect(released.next.releases).toEqual([
      { pledgeId: 'p1', assetId: 'asset-1', releasedAt: 2, reason: 'manual' },
    ]);
    const replacement = decideRegisterPledge({
      ledger: released.next,
      pledge: pledge({ pledgeId: 'p2' }),
    });
    expect(replacement.accepted).toBe(true);
    expect(PLEDGE_RELEASE_REASONS).toContain('repaid');
  });

  test('refuses releasing an unknown, already released or prematurely released lien', () => {
    const ledger = register(createPledgeLedger(), pledge());
    expect(decideReleasePledge({ ledger, pledgeId: 'missing', at: 2, reason: 'manual' })).toEqual({
      accepted: false,
      reason: 'pledge:unknown:missing',
    });
    expect(decideReleasePledge({ ledger, pledgeId: 'p1', at: 2, reason: 'nope' as never })).toEqual(
      { accepted: false, reason: 'pledge:invalid-release-reason:nope' },
    );
    expect(decideReleasePledge({ ledger, pledgeId: 'p1', at: 0, reason: 'manual' })).toEqual({
      accepted: false,
      reason: 'pledge:invalid-release-time',
    });
    const released = decideReleasePledge({ ledger, pledgeId: 'p1', at: 2, reason: 'repaid' });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    expect(
      decideReleasePledge({ ledger: released.next, pledgeId: 'p1', at: 3, reason: 'manual' }),
    ).toEqual({ accepted: false, reason: 'pledge:not-active:p1' });
  });
});

describe('the real lien port refuses a move or an over-consumption', () => {
  test('an unpledged asset may move freely', () => {
    const port = createPledgeLienPort(createPledgeLedger());
    expect(port.activeLien('asset-1')).toBeUndefined();
    expect(port.mayMove('asset-1')).toEqual({ allowed: true });
    expect(port.mayMove('asset-1', 0)).toEqual({ allowed: true });
  });

  test('a pledged asset cannot leave and cannot be consumed below its pledged value', () => {
    const ledger = register(createPledgeLedger(), pledge());
    const port = createPledgeLienPort(ledger);
    expect(port.activeLien('asset-1')).toEqual({
      pledgeId: 'p1',
      assetId: 'asset-1',
      debtorId: 'r1',
      lenderId: 'bank',
      value: 100,
    });
    expect(port.mayMove('asset-1')).toEqual({
      allowed: false,
      reason: 'pledged',
      pledgeId: 'p1',
    });
    expect(port.mayMove('asset-1', 99)).toEqual({
      allowed: false,
      reason: 'below-pledge-value',
      pledgeId: 'p1',
    });
    expect(port.mayMove('asset-1', 100)).toEqual({ allowed: true });
    expect(port.mayMove('asset-1', 120)).toEqual({ allowed: true });
  });
});

describe('default transfers exactly the named assets', () => {
  test('every active pledge the contract names moves from borrower to lender', () => {
    let ledger = register(createPledgeLedger(), pledge());
    ledger = register(ledger, pledge({ pledgeId: 'p2', assetId: 'asset-2', assetKind: 'lease' }));
    const defaulted = decidePledgeDefault({
      ledger,
      contract: { ...contract, pledgeIds: ['p1', 'p2'] },
      at: 50,
    });
    expect(defaulted.accepted).toBe(true);
    if (!defaulted.accepted) return;
    expect(defaulted.events).toEqual([
      {
        type: 'PledgeDefaultTransferred',
        transfer: {
          version: 'secured-credit-v1',
          contractId: 'loan-1',
          pledgeId: 'p1',
          assetId: 'asset-1',
          fromId: 'r1',
          toId: 'bank',
          at: 50,
        },
        assetKind: 'durable-batch',
      },
      {
        type: 'PledgeDefaultTransferred',
        transfer: {
          version: 'secured-credit-v1',
          contractId: 'loan-1',
          pledgeId: 'p2',
          assetId: 'asset-2',
          fromId: 'r1',
          toId: 'bank',
          at: 50,
        },
        assetKind: 'lease',
      },
    ]);
    expect(defaulted.next.pledges.p1?.status).toBe('defaulted');
    expect(defaulted.next.pledges.p2?.status).toBe('defaulted');
    expect(defaulted.next.defaultTransfers).toHaveLength(2);
  });

  test('refuses a missing, inactive or mismatched pledge instead of transferring partially', () => {
    const ledger = register(createPledgeLedger(), pledge());
    expect(
      decidePledgeDefault({ ledger, contract: { ...contract, pledgeIds: ['missing'] }, at: 5 }),
    ).toEqual({ accepted: false, reason: 'pledge:unknown:missing' });
    const released = decideReleasePledge({ ledger, pledgeId: 'p1', at: 2, reason: 'repaid' });
    expect(released.accepted).toBe(true);
    if (!released.accepted) return;
    expect(decidePledgeDefault({ ledger: released.next, contract, at: 5 })).toEqual({
      accepted: false,
      reason: 'pledge:not-active:p1',
    });
    expect(
      decidePledgeDefault({ ledger, contract: { ...contract, borrowerId: 'other' }, at: 5 }),
    ).toEqual({ accepted: false, reason: 'pledge:debtor-mismatch:p1' });
    expect(
      decidePledgeDefault({ ledger, contract: { ...contract, lenderId: 'other' }, at: 5 }),
    ).toEqual({ accepted: false, reason: 'pledge:lender-mismatch:p1' });
    expect(decidePledgeDefault({ ledger, contract, at: -1 })).toEqual({
      accepted: false,
      reason: 'pledge:invalid-default-time',
    });
    expect(
      decidePledgeDefault({
        ledger,
        contract: { ...contract, contractId: '' },
        at: 5,
      }),
    ).toEqual({ accepted: false, reason: 'invalid:invalid-bilateral-loan:id' });
  });
});

describe('the pledge applier validates recorded facts', () => {
  test('refuses duplicate, double-pledged and malformed registrations', () => {
    const ledger = register(createPledgeLedger(), pledge());
    expect(() => applyPledgeEvent(ledger, { type: 'PledgeRegistered', pledge: pledge() })).toThrow(
      'invalid-pledge-event:duplicate:p1',
    );
    expect(() =>
      applyPledgeEvent(createPledgeLedger(), {
        type: 'PledgeRegistered',
        pledge: pledge({ lenderId: 'r1' }),
      }),
    ).toThrow('invalid-pledge-event:invalid-pledge:self');
    expect(() =>
      applyPledgeEvent(createPledgeLedger(), {
        type: 'PledgeRegistered',
        pledge: pledge({ status: 'released' }),
      }),
    ).toThrow('invalid-pledge-event:register-status');
    const second = pledge({ pledgeId: 'p2' });
    expect(() => applyPledgeEvent(ledger, { type: 'PledgeRegistered', pledge: second })).toThrow(
      'invalid-pledge-event:double-pledge:asset-1',
    );
  });

  test('refuses a release that does not match the active lien', () => {
    const ledger = register(createPledgeLedger(), pledge());
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeReleased',
        pledge: pledge({ pledgeId: 'missing', status: 'released' }),
        at: 2,
        reason: 'manual',
      }),
    ).toThrow('invalid-pledge-event:unknown:missing');
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeReleased',
        pledge: pledge(),
        at: 2,
        reason: 'manual',
      }),
    ).toThrow('invalid-pledge-event:release-status');
  });

  test('refuses a default transfer that does not match the recorded lien', () => {
    const ledger = register(createPledgeLedger(), pledge());
    const transfer = {
      version: 'secured-credit-v1' as const,
      contractId: 'loan-1',
      pledgeId: 'p1',
      assetId: 'asset-1',
      fromId: 'r1',
      toId: 'bank',
      at: 5,
    };
    expect(() =>
      applyPledgeEvent(createPledgeLedger(), {
        type: 'PledgeDefaultTransferred',
        transfer,
        assetKind: 'durable-batch',
      }),
    ).toThrow('invalid-pledge-event:unknown:p1');
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeDefaultTransferred',
        transfer: { ...transfer, assetId: 'other' },
        assetKind: 'durable-batch',
      }),
    ).toThrow('invalid-pledge-event:asset-mismatch');
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeDefaultTransferred',
        transfer: { ...transfer, toId: 'other' },
        assetKind: 'durable-batch',
      }),
    ).toThrow('invalid-pledge-event:party-mismatch');
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeDefaultTransferred',
        transfer: { ...transfer, assetId: '' },
        assetKind: 'durable-batch',
      }),
    ).toThrow('invalid-pledge-event:invalid-pledge-default-transfer:asset');
    expect(() =>
      applyPledgeEvent(ledger, {
        type: 'PledgeDefaultTransferred',
        transfer,
        assetKind: 'house' as never,
      }),
    ).toThrow('invalid-pledge-event:asset-kind:house');
  });
});
