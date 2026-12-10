/**
 * `employment-directive-v1` world command handler (W2a Track G).
 *
 * The manager's charter decision is checked first. A manager who is not authorized (or whose grant
 * is suspended) is refused outright and wakes nobody. An authorized manager's directive is then
 * checked clause by clause against the written contract: inside the scope it becomes a
 * `DirectiveIssued` fact plus compiled inertia; outside it becomes `DirectiveReturned` — an
 * ordinary request to the person, never an executed order (RFC §4 D5).
 *
 * The command carries no wage or contract term, so no directive can change either.
 */
import { decideCharterOperation, type CharterKernel } from '@aivilization/authority';
import type { DirectiveScope } from '@aivilization/authority';
import {
  EMPLOYMENT_DIRECTIVE_OPERATION,
  compileDirectiveInertia,
  decideEmploymentDirective,
  returnedDirective,
  type DirectiveInertiaSpec,
  type EmploymentAgreement,
} from '@aivilization/enterprise';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { W2AEventPayloadByType, W2aEventType } from '../w2aEvents';
import type { GCommand } from './charter';

export type IssueDirectivePayload = {
  /** The role the manager acts in; the charter kernel decides whether it covers the operation. */
  readonly managerRoleId: string;
  readonly enterpriseId: string;
  readonly directiveId: string;
  readonly workerId: string;
  readonly agreementId: string;
  readonly occupation: string;
  readonly industryTag: string;
  readonly weekday: number;
  readonly startMinute: number;
  readonly endMinute: number;
  readonly locationId: string;
  readonly overtimeMs: number;
  /** Concrete simulation window the compiled inertia would run in. */
  readonly from: number;
  readonly until: number;
};

export type DirectiveHandlerResult =
  | {
      readonly status: 'accepted';
      readonly events: readonly WorldEvent[];
      readonly inertia?: DirectiveInertiaSpec;
    }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): DirectiveHandlerResult => ({ status: 'rejected', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function directiveEvent<T extends W2aEventType>(
  command: GCommand<unknown>,
  offset: number,
  type: T,
  payload: W2AEventPayloadByType[T],
): Extract<WorldEvent, { readonly type: T }> {
  return createEventEnvelope({
    id: `${command.id}:event:${offset}`,
    simulationId: command.simulationId,
    ...(command.actorId === undefined ? {} : { commandId: command.id }),
    type,
    payload,
    occurredAt: command.issuedAt,
    sequence: offset,
  }) as Extract<WorldEvent, { readonly type: T }>;
}

export function handleIssueDirectiveCommand(input: {
  readonly command: GCommand<IssueDirectivePayload>;
  readonly kernel: CharterKernel;
  readonly agreement: EmploymentAgreement;
  readonly scope?: DirectiveScope;
  readonly nextSequence: number;
}): DirectiveHandlerResult {
  const { command, agreement, scope } = input;
  const managerId = command.actorId;
  if (managerId === undefined || !isName(managerId))
    return rejected('charter-command-actor-required');
  const payload = command.payload;
  if (
    !isName(payload.directiveId) ||
    !isName(payload.workerId) ||
    !isName(payload.agreementId) ||
    !isName(payload.enterpriseId) ||
    !isName(payload.managerRoleId) ||
    !isName(payload.occupation) ||
    !isName(payload.industryTag) ||
    !isName(payload.locationId) ||
    !isTime(payload.from) ||
    !isTime(payload.until) ||
    payload.until <= payload.from
  )
    return rejected('invalid-directive-command');
  if (payload.agreementId !== agreement.agreementId)
    return rejected('directive-agreement-mismatch');
  if (payload.workerId !== agreement.workerId) return rejected('directive-worker-mismatch');

  const charter = decideCharterOperation(input.kernel, {
    subjectId: payload.enterpriseId,
    actorId: managerId,
    roleId: payload.managerRoleId,
    operationId: EMPLOYMENT_DIRECTIVE_OPERATION,
    at: command.issuedAt,
  });
  if (!charter.allowed) return rejected(charter.reason);

  const request = {
    directiveId: payload.directiveId,
    agreementId: payload.agreementId,
    managerId,
    occupation: payload.occupation,
    industryTag: payload.industryTag,
    weekday: payload.weekday,
    startMinute: payload.startMinute,
    endMinute: payload.endMinute,
    locationId: payload.locationId,
    overtimeMs: payload.overtimeMs,
  };
  const outcome = decideEmploymentDirective({
    agreement: { ...agreement, ...(scope === undefined ? {} : { directiveScope: scope }) },
    request,
    charter,
  });
  if (outcome.decision === 'within-scope') {
    const inertia = compileDirectiveInertia({
      agreement,
      request,
      from: payload.from,
      until: payload.until,
    });
    return {
      status: 'accepted',
      events: [
        directiveEvent(command, input.nextSequence, 'DirectiveIssued', {
          directiveId: payload.directiveId,
          managerId,
          workerId: payload.workerId,
          agreementId: payload.agreementId,
          at: command.issuedAt,
          ...(scope === undefined ? {} : { scope }),
          withinScope: true,
          inertia,
        }),
      ],
      inertia,
    };
  }
  if (
    outcome.reason === 'manager-role-not-authorized' ||
    outcome.reason === 'manager-authorization-suspended' ||
    outcome.reason === 'manager-grant-suspended'
  )
    return rejected(outcome.reason);
  const returned = returnedDirective(agreement, request, command.issuedAt, outcome.reason);
  return {
    status: 'accepted',
    events: [
      directiveEvent(command, input.nextSequence, 'DirectiveReturned', {
        directiveId: payload.directiveId,
        managerId,
        workerId: payload.workerId,
        agreementId: payload.agreementId,
        at: command.issuedAt,
        ...(scope === undefined ? {} : { scope }),
        withinScope: false,
        reason: returned.reason,
      }),
    ],
  };
}
