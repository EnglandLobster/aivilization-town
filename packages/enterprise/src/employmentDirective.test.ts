import { describe, expect, test } from 'vitest';
import type {
  CharterDecision,
  DirectiveScope,
  ExactRevisionConsent,
} from '@aivilization/authority';
import {
  compileDirectiveInertia,
  decideEmploymentDirective,
  resignEmployment,
  returnedDirective,
  reviseEmploymentScope,
  type DirectiveRequest,
  type EmploymentAgreement,
} from './employmentDirective';

const scope = (): DirectiveScope => ({
  version: 'directive-scope-v1',
  occupations: ['chef'],
  shifts: [
    {
      weekdays: [1, 2, 3, 4, 5],
      startMinute: 540,
      endMinute: 840,
      locationIds: ['kitchen'],
    },
  ],
  maxOvertimeMs: 3_600_000,
  industryTags: ['food'],
});

const agreement = (overrides: Partial<EmploymentAgreement> = {}): EmploymentAgreement => ({
  agreementId: 'agreement-1',
  enterpriseId: 'e-1',
  workerId: 'r-worker',
  occupation: 'chef',
  wageOffer: 100,
  revision: 1,
  status: 'active',
  directiveScope: scope(),
  ...overrides,
});

const request = (overrides: Partial<DirectiveRequest> = {}): DirectiveRequest => ({
  directiveId: 'd-1',
  agreementId: 'agreement-1',
  managerId: 'r-manager',
  occupation: 'chef',
  industryTag: 'food',
  weekday: 1,
  startMinute: 600,
  endMinute: 700,
  locationId: 'kitchen',
  overtimeMs: 0,
  ...overrides,
});

const allowed: CharterDecision = { allowed: true, reason: 'charter-allowed' };
const suspended: CharterDecision = {
  allowed: false,
  reason: 'charter-grant-suspended',
};

describe('employment directive', () => {
  test('an in-scope directive compiles into inertia with the manager as its source', () => {
    const outcome = decideEmploymentDirective({
      agreement: agreement(),
      request: request(),
      charter: allowed,
    });
    expect(outcome).toEqual({ decision: 'within-scope', reason: 'within-scope' });
    const inertia = compileDirectiveInertia({
      agreement: agreement(),
      request: request(),
      from: 1_000,
      until: 2_000,
    });
    expect(inertia).toMatchObject({
      workerId: 'r-worker',
      managerId: 'r-manager',
      occupation: 'chef',
      placeId: 'kitchen',
      from: 1_000,
      until: 2_000,
    });
    expect(Object.hasOwn(inertia, 'wageOffer')).toBe(false);
  });

  test('every scope boundary returns to the person with its own reason and never executes', () => {
    const cases: readonly [DirectiveRequest, string][] = [
      [request({ occupation: 'clerk' }), 'occupation-outside-scope'],
      [request({ industryTag: 'retail' }), 'industry-outside-scope'],
      [request({ weekday: 7 }), 'weekday-outside-scope'],
      [request({ startMinute: 480 }), 'hours-outside-scope'],
      [request({ locationId: 'street' }), 'location-outside-scope'],
      [request({ overtimeMs: 3_600_001 }), 'overtime-above-scope'],
    ];
    for (const [outside, reason] of cases) {
      expect(
        decideEmploymentDirective({ agreement: agreement(), request: outside, charter: allowed }),
      ).toEqual({ decision: 'returned', reason });
    }
    expect(
      decideEmploymentDirective({
        agreement: (() => {
          const { directiveScope: _scope, ...without } = agreement();
          void _scope;
          return without;
        })(),
        request: request(),
        charter: allowed,
      }),
    ).toEqual({ decision: 'returned', reason: 'scope-not-written' });
  });

  test('a suspended grant is refused; it is not handed back as a scope request', () => {
    expect(
      decideEmploymentDirective({ agreement: agreement(), request: request(), charter: suspended }),
    ).toEqual({ decision: 'returned', reason: 'manager-grant-suspended' });
    expect(
      decideEmploymentDirective({
        agreement: agreement(),
        request: request(),
        charter: { allowed: false, reason: 'charter-grant-missing' },
      }),
    ).toEqual({ decision: 'returned', reason: 'manager-role-not-authorized' });
  });

  test('a manager cannot direct their own contract and an ended contract executes nothing', () => {
    expect(
      decideEmploymentDirective({
        agreement: agreement(),
        request: request({ managerId: 'r-worker' }),
        charter: allowed,
      }),
    ).toEqual({ decision: 'returned', reason: 'worker-mismatch' });
    expect(
      decideEmploymentDirective({
        agreement: agreement({ status: 'resigned' }),
        request: request(),
        charter: allowed,
      }),
    ).toEqual({ decision: 'returned', reason: 'agreement-not-active' });
  });

  test('a directive and its returned request carry no wage or contract revision', () => {
    const returned = returnedDirective(agreement(), request(), 5, 'overtime-above-scope');
    expect(Object.hasOwn(returned, 'wageOffer')).toBe(false);
    expect(Object.hasOwn(returned, 'revision')).toBe(false);
    expect(returned).toMatchObject({
      workerId: 'r-worker',
      managerId: 'r-manager',
      reason: 'overtime-above-scope',
    });
  });

  test('changing the scope needs both parties at the exact next revision', () => {
    const consent: ExactRevisionConsent = {
      version: 'exact-revision-consent-v1',
      agreementId: 'agreement-1',
      revision: 2,
      partyIds: ['r-worker', 'r-manager'],
      consentedAt: [4, 5],
    };
    const revised = reviseEmploymentScope({
      agreement: agreement(),
      next: { ...scope(), maxOvertimeMs: 0 },
      consent,
      at: 5,
    });
    expect(revised.revision).toBe(2);
    expect(revised.directiveScope?.maxOvertimeMs).toBe(0);
    expect(() =>
      reviseEmploymentScope({
        agreement: agreement(),
        next: scope(),
        consent: { ...consent, revision: 1 },
        at: 5,
      }),
    ).toThrow('revision-mismatch');
  });

  test('the worker may resign at any time', () => {
    expect(resignEmployment(agreement(), 9).status).toBe('resigned');
    expect(() => resignEmployment(agreement({ status: 'resigned' }), 9)).toThrow(
      'employment-agreement-not-active',
    );
  });
});
