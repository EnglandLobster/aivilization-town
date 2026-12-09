/**
 * Track G end-to-end script on the 24-person golden town v2 (RFC §7 W2a Track G, §10).
 *
 * It turns the two features on over the committed fixture and runs one real chain through the
 * world handlers, the pure kernel, the employment contract, the directive inertia compiler and the
 * registered applier:
 *
 * - a within-scope schedule compiles into inertia and adds no wake;
 * - an out-of-scope shift returns to the employee as an ordinary request;
 * - a suspended grant is refused, and the same manager cannot act through it;
 * - a subject-holding control loop is refused at registration.
 *
 * The committed events are then replayed from genesis and compared byte for byte. This is script
 * evidence: it starts no model and says nothing about a mature run.
 */
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { asAgentId, asLocationId, replayEvents } from '@aivilization/sim-core';
import type { CharterKernel } from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import { collectiveCharterKernel, type CollectiveCharter } from '@aivilization/collaboration';
import { EMPLOYMENT_DIRECTIVE_OPERATION, type EmploymentAgreement } from '@aivilization/enterprise';
import {
  applyWorldEvent,
  charterProjectionOf,
  charterKernelWithCommitted,
  createWorldProjection,
  directiveProjectionOf,
  handleCharterAmendCommand,
  handleCharterIssueGrantCommand,
  handleCharterRegisterHoldingCommand,
  handleCharterSuspendGrantCommand,
  handleIssueDirectiveCommand,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { w2aCountyFixture } from '../goldenTown/w2aCountyFixture';
import { submitBodyIntent } from '../body/bodyContract';
import type { OpenSocietyState } from '../types';
import {
  directiveBodyIntentInput,
  directiveOccurrenceFor,
  directiveWakeElasticity,
  type DirectiveInertia,
} from '../routines/directiveInertia';

const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');

const scope = (): DirectiveScope => ({
  version: 'directive-scope-v1',
  occupations: ['chef', 'apprentice'],
  shifts: [
    {
      weekdays: [1, 2, 3, 4, 5],
      startMinute: 540,
      endMinute: 840,
      locationIds: ['noodle-shop'],
    },
  ],
  maxOvertimeMs: 3_600_000,
  industryTags: ['food'],
});

const agreement = (
  workerId: string,
  occupation: string,
  overrides: Partial<EmploymentAgreement> = {},
): EmploymentAgreement => ({
  agreementId: `agreement-${workerId}`,
  enterpriseId: 'e-noodle',
  workerId,
  occupation,
  wageOffer: 100,
  revision: 1,
  status: 'active',
  directiveScope: scope(),
  ...overrides,
});

const definitionKernel = (): CharterKernel => ({
  version: 'charter-kernel-v1',
  subjectId: 'e-noodle',
  revision: 1,
  roles: [
    {
      roleId: 'manager',
      subjectId: 'e-noodle',
      operationIds: [
        'issue-grant',
        'suspend-grant',
        'register-holding',
        'amend-charter',
        'appoint-role',
        EMPLOYMENT_DIRECTIVE_OPERATION,
      ],
      delegable: false,
    },
    {
      roleId: 'shift-lead',
      subjectId: 'e-noodle',
      operationIds: [EMPLOYMENT_DIRECTIVE_OPERATION],
      delegable: false,
    },
  ],
  grants: [
    {
      grantId: 'g-manager',
      roleId: 'manager',
      actorId: 'r-zhou-mianxiang',
      subjectId: 'e-noodle',
      operationIds: [
        'issue-grant',
        'suspend-grant',
        'register-holding',
        'amend-charter',
        'appoint-role',
        EMPLOYMENT_DIRECTIVE_OPERATION,
      ],
      source: 'charter-grant',
      status: 'active',
      grantedAt: 0,
      revision: 1,
    },
  ],
  appointments: [
    { appointmentId: 'a-manager', roleId: 'manager', holderId: 'r-zhou-mianxiang', from: 0 },
    { appointmentId: 'a-lead', roleId: 'shift-lead', holderId: 'r-wu-tang', from: 0 },
  ],
  holdings: [],
  amendment: {
    revision: 1,
    proposerRoles: ['manager'],
    consentBps: 5_000,
    maxDelegationDepth: 0,
  },
});

function genesis(): WorldProjection {
  const fixture = w2aCountyFixture();
  return createWorldProjection({
    agents: fixture.people.map((person) => ({
      agentId: asAgentId(person.id),
      locationId: asLocationId('home'),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 100,
      residentialTier: 1,
      job: null,
      inventory: {},
    })),
    locations: [
      {
        locationId: asLocationId('home'),
        name: 'home',
        kind: 'residence',
        activityAffinities: [],
        capacity: null,
        connections: [{ targetLocationId: asLocationId('noodle-shop'), travelDurationSeconds: 60 }],
      },
      {
        locationId: asLocationId('noodle-shop'),
        name: 'shop',
        kind: 'production',
        activityAffinities: [],
        capacity: null,
        connections: [{ targetLocationId: asLocationId('home'), travelDurationSeconds: 60 }],
      },
    ],
    moneySupply: fixture.people.length * 100,
    clock: { now: 0, tickDurationMs: 1_000 },
  });
}

function command<TPayload>(id: string, actorId: string, at: number, payload: TPayload) {
  return { id, simulationId: 'county-town-2024-v2', actorId, issuedAt: at, payload };
}

type Step = {
  readonly name: string;
  readonly events: readonly WorldEvent[];
  readonly rejected?: string;
  readonly inertia?: DirectiveInertia;
};

describe('golden town v2: charter kernel and employment directive', () => {
  test('the fixture really is the 24-person golden town', () => {
    expect(w2aCountyFixture().people).toHaveLength(24);
    expect(Object.keys(genesis().agents)).toHaveLength(24);
  });

  test('in-scope inertia, out-of-scope hand-back, suspended refusal, control-loop refusal, exact replay', () => {
    let projection = genesis();
    const steps: Step[] = [];
    let sequence = 1;
    const apply = (events: readonly WorldEvent[]) => {
      projection = events.reduce(applyWorldEvent, projection);
    };

    // 1. The manager issues a shift-lead grant to the chef.
    const issued = handleCharterIssueGrantCommand({
      command: command('grant-lead', 'r-zhou-mianxiang', 9, {
        requesterRoleId: 'manager',
        grantId: 'g-shift-lead',
        roleId: 'shift-lead',
        actorId: 'r-wu-tang',
        operationIds: [EMPLOYMENT_DIRECTIVE_OPERATION],
        source: 'charter-grant',
        grantedAt: 0,
      }),
      kernel: definitionKernel(),
      projection,
      nextSequence: sequence,
    });
    expect(issued.status).toBe('accepted');
    if (issued.status !== 'accepted') return;
    steps.push({ name: 'grant', events: issued.events });
    apply(issued.events);
    sequence += issued.events.length;

    // 2. The same grant is suspended (W3's automatic-suspension seat, exercised by hand).
    const suspended = handleCharterSuspendGrantCommand({
      command: command('suspend-lead', 'r-zhou-mianxiang', 9, {
        requesterRoleId: 'manager',
        grantId: 'g-shift-lead',
        reason: 'safety-review',
      }),
      kernel: definitionKernel(),
      projection,
      nextSequence: sequence,
    });
    expect(suspended.status).toBe('accepted');
    if (suspended.status !== 'accepted') return;
    steps.push({ name: 'suspend', events: suspended.events });
    apply(suspended.events);
    sequence += suspended.events.length;

    const folded = charterKernelWithCommitted(definitionKernel(), projection);

    // 3. The manager schedules the chef inside the written scope: one inertia, zero wakes.
    const within = handleIssueDirectiveCommand({
      command: command('directive-within', 'r-zhou-mianxiang', 9 * 3_600_000, {
        managerRoleId: 'manager',
        enterpriseId: 'e-noodle',
        directiveId: 'd-within',
        workerId: 'r-wu-tang',
        agreementId: 'agreement-r-wu-tang',
        occupation: 'chef',
        industryTag: 'food',
        weekday: 1,
        startMinute: 600,
        endMinute: 780,
        locationId: 'noodle-shop',
        overtimeMs: 0,
        from: 9 * 3_600_000,
        until: 13 * 3_600_000,
      }),
      kernel: folded,
      agreement: agreement('r-wu-tang', 'chef'),
      scope: scope(),
      nextSequence: sequence,
    });
    expect(within.status).toBe('accepted');
    if (within.status !== 'accepted' || within.inertia === undefined) return;
    steps.push({ name: 'within', events: within.events, inertia: within.inertia });
    apply(within.events);
    sequence += within.events.length;

    expect(within.inertia).toMatchObject({
      workerId: 'r-wu-tang',
      managerId: 'r-zhou-mianxiang',
      occupation: 'chef',
      placeId: 'noodle-shop',
    });
    const bodyIntent = directiveBodyIntentInput(within.inertia);
    expect(bodyIntent.origin).toEqual({
      kind: 'directive',
      directiveId: 'd-within',
      managerId: 'r-zhou-mianxiang',
    });
    expect(directiveOccurrenceFor(within.inertia, 10 * 3_600_000)?.status).toBe('due');
    // The compiled inertia passes the same body contract as a self-written routine. Submitting it
    // records the employee's intent; it does not move the employee's wake time or start a turn.
    const workerSchedule = { actorId: 'r-wu-tang', nextWakeAt: 50_000 };
    const bodyState = {
      world: projection,
      residents: {
        'r-wu-tang': {
          actorId: 'r-wu-tang',
          lastTurnOrdinal: 0,
          nextWakeAt: workerSchedule.nextWakeAt,
          wakeReason: 'routine',
          unreadMessageIds: [],
        },
      },
      body: {
        version: 'resident-body-v1',
        maxLegs: 4,
        maxIntentLifetimeMs: 7 * 24 * 3_600_000,
        maxWalkLegMs: 3_600_000,
      },
    } as unknown as OpenSocietyState;
    const submitted = submitBodyIntent(
      bodyState,
      'r-wu-tang',
      bodyIntent,
      { body: bodyState.body! },
      'directive-inertia-submission',
    );
    expect(submitted.ok, JSON.stringify(submitted)).toBe(true);
    expect(bodyState.residents['r-wu-tang']?.nextWakeAt).toBe(workerSchedule.nextWakeAt);
    expect(workerSchedule.nextWakeAt).toBe(50_000);
    expect(directiveWakeElasticity({ employees: 2, directives: 1 })).toMatchObject({
      directiveWakes: 0,
      managerPerEmployeeBaselineWakes: 2,
    });

    // 4. The manager tries to exceed the written overtime ceiling: the shift returns to the person.
    const outside = handleIssueDirectiveCommand({
      command: command('directive-outside', 'r-zhou-mianxiang', 10 * 3_600_000, {
        managerRoleId: 'manager',
        enterpriseId: 'e-noodle',
        directiveId: 'd-outside',
        workerId: 'r-zhou-xiaoman',
        agreementId: 'agreement-r-zhou-xiaoman',
        occupation: 'apprentice',
        industryTag: 'food',
        weekday: 1,
        startMinute: 600,
        endMinute: 960,
        locationId: 'noodle-shop',
        overtimeMs: 7_200_000,
        from: 10 * 3_600_000,
        until: 16 * 3_600_000,
      }),
      kernel: folded,
      agreement: agreement('r-zhou-xiaoman', 'apprentice'),
      scope: scope(),
      nextSequence: sequence,
    });
    expect(outside.status).toBe('accepted');
    if (outside.status !== 'accepted') return;
    expect(outside.inertia).toBeUndefined();
    expect(outside.events[0]?.type).toBe('DirectiveReturned');
    expect(outside.events[0]?.payload).toMatchObject({
      workerId: 'r-zhou-xiaoman',
      withinScope: false,
      reason: 'overtime-above-scope',
    });
    steps.push({ name: 'outside', events: outside.events });
    apply(outside.events);
    sequence += outside.events.length;

    // 5. The suspended shift lead may not direct: refused, not handed back as a request.
    const suspendedAttempt = handleIssueDirectiveCommand({
      command: command('directive-suspended', 'r-wu-tang', 11 * 3_600_000, {
        managerRoleId: 'shift-lead',
        enterpriseId: 'e-noodle',
        directiveId: 'd-suspended',
        workerId: 'r-zhou-xiaoman',
        agreementId: 'agreement-r-zhou-xiaoman',
        occupation: 'apprentice',
        industryTag: 'food',
        weekday: 1,
        startMinute: 600,
        endMinute: 700,
        locationId: 'noodle-shop',
        overtimeMs: 0,
        from: 11 * 3_600_000,
        until: 12 * 3_600_000,
      }),
      kernel: folded,
      agreement: agreement('r-zhou-xiaoman', 'apprentice'),
      scope: scope(),
      nextSequence: sequence,
    });
    expect(suspendedAttempt).toEqual({
      status: 'rejected',
      reason: 'charter-grant-suspended',
    });

    // 6. Subject-holding control loop: the second edge is refused at registration.
    const firstHolding = handleCharterRegisterHoldingCommand({
      command: command('holding-1', 'r-zhou-mianxiang', 12 * 3_600_000, {
        requesterRoleId: 'manager',
        amendmentId: 'amend-1',
        holding: { holderSubjectId: 'e-holdco', heldSubjectId: 'e-noodle', shareBps: 6_000 },
      }),
      kernel: definitionKernel(),
      projection,
      nextSequence: sequence,
    });
    expect(firstHolding.status).toBe('accepted');
    if (firstHolding.status !== 'accepted') return;
    steps.push({ name: 'holding', events: firstHolding.events });
    apply(firstHolding.events);
    sequence += firstHolding.events.length;
    const loop = handleCharterRegisterHoldingCommand({
      command: command('holding-2', 'r-zhou-mianxiang', 12 * 3_600_000, {
        requesterRoleId: 'manager',
        amendmentId: 'amend-2',
        holding: { holderSubjectId: 'e-noodle', heldSubjectId: 'e-holdco', shareBps: 1_000 },
      }),
      kernel: definitionKernel(),
      projection,
      nextSequence: sequence,
    });
    expect(loop).toEqual({ status: 'rejected', reason: 'charter-holding-cycle' });

    // 7. A public body's charter is not amended in W2a.
    const publicAmendment = handleCharterAmendCommand({
      command: command('amend-public', 'r-zhou-mianxiang', 13 * 3_600_000, {
        proposalId: 'p-public',
        subjectKind: 'public',
        revision: 1,
        consentActorIds: ['r-zhou-mianxiang'],
        memberActorIds: ['r-zhou-mianxiang'],
      }),
      kernel: definitionKernel(),
      projection,
      nextSequence: sequence,
    });
    expect(publicAmendment).toEqual({
      status: 'rejected',
      reason: 'charter-amendment-public-w3',
    });

    // The committed slice answers the frozen questions.
    expect(charterProjectionOf(projection)?.grants['g-shift-lead']?.status).toBe('suspended');
    expect(charterProjectionOf(projection)?.holdings).toEqual([
      { holderSubjectId: 'e-holdco', heldSubjectId: 'e-noodle', shareBps: 6_000 },
    ]);
    expect(directiveProjectionOf(projection)?.directives['d-within']?.withinScope).toBe(true);
    expect(directiveProjectionOf(projection)?.directives['d-outside']).toMatchObject({
      withinScope: false,
      reason: 'overtime-above-scope',
    });

    // Genesis replay is byte-identical to the live state.
    const events = steps.flatMap((step) => step.events);
    expect(events).toHaveLength(5);
    const replayed = replayEvents(genesis(), events, applyWorldEvent);
    expect(digest(replayed)).toBe(digest(projection));
  });

  test('organizations map to the same kernel and features off leave no slice behind', () => {
    const collective: CollectiveCharter = {
      id: 'col-guild',
      founderId: 'r-zhou-mianxiang',
      title: 'Guild',
      terms: 'terms',
      members: ['r-zhou-mianxiang', 'r-wu-tang'],
      voters: ['r-zhou-mianxiang', 'r-wu-tang'],
      threshold: 1,
      quorum: 1,
      timing: 'deadline',
      revote: false,
      revision: 1,
      version: 3,
      consents: {},
      status: 'active',
      at: 0,
      expiresAt: 1_000,
    };
    expect(collectiveCharterKernel(collective).revision).toBe(3);
    const off = genesis();
    expect(Object.hasOwn(off, 'w2aCharter')).toBe(false);
    expect(Object.hasOwn(off, 'w2aDirectives')).toBe(false);
  });
});
