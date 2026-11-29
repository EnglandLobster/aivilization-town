import { expect, test } from 'vitest';
import {
  assertPublicAction,
  assertPublicGrant,
  createPublicGovernanceState,
  decidePublicPaymentFunding,
  enablePublicPaymentsAuthority,
  PUBLIC_PAYMENTS_GRANT,
  type PublicAction,
  type PublicJurisdictionGrant,
} from './index';

const grant: PublicJurisdictionGrant = {
  id: 'town',
  source: {
    kind: 'explicit-scenario-grant',
    version: 'fixture-v1',
    description: 'Explicit scenario public authority, not resident consent.',
  },
  residents: ['a', 'b', 'c'],
  actions: ['set-tax', 'set-budget', 'set-subsidy', 'set-procedure', 'invalidate-decision'],
};
const procedure = {
  electorate: ['a', 'b', 'c'],
  minimumTurnout: 2,
  minimumYes: 2,
  allowVoteChanges: true,
  minimumVotingMs: 100,
  maximumVotingMs: 1000,
  executionWindowMs: 1000,
  executors: 'electorate' as const,
};
const pay: PublicAction = {
  kind: 'pay',
  source: { kind: 'budget', service: 'education' },
  recipient: { kind: 'resident', id: 'b' },
  amount: 25,
  purpose: 'Teacher pay for this week',
};

test('the payment grant is an explicit extension; without it a pay action is outside the grant', () => {
  const s = createPublicGovernanceState(grant, procedure);
  expect(() => assertPublicAction(pay, s.grant)).toThrow('invalid-public-governance');
  const enabled = enablePublicPaymentsAuthority(s);
  expect(enabled.grant.payments).toEqual(PUBLIC_PAYMENTS_GRANT);
  expect(() => assertPublicAction(pay, enabled.grant)).not.toThrow();
  expect(() => enablePublicPaymentsAuthority(enabled)).toThrow('public-payments-already-enabled');
  // A grant cannot list pay without the extension, or carry the extension without pay.
  expect(() => assertPublicGrant({ ...grant, actions: [...grant.actions, 'pay'] })).toThrow();
  expect(() => assertPublicGrant({ ...grant, payments: PUBLIC_PAYMENTS_GRANT })).toThrow();
});

test('a pay action has an exact shape: public source, named recipient, positive amount, short purpose', () => {
  const g = enablePublicPaymentsAuthority(createPublicGovernanceState(grant, procedure)).grant;
  const valid: PublicAction[] = [
    pay,
    { ...pay, source: { kind: 'treasury' }, recipient: { kind: 'enterprise', id: 'firm' } },
    { ...pay, recipient: { kind: 'common-account', id: 'pool' } },
    { ...pay, recipient: { kind: 'treasury' } },
    { ...pay, recipient: { kind: 'budget', service: 'healthcare' } },
    { ...pay, amount: 0.01 },
  ];
  for (const action of valid) expect(() => assertPublicAction(action, g)).not.toThrow();
  const invalid: unknown[] = [
    { ...pay, recipient: { kind: 'budget', service: 'education' } },
    { ...pay, amount: 0 },
    { ...pay, amount: -1 },
    { ...pay, amount: Number.POSITIVE_INFINITY },
    { ...pay, purpose: '' },
    { ...pay, purpose: 'x'.repeat(501) },
    { ...pay, expectedRevision: 0 },
    { ...pay, source: { kind: 'resident', id: 'a' } },
    { ...pay, source: { kind: 'budget' } },
    { ...pay, recipient: { kind: 'resident', id: 'b', share: 1 } },
    { ...pay, recipient: { kind: 'bank', id: 'x' } },
  ];
  for (const action of invalid)
    expect(() => assertPublicAction(action as PublicAction, g)).toThrow();
});

test('funding is whole or refused: an exact balance pays, a cent short refuses, nothing partial', () => {
  const ok = { recipientAvailable: true };
  expect(decidePublicPaymentFunding({ ...ok, amount: 25, sourceBalance: 25 })).toEqual({
    accepted: true,
  });
  expect(decidePublicPaymentFunding({ ...ok, amount: 25, sourceBalance: 24.99 })).toEqual({
    accepted: false,
    reason: 'public-payment-source-insufficient',
  });
  expect(decidePublicPaymentFunding({ ...ok, amount: 25, sourceBalance: undefined })).toEqual({
    accepted: false,
    reason: 'public-payment-source-not-found',
  });
  expect(
    decidePublicPaymentFunding({ amount: 25, sourceBalance: 100, recipientAvailable: false }),
  ).toEqual({ accepted: false, reason: 'public-payment-recipient-not-available' });
});
