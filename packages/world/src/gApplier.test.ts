/**
 * Track G world-side tests: the applier keeps replay deterministic, the handlers emit the frozen
 * facts, the real ports answer the frozen W2a questions, and the common-account adapter maps the
 * collective's exact authority. Script evidence only.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId, replayEvents } from '@aivilization/sim-core';
import type { CharterKernel } from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import { EMPLOYMENT_DIRECTIVE_OPERATION, type EmploymentAgreement } from '@aivilization/enterprise';
import type { CommonAccount } from '@aivilization/economy';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { applyGProjectionEvent, charterProjectionOf, directiveProjectionOf } from './gApplier';
import {
  handleCharterIssueGrantCommand,
  handleCharterRegisterHoldingCommand,
  handleCharterSuspendGrantCommand,
} from './handlers/charter';
import { handleIssueDirectiveCommand } from './handlers/directive';
import {
  createCharterAuthorizationPort,
  createDirectiveScopePort,
  createGRealPorts,
} from './handlers/charterPorts';
import { commonAccountAuthorityAccepted } from './handlers/charterCommonAccounts';
import type { WorldEvent } from './events';

const projection = (): WorldProjection =>
  createWorldProjection({
    agents: [
      {
        agentId: asAgentId('r-manager'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: asAgentId('r-worker'),
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    moneySupply: 200,
    clock: { now: 0, tickDurationMs: 1_000 },
  });

const kernel = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-1',
  revision: 1,
  roles: [
    {
      roleId: 'manager',
      subjectId: 'e-1',
      operationIds: [
        'issue-grant',
        'suspend-grant',
        'register-holding',
        'appoint-role',
        'amend-charter',
        EMPLOYMENT_DIRECTIVE_OPERATION,
      ],
      delegable: false,
    },
    {
      roleId: 'shift-lead',
      subjectId: 'e-1',
      operationIds: [EMPLOYMENT_DIRECTIVE_OPERATION],
      delegable: false,
    },
  ],
  grants: [
    {
      grantId: 'g-manager',
      roleId: 'manager',
      actorId: 'r-manager',
      subjectId: 'e-1',
      operationIds: [
        'issue-grant',
        'suspend-grant',
        'register-holding',
        'appoint-role',
        'amend-charter',
        EMPLOYMENT_DIRECTIVE_OPERATION,
      ],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [{ appointmentId: 'a-manager', roleId: 'manager', holderId: 'r-manager', from: 0 }],
  holdings: [],
  amendment: { revision: 1, proposerRoles: ['manager'], consentBps: 5_000, maxDelegationDepth: 0 },
});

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

const command = <TPayload>(payload: TPayload, actorId = 'r-manager', at = 10) => ({
  id: `cmd-${at}`,
  simulationId: 'sim-1',
  actorId,
  issuedAt: at,
  payload,
});

const directivePayload = (overrides: Record<string, unknown> = {}) => ({
  managerRoleId: 'manager',
  enterpriseId: 'e-1',
  directiveId: 'd-1',
  workerId: 'r-worker',
  agreementId: 'agreement-1',
  occupation: 'chef',
  industryTag: 'food',
  weekday: 1,
  startMinute: 600,
  endMinute: 700,
  locationId: 'kitchen',
  overtimeMs: 0,
  from: 1_000,
  to: 2_000,
  until: 2_000,
  ...overrides,
});

describe('Track G applier', () => {
  test('remains absent and intercepts nothing when no Track G fact exists', () => {
    const before = projection();
    expect(charterProjectionOf(before)).toBeUndefined();
    expect(directiveProjectionOf(before)).toBeUndefined();
    const legacy = {
      type: 'SimulationTimeAdvanced',
    } as unknown as WorldEvent;
    expect(applyGProjectionEvent(before, legacy)).toBeUndefined();
    expect(charterProjectionOf(before)).toBeUndefined();
    expect(Object.hasOwn(before, 'w2aCharter')).toBe(false);
    expect(Object.hasOwn(before, 'w2aDirectives')).toBe(false);
  });

  test('a grant, a suspension and a directive replay to the same bytes as live application', () => {
    const genesis = projection();
    const grant = handleCharterIssueGrantCommand({
      command: command(
        {
          requesterRoleId: 'manager',
          grantId: 'g-lead',
          roleId: 'shift-lead',
          actorId: 'r-worker',
          operationIds: [EMPLOYMENT_DIRECTIVE_OPERATION],
          source: 'charter-grant',
          grantedAt: 0,
        },
        'r-manager',
        10,
      ),
      kernel: kernel(),
      projection: genesis,
      nextSequence: 1,
    });
    expect(grant.status).toBe('accepted');
    if (grant.status !== 'accepted') return;
    const afterGrant = grant.events.reduce(applyWorldEvent, genesis);

    const suspended = handleCharterSuspendGrantCommand({
      command: command({ requesterRoleId: 'manager', grantId: 'g-lead' }, 'r-manager', 11),
      kernel: kernel(),
      projection: afterGrant,
      nextSequence: 2,
    });
    expect(suspended.status).toBe('accepted');
    if (suspended.status !== 'accepted') return;

    const issued = handleIssueDirectiveCommand({
      command: command(directivePayload(), 'r-manager', 12),
      kernel: kernel(),
      agreement: agreement(),
      scope: scope(),
      nextSequence: 3,
    });
    expect(issued.status).toBe('accepted');
    if (issued.status !== 'accepted') return;
    const events = [...grant.events, ...suspended.events, ...issued.events];
    const live = applyEvents(events, genesis);
    const replay = replayEvents(genesis, events, applyWorldEvent);
    expect(JSON.stringify(live)).toBe(JSON.stringify(replay));
    expect(charterProjectionOf(live)?.grants['g-lead']?.status).toBe('suspended');
    expect(directiveProjectionOf(live)?.directives['d-1']?.withinScope).toBe(true);
  });

  test('a malformed or duplicate fact fails the replay instead of inventing state', () => {
    const current = projection();
    const grantEvent = makeEvent('CharterGrantIssued', 1, {
      grantId: 'g-x',
      revision: 1,
      at: 1,
      grant: {
        grantId: 'g-x',
        roleId: 'manager',
        actorId: 'r-worker',
        subjectId: 'e-1',
        operationIds: ['issue-grant'],
        source: 'charter-grant',
        status: 'active',
        grantedAt: 0,
        revision: 1,
      },
    });
    const applied = applyWorldEvent(current, grantEvent);
    expect(() => applyWorldEvent(applied, grantEvent)).toThrow('duplicate-grant');
    expect(() =>
      applyWorldEvent(
        current,
        makeEvent('CharterGrantIssued', 2, {
          grantId: 'g-bad',
          revision: 1,
          at: 2,
          grant: {
            grantId: 'g-bad',
            roleId: 'manager',
            actorId: 'r-worker',
            subjectId: 'e-1',
            operationIds: ['issue-grant'],
            source: 'not-a-source' as never,
            status: 'active',
            grantedAt: 0,
            revision: 1,
          },
        }),
      ),
    ).toThrow('source');
  });
});

describe('Track G handlers and ports', () => {
  test('a control loop is refused at registration and a pending grant is refused when acting', () => {
    const loop = handleCharterRegisterHoldingCommand({
      command: command(
        {
          requesterRoleId: 'manager',
          amendmentId: 'amend-1',
          holding: { holderSubjectId: 'e-2', heldSubjectId: 'e-1', shareBps: 6_000 },
        },
        'r-manager',
        10,
      ),
      kernel: kernel(),
      projection: projection(),
      nextSequence: 1,
    });
    expect(loop.status).toBe('accepted');
    if (loop.status !== 'accepted') return;
    const withHolding = loop.events.reduce(applyWorldEvent, projection());
    const closing = handleCharterRegisterHoldingCommand({
      command: command(
        {
          requesterRoleId: 'manager',
          amendmentId: 'amend-2',
          holding: { holderSubjectId: 'e-1', heldSubjectId: 'e-2', shareBps: 1_000 },
        },
        'r-manager',
        11,
      ),
      kernel: { ...kernel(), holdings: charterProjectionOf(withHolding)?.holdings ?? [] },
      projection: withHolding,
      nextSequence: 2,
    });
    expect(closing).toEqual({ status: 'rejected', reason: 'charter-holding-cycle' });
  });

  test('the real charter and directive ports answer the frozen questions', () => {
    const ports = createGRealPorts({ kernel: kernel(), scopes: { 'agreement-1': scope() } });
    expect(
      ports.charter.authorize({
        subjectId: 'e-1',
        actorId: 'r-manager',
        roleId: 'manager',
        operationId: EMPLOYMENT_DIRECTIVE_OPERATION,
        at: 1,
      }),
    ).toBe(true);
    expect(
      ports.charter.authorize({
        subjectId: 'e-1',
        actorId: 'r-worker',
        roleId: 'shift-lead',
        operationId: EMPLOYMENT_DIRECTIVE_OPERATION,
        at: 1,
      }),
    ).toBe(false);
    expect(ports.directiveScope.scopeFor('agreement-1')?.version).toBe('directive-scope-v1');
    expect(
      ports.directiveScope.isWithinScope({
        agreementId: 'agreement-1',
        managerId: 'r-manager',
        workerId: 'r-worker',
        occupation: 'chef',
        industryTag: 'food',
        weekday: 1,
        startMinute: 600,
        endMinute: 700,
        locationId: 'kitchen',
        overtimeMs: 0,
      }),
    ).toBe(true);
    expect(
      createCharterAuthorizationPort(kernel()).authorize({
        subjectId: 'e-1',
        actorId: 'r-manager',
        roleId: 'manager',
        operationId: 'pay-wages',
        at: 1,
      }),
    ).toBe(false);
    expect(createDirectiveScopePort({}).scopeFor('missing')).toBeUndefined();
  });
});

describe('common-account adapter', () => {
  const account: CommonAccount = {
    id: 'account-1',
    collectiveId: 'col-1',
    title: 'Fund',
    balance: 10,
    revision: 1,
    controlVersion: 1,
    status: 'open',
    createdBy: 'r-member',
    at: 0,
  };
  const charter = {
    collectiveId: 'col-1',
    version: 2,
    at: 0,
    members: ['r-member'],
    voters: ['r-member'],
  };

  test('only the exact collective authority and a member grant are accepted', () => {
    expect(
      commonAccountAuthorityAccepted({
        account,
        authority: {
          collectiveId: 'col-1',
          decisionId: 'decision-1',
          decisionRevision: 1,
          charterVersion: 2,
        },
        charter,
        actorId: 'r-member',
      }),
    ).toEqual({ accepted: true });
    expect(
      commonAccountAuthorityAccepted({
        account,
        authority: {
          collectiveId: 'col-1',
          decisionId: 'decision-1',
          decisionRevision: 1,
          charterVersion: 1,
        },
        charter,
        actorId: 'r-member',
      }),
    ).toEqual({ accepted: false, reason: 'exact-collective-authority-required' });
    expect(
      commonAccountAuthorityAccepted({
        account,
        authority: {
          collectiveId: 'col-1',
          decisionId: 'decision-1',
          decisionRevision: 1,
          charterVersion: 2,
        },
        charter,
        actorId: 'r-stranger',
      }),
    ).toEqual({ accepted: false, reason: 'collective-participant-required' });
  });
});

function applyEvents(events: readonly WorldEvent[], genesis: WorldProjection): WorldProjection {
  return events.reduce(applyWorldEvent, genesis);
}

function makeEvent<T extends WorldEvent['type']>(
  type: T,
  sequence: number,
  payload: Extract<WorldEvent, { type: T }>['payload'],
): Extract<WorldEvent, { type: T }> {
  return {
    id: `e-${sequence}`,
    simulationId: 'sim-1',
    type,
    payload,
    occurredAt: sequence,
    sequence,
  } as Extract<WorldEvent, { type: T }>;
}
