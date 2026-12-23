/**
 * `charter-kernel-v1` world command handlers (W2a Track G).
 *
 * A handler validates the command against the committed charter, calls the pure kernel, and emits
 * the frozen W2a event. It owns no rule of its own: granting, suspending, appointing, amending and
 * subject holdings are the kernel's decisions (AGENTS.md §2).
 *
 * The kernel passed in is the definition's charter with the committed slice folded on top; the
 * helpers below do that fold, so a command after a reopen sees exactly what replay sees.
 */
import {
  decideCharterOperation,
  issueCharterGrant,
  type CharterKernel,
  type CharterOperationId,
} from '@aivilization/authority';
import type { CharterGrant, SubjectHolding } from '@aivilization/authority';
import { createEventEnvelope } from '@aivilization/sim-core';
import type { WorldEvent } from '../events';
import type { WorldProjection } from '../projection';
import { charterProjectionOf } from '../gApplier';
import type { W2AEventPayloadByType, W2aEventType } from '../w2aEvents';

/** The charter context's own operation ids (opaque to the kernel). */
export const CHARTER_OPERATIONS = {
  issueGrant: 'issue-grant',
  suspendGrant: 'suspend-grant',
  amend: 'amend-charter',
  appoint: 'appoint-role',
  registerHolding: 'register-holding',
} as const;

export type GCommand<TPayload> = {
  readonly id: string;
  readonly simulationId: string;
  readonly actorId?: string;
  readonly issuedAt: number;
  readonly payload: TPayload;
};

export type GHandlerResult =
  | { readonly status: 'accepted'; readonly events: readonly WorldEvent[] }
  | { readonly status: 'rejected'; readonly reason: string };

const rejected = (reason: string): GHandlerResult => ({ status: 'rejected', reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function gEvent<T extends W2aEventType>(
  command: GCommand<unknown>,
  offset: number,
  type: T,
  payload: W2AEventPayloadByType[T],
): Extract<WorldEvent, { readonly type: T }> {
  // The event type and payload are tied by this generic; the envelope keeps them together.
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

/** Fold the committed charter slice onto a definition kernel (definition data + committed facts). */
export function charterKernelWithCommitted(
  kernel: CharterKernel,
  projection: WorldProjection,
): CharterKernel {
  const committed = charterProjectionOf(projection);
  if (committed === undefined) return kernel;
  return {
    ...kernel,
    revision: Math.max(kernel.revision, committed.revision),
    grants: [
      ...kernel.grants.filter((grant) => committed.grants[grant.grantId] === undefined),
      ...Object.values(committed.grants),
    ],
    holdings: committed.holdings.length === 0 ? kernel.holdings : committed.holdings,
  };
}

function requireActor(command: GCommand<unknown>): string {
  if (!isName(command.actorId)) throw new Error('charter-command-actor-required');
  return command.actorId;
}

/** Authorize the acting holder; returns the kernel decision or a rejection result. */
function requireCharterAuthority(
  kernel: CharterKernel,
  command: GCommand<unknown>,
  requesterRoleId: string,
  operationId: CharterOperationId,
): GHandlerResult | undefined {
  const decision = decideCharterOperation(kernel, {
    subjectId: kernel.subjectId,
    actorId: requireActor(command),
    roleId: requesterRoleId,
    operationId,
    at: command.issuedAt,
  });
  return decision.allowed ? undefined : rejected(decision.reason);
}

export type CharterIssueGrantPayload = {
  readonly requesterRoleId: string;
  readonly grantId: string;
  readonly roleId: string;
  readonly actorId: string;
  readonly operationIds: readonly string[];
  readonly source: CharterGrant['source'];
  readonly grantedAt: number;
};

export function handleCharterIssueGrantCommand(input: {
  readonly command: GCommand<CharterIssueGrantPayload>;
  readonly kernel: CharterKernel;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): GHandlerResult {
  const kernel = charterKernelWithCommitted(input.kernel, input.projection);
  const denied = requireCharterAuthority(
    kernel,
    input.command,
    input.command.payload.requesterRoleId,
    CHARTER_OPERATIONS.issueGrant,
  );
  if (denied !== undefined) return denied;
  if (
    !isName(input.command.payload.grantId) ||
    !isName(input.command.payload.roleId) ||
    !isName(input.command.payload.actorId) ||
    !Array.isArray(input.command.payload.operationIds) ||
    !input.command.payload.operationIds.every(isName) ||
    !isTime(input.command.payload.grantedAt)
  )
    return rejected('invalid-charter-grant-command');
  const result = issueCharterGrant(kernel, {
    grantId: input.command.payload.grantId,
    roleId: input.command.payload.roleId,
    actorId: input.command.payload.actorId,
    operationIds: input.command.payload.operationIds,
    source: input.command.payload.source,
    grantedAt: input.command.payload.grantedAt,
    revision: kernel.revision,
  });
  if (!result.accepted) return rejected(result.reason);
  const grant = result.grant!;
  return {
    status: 'accepted',
    events: [
      gEvent(input.command, input.nextSequence, 'CharterGrantIssued', {
        grantId: grant.grantId,
        revision: grant.revision,
        at: input.command.issuedAt,
        grant,
      }),
    ],
  };
}
