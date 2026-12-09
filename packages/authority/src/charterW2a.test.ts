import { describe, expect, test } from 'vitest';
import {
  assertCharterKernel,
  assertNoHoldingCycle,
  isAuthorizationSource,
  isAuthorizationStatus,
  type CharterKernel,
} from './charterKernel';
import { assertDirectiveScope, type DirectiveScope } from './directiveScope';

const kernel = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-noodle',
  revision: 1,
  roles: [
    {
      roleId: 'manager',
      subjectId: 'e-noodle',
      operationIds: ['schedule', 'order-stock'],
      delegable: true,
    },
  ],
  grants: [
    {
      grantId: 'g-1',
      roleId: 'manager',
      actorId: 'r-manager',
      subjectId: 'e-noodle',
      operationIds: ['schedule'],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [{ appointmentId: 'a-1', roleId: 'manager', holderId: 'r-manager', from: 0 }],
  holdings: [{ holderSubjectId: 'e-holdco', heldSubjectId: 'e-noodle', shareBps: 6_000 }],
  amendment: { revision: 1, proposerRoles: ['manager'], consentBps: 5_000, maxDelegationDepth: 1 },
});

describe('charter kernel contract', () => {
  test('accepts a valid kernel and the frozen closed sets', () => {
    expect(() => assertCharterKernel(kernel())).not.toThrow();
    expect(isAuthorizationSource('charter-grant')).toBe(true);
    expect(isAuthorizationSource('divine')).toBe(false);
    expect(isAuthorizationStatus('suspended')).toBe(true);
    expect(isAuthorizationStatus('forged')).toBe(false);
    expect(() => assertNoHoldingCycle([])).not.toThrow();
  });

  test('rejects a holding cycle and malformed grants', () => {
    expect(() =>
      assertNoHoldingCycle([
        { holderSubjectId: 'a', heldSubjectId: 'b' },
        { holderSubjectId: 'b', heldSubjectId: 'a' },
      ]),
    ).toThrow('holding-cycle');
    const badSource = kernel();
    expect(() =>
      assertCharterKernel({
        ...badSource,
        grants: [{ ...badSource.grants[0]!, source: 'divine' as never }],
      }),
    ).toThrow('source');
    const badStatus = kernel();
    expect(() =>
      assertCharterKernel({
        ...badStatus,
        grants: [{ ...badStatus.grants[0]!, status: 'forged' as never }],
      }),
    ).toThrow('status');
    expect(() => assertCharterKernel({ ...kernel(), version: 'x' as never })).toThrow('version');
    expect(() => assertCharterKernel({ ...kernel(), revision: 0 })).toThrow('revision');
    expect(() =>
      assertCharterKernel({
        ...kernel(),
        roles: [{ ...kernel().roles[0]!, subjectId: 'other' }],
      }),
    ).toThrow('foreign-subject');
    expect(() =>
      assertCharterKernel({
        ...kernel(),
        grants: [{ ...kernel().grants[0]!, roleId: 'missing' }],
      }),
    ).toThrow('unknown-role');
    expect(() =>
      assertCharterKernel({
        ...kernel(),
        appointments: [{ ...kernel().appointments[0]!, until: -1 }],
      }),
    ).toThrow('until');
    expect(() =>
      assertCharterKernel({
        ...kernel(),
        holdings: [{ holderSubjectId: 'a', heldSubjectId: 'b', shareBps: 20_000 }],
      }),
    ).toThrow('share');
    expect(() =>
      assertCharterKernel({
        ...kernel(),
        amendment: { ...kernel().amendment, proposerRoles: ['missing'] },
      }),
    ).toThrow('amendment');
    expect(() => assertCharterKernel({ ...kernel(), amendment: null as never })).toThrow(
      'amendment',
    );
  });
});

const scope = (): DirectiveScope => ({
  version: 'directive-scope-v1',
  occupations: ['chef'],
  shifts: [
    { weekdays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 840, locationIds: ['noodle-shop'] },
  ],
  maxOvertimeMs: 3_600_000,
  industryTags: ['food'],
});

describe('directive scope contract', () => {
  test('accepts a written scope and rejects an empty or inverted shift', () => {
    expect(() => assertDirectiveScope(scope())).not.toThrow();
    expect(() =>
      assertDirectiveScope({
        ...scope(),
        shifts: [{ ...scope().shifts[0]!, endMinute: 540 }],
      }),
    ).toThrow('empty-window');
    expect(() => assertDirectiveScope({ ...scope(), shifts: [] })).toThrow('shifts');
    expect(() => assertDirectiveScope({ ...scope(), occupations: ['chef', 'chef'] })).toThrow(
      'occupations',
    );
    expect(() => assertDirectiveScope({ ...scope(), maxOvertimeMs: -1 })).toThrow('overtime');
    expect(() =>
      assertDirectiveScope({
        ...scope(),
        shifts: [{ ...scope().shifts[0]!, weekdays: [0] }],
      }),
    ).toThrow('weekday');
    expect(() => assertDirectiveScope({ ...scope(), version: 'x' as never })).toThrow('version');
    expect(() => assertDirectiveScope({ ...scope(), industryTags: [''] })).toThrow('industry-tags');
  });
});
