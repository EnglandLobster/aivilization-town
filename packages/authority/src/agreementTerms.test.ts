import { describe, expect, test } from 'vitest';
import {
  AGREEMENT_STOP_REASONS,
  assertAgreementBreachFact,
  assertDueSchedule,
  assertExactRevisionConsent,
  isAgreementStopReason,
  type AgreementBreachFact,
  type DueSchedule,
  type ExactRevisionConsent,
} from './index';

const due: DueSchedule = {
  version: 'due-schedule-v1',
  cadence: 'monthly',
  firstDueAt: 1_000,
  graceMs: 0,
};

const consent: ExactRevisionConsent = {
  version: 'exact-revision-consent-v1',
  agreementId: 'lease-1',
  revision: 2,
  partyIds: ['a', 'b'],
  consentedAt: [10, 12],
};

const breach: AgreementBreachFact = {
  version: 'agreement-breach-fact-v1',
  agreementId: 'lease-1',
  revision: 2,
  partyId: 'b',
  reason: 'breached',
  at: 30,
  amount: 100,
};

describe('agreement terms kernel', () => {
  test('accepts the shapes every clause uses', () => {
    expect(() => assertDueSchedule(due)).not.toThrow();
    expect(() => assertExactRevisionConsent(consent)).not.toThrow();
    expect(() => assertAgreementBreachFact(breach)).not.toThrow();
  });

  test('refuses an unknown cadence and reasons', () => {
    expect(() => assertDueSchedule({ ...due, cadence: 'weekly' as never })).toThrow(
      'invalid-due-schedule:cadence',
    );
    expect(() => assertDueSchedule({ ...due, firstDueAt: -1 })).toThrow(
      'invalid-due-schedule:first-due-at',
    );
    expect(() => assertDueSchedule({ ...due, graceMs: 1.5 })).toThrow('invalid-due-schedule:grace');
    expect(() => assertDueSchedule({ ...due, version: 'v0' as never })).toThrow(
      'invalid-due-schedule:version',
    );
    expect(() => assertDueSchedule(null as never)).toThrow('invalid-due-schedule:shape');
  });

  test('consent needs one time per party and no duplicates', () => {
    expect(() => assertExactRevisionConsent({ ...consent, partyIds: [] })).toThrow(
      'invalid-exact-revision-consent:parties',
    );
    expect(() => assertExactRevisionConsent({ ...consent, partyIds: ['a', 'a'] })).toThrow(
      'invalid-exact-revision-consent:duplicate-party',
    );
    expect(() => assertExactRevisionConsent({ ...consent, consentedAt: [1] })).toThrow(
      'invalid-exact-revision-consent:consent-times',
    );
    expect(() => assertExactRevisionConsent({ ...consent, revision: 0 })).toThrow(
      'invalid-exact-revision-consent:revision',
    );
    expect(() => assertExactRevisionConsent({ ...consent, agreementId: ' ' })).toThrow(
      'invalid-exact-revision-consent:agreement',
    );
    expect(() => assertExactRevisionConsent({ ...consent, version: 'x' as never })).toThrow(
      'invalid-exact-revision-consent:version',
    );
    expect(() => assertExactRevisionConsent(null as never)).toThrow(
      'invalid-exact-revision-consent:shape',
    );
  });

  test('breach is a fact with a closed reason and a non-negative amount', () => {
    expect(() => assertAgreementBreachFact({ ...breach, reason: 'storm' as never })).toThrow(
      'invalid-agreement-breach:reason',
    );
    expect(() => assertAgreementBreachFact({ ...breach, amount: -1 })).toThrow(
      'invalid-agreement-breach:amount',
    );
    expect(() => assertAgreementBreachFact({ ...breach, partyId: '' })).toThrow(
      'invalid-agreement-breach:party',
    );
    expect(() => assertAgreementBreachFact({ ...breach, version: 'x' as never })).toThrow(
      'invalid-agreement-breach:version',
    );
    expect(() => assertAgreementBreachFact(null as never)).toThrow(
      'invalid-agreement-breach:shape',
    );
  });

  test('the stop reason set is shared and closed', () => {
    expect(AGREEMENT_STOP_REASONS).toContain('out-of-stock');
    expect(isAgreementStopReason('budget-exhausted')).toBe(true);
    expect(isAgreementStopReason('weather')).toBe(false);
  });
});
