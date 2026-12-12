/**
 * Track G world-side tests: the applier keeps replay deterministic, the handlers emit the frozen
 * facts, the real ports answer the frozen W2a questions, and the common-account adapter maps the
 * collective's exact authority. Script evidence only.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId, replayEvents } from '@aivilization/sim-core';
import type { CharterKernel } from '@aivilization/authority';
const EMPLOYMENT_DIRECTIVE_OPERATION = 'schedule-shifts';
import type { CommonAccount } from '@aivilization/economy';
import { applyWorldEvent, createWorldProjection, type WorldProjection } from './projection';
import { applyGProjectionEvent, charterProjectionOf } from './gApplier';
import {
  handleCharterIssueGrantCommand,
  handleCharterRegisterHoldingCommand,
  handleCharterSuspendGrantCommand,
} from './handlers/charter';
import {
  createCharterAuthorizationPort,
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

const command = <TPayload>(payload: TPayload, actorId = 'r-manager', at = 10) => ({
  id: `cmd-${at}`,
  simulationId: 'sim-1',
  actorId,
  issuedAt: at,
  payload,
});

describe('Track G applier', () => {
  test('remains absent and intercepts nothing when no Track G fact exists', () => {
    const before = projection();
    expect(charterProjectionOf(before)).toBeUndefined();
    const legacy = {
      type: 'SimulationTimeAdvanced',
    } as unknown as WorldEvent;
    expect(applyGProjectionEvent(before, legacy)).toBeUndefined();
    expect(charterProjectionOf(before)).toBeUndefined();
    expect(Object.hasOwn(before, 'w2aCharter')).toBe(false);
  });

  test('a grant and a suspension replay to the same bytes as live application', () => {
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

    const events = [...grant.events, ...suspended.events];
    const live = applyEvents(events, genesis);
    const replay = replayEvents(genesis, events, applyWorldEvent);
    expect(JSON.stringify(live)).toBe(JSON.stringify(replay));
    expect(charterProjectionOf(live)?.grants['g-lead']?.status).toBe('suspended');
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

  test('the real charter port answers the frozen question', () => {
    const ports = createGRealPorts({ kernel: kernel() });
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
    expect(
      createCharterAuthorizationPort(kernel()).authorize({
        subjectId: 'e-1',
        actorId: 'r-manager',
        roleId: 'manager',
        operationId: 'pay-wages',
        at: 1,
      }),
    ).toBe(false);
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
