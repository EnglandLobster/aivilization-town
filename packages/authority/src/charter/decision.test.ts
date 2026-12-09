import { describe, expect, test } from 'vitest';
import type { CharterKernel } from '../charterKernel';
import {
  amendCharter,
  appointCharterRole,
  charterAuthorizes,
  decideCharterOperation,
  issueCharterGrant,
  registerSubjectHolding,
  rolesHeldBy,
  suspendCharterGrant,
} from './decision';

const kernel = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-subject',
  revision: 1,
  roles: [
    {
      roleId: 'manager',
      subjectId: 'e-subject',
      operationIds: ['schedule', 'issue-grant', 'appoint-role', 'amend-charter'],
      delegable: false,
    },
    {
      roleId: 'worker',
      subjectId: 'e-subject',
      operationIds: ['work-shift'],
      delegable: false,
    },
  ],
  grants: [
    {
      grantId: 'g-manager',
      roleId: 'manager',
      actorId: 'r-manager',
      subjectId: 'e-subject',
      operationIds: ['schedule', 'issue-grant', 'appoint-role', 'amend-charter'],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [{ appointmentId: 'a-manager', roleId: 'manager', holderId: 'r-manager', from: 0 }],
  holdings: [],
  amendment: {
    revision: 1,
    proposerRoles: ['manager'],
    consentBps: 5_000,
    maxDelegationDepth: 1,
  },
});

const request = (overrides: Partial<Parameters<typeof decideCharterOperation>[1]> = {}) => ({
  subjectId: 'e-subject',
  actorId: 'r-manager',
  roleId: 'manager',
  operationId: 'schedule',
  at: 10,
  ...overrides,
});

describe('charter decision', () => {
  test('allows an active grant held through an appointment', () => {
    expect(decideCharterOperation(kernel(), request())).toMatchObject({
      allowed: true,
      reason: 'charter-allowed',
      grantId: 'g-manager',
      source: 'charter-grant',
    });
    expect(charterAuthorizes(kernel(), request())).toBe(true);
  });

  test('refuses a suspended grant even though it exists', () => {
    const suspended = suspendCharterGrant(kernel(), 'g-manager', 5);
    expect(suspended.accepted).toBe(true);
    if (!suspended.accepted) return;
    expect(decideCharterOperation(suspended.kernel, request())).toEqual({
      allowed: false,
      reason: 'charter-grant-suspended',
    });
  });

  test('refuses an operation the role does not bundle, a missing grant and a foreign subject', () => {
    expect(decideCharterOperation(kernel(), request({ operationId: 'pay-wages' }))).toEqual({
      allowed: false,
      reason: 'charter-operation-not-in-role',
    });
    expect(decideCharterOperation(kernel(), request({ actorId: 'r-stranger' }))).toEqual({
      allowed: false,
      reason: 'charter-grant-missing',
    });
    expect(decideCharterOperation(kernel(), request({ subjectId: 'e-other' }))).toEqual({
      allowed: false,
      reason: 'charter-subject-mismatch',
    });
    expect(decideCharterOperation(kernel(), request({ roleId: 'missing' }))).toEqual({
      allowed: false,
      reason: 'charter-role-unknown',
    });
  });

  test('refuses an appointment that has not begun or has ended', () => {
    const early = kernel();
    const future = {
      ...early,
      appointments: [{ ...early.appointments[0]!, from: 20 }],
    };
    expect(decideCharterOperation(future, request())).toEqual({
      allowed: false,
      reason: 'charter-appointment-not-yet-effective',
    });
    const ended = {
      ...early,
      appointments: [{ ...early.appointments[0]!, from: 0, until: 5 }],
    };
    expect(decideCharterOperation(ended, request())).toEqual({
      allowed: false,
      reason: 'charter-appointment-ended',
    });
  });

  test('a statutory grant is conferred by law and needs no appointment', () => {
    const statutory: CharterKernel = {
      ...kernel(),
      roles: [
        {
          roleId: 'guardian',
          subjectId: 'e-subject',
          operationIds: ['manage-ward-property'],
          delegable: false,
        },
      ],
      grants: [
        {
          grantId: 'g-guardian',
          roleId: 'guardian',
          actorId: 'r-guardian',
          subjectId: 'e-subject',
          operationIds: ['manage-ward-property'],
          source: 'statutory',
          status: 'active',
          grantedAt: 0,
          revision: 1,
        },
      ],
      appointments: [],
    };
    expect(
      decideCharterOperation(
        statutory,
        request({
          actorId: 'r-guardian',
          roleId: 'guardian',
          operationId: 'manage-ward-property',
        }),
      ).allowed,
    ).toBe(true);
  });

  test('refuses a grant recorded under a later charter revision', () => {
    const ahead: CharterKernel = {
      ...kernel(),
      grants: [{ ...kernel().grants[0]!, revision: 9 }],
    };
    expect(decideCharterOperation(ahead, request())).toEqual({
      allowed: false,
      reason: 'charter-grant-revision-ahead',
    });
  });
});

describe('charter mutations', () => {
  test('issues a grant only for operations the role bundles and never an adjudicated source', () => {
    const issued = issueCharterGrant(kernel(), {
      grantId: 'g-worker',
      roleId: 'worker',
      actorId: 'r-worker',
      operationIds: ['work-shift'],
      source: 'charter-grant',
      grantedAt: 2,
    });
    expect(issued.accepted).toBe(true);
    if (!issued.accepted) return;
    expect(issued.grant?.revision).toBe(1);
    expect(
      issueCharterGrant(kernel(), {
        grantId: 'g-x',
        roleId: 'worker',
        actorId: 'r-worker',
        operationIds: ['schedule'],
        source: 'charter-grant',
        grantedAt: 2,
      }),
    ).toEqual({ accepted: false, reason: 'charter-operation-subset-required' });
    expect(
      issueCharterGrant(kernel(), {
        grantId: 'g-y',
        roleId: 'worker',
        actorId: 'r-worker',
        operationIds: ['work-shift'],
        source: 'adjudicated',
        grantedAt: 2,
      }),
    ).toEqual({ accepted: false, reason: 'charter-adjudicated-source-reserved' });
  });

  test('appoints a holder under the acting role and records it', () => {
    const appointed = appointCharterRole(kernel(), 'r-manager', {
      appointmentId: 'a-worker',
      roleId: 'worker',
      requesterRoleId: 'manager',
      operationId: 'appoint-role',
      holderId: 'r-worker',
      from: 3,
      at: 3,
    });
    expect(appointed.accepted).toBe(true);
    if (!appointed.accepted) return;
    expect(rolesHeldBy(appointed.kernel, 'r-worker', 4).map((role) => role.roleId)).toEqual([
      'worker',
    ]);
    expect(
      appointCharterRole(kernel(), 'r-stranger', {
        appointmentId: 'a-x',
        roleId: 'worker',
        requesterRoleId: 'manager',
        operationId: 'appoint-role',
        holderId: 'r-worker',
        from: 3,
        at: 3,
      }),
    ).toEqual({ accepted: false, reason: 'charter-grant-missing' });
  });

  test('amends a private charter by consent and refuses a public one until W3', () => {
    const proposal = {
      proposalId: 'p-1',
      subjectKind: 'private' as const,
      revision: 1,
      proposerActorId: 'r-manager',
      consentActorIds: ['r-manager', 'r-worker'],
      memberActorIds: ['r-manager', 'r-worker'],
      at: 4,
    };
    const amended = amendCharter(kernel(), proposal);
    expect(amended.accepted).toBe(true);
    if (!amended.accepted) return;
    expect(amended.kernel.revision).toBe(2);
    expect(amendCharter(kernel(), { ...proposal, subjectKind: 'public' })).toEqual({
      accepted: false,
      reason: 'charter-amendment-public-w3',
    });
    expect(amendCharter(kernel(), { ...proposal, revision: 0 })).toEqual({
      accepted: false,
      reason: 'charter-amendment-revision-stale',
    });
    expect(
      amendCharter(kernel(), {
        ...proposal,
        proposerActorId: 'r-worker',
        consentActorIds: [],
      }),
    ).toEqual({ accepted: false, reason: 'charter-amendment-proposer-required' });
    expect(
      amendCharter(kernel(), {
        ...proposal,
        consentActorIds: ['r-manager'],
        memberActorIds: ['r-manager', 'r-worker', 'r-third'],
      }),
    ).toEqual({ accepted: false, reason: 'charter-amendment-consent-insufficient' });
  });

  test('registers subject holdings and refuses the control cycle at registration', () => {
    const first = registerSubjectHolding(kernel(), {
      holderSubjectId: 'e-holdco',
      heldSubjectId: 'e-subject',
      shareBps: 6_000,
    });
    expect(first.accepted).toBe(true);
    if (!first.accepted) return;
    const second = registerSubjectHolding(first.kernel, {
      holderSubjectId: 'e-subject',
      heldSubjectId: 'e-holdco',
      shareBps: 1_000,
    });
    expect(second).toEqual({ accepted: false, reason: 'charter-holding-cycle' });
    expect(
      registerSubjectHolding(kernel(), {
        holderSubjectId: 'e-subject',
        heldSubjectId: 'e-subject',
      }),
    ).toEqual({ accepted: false, reason: 'charter-holding-self' });
    expect(
      registerSubjectHolding(first.kernel, {
        holderSubjectId: 'e-holdco',
        heldSubjectId: 'e-subject',
      }),
    ).toEqual({ accepted: false, reason: 'charter-holding-duplicate' });
  });
});
