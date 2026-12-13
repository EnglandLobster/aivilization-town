/**
 * The real Track G port bindings (W2a.2 `w2aPorts.ts`).
 *
 * Two of the six frozen W2a questions are answered here:
 * - `charter`: may this actor act for this subject in this role under a grant (the kernel)?
 *
 * The ports are thin adapters over pure decisions. They read only the kernel and the written
 * scopes passed in; no clock, randomness or I/O. A town binds its own kernel (definition plus
 * committed grants) at its composition root.
 */
import {
  CHARTER_KERNEL_VERSION,
  decideCharterOperation,
  type CharterGrant,
  type CharterKernel,
} from '@aivilization/authority';
import type { WorldProjection } from '../projection';
import type { CharterAuthorizationPort } from '../w2aPorts';
import { charterProjectionOf } from '../gApplier';
import { charterKernelWithCommitted } from './charter';

/** A charter port over one kernel snapshot. */
export function createCharterAuthorizationPort(kernel: CharterKernel): CharterAuthorizationPort {
  return {
    authorize: (request) =>
      decideCharterOperation(kernel, {
        subjectId: request.subjectId,
        actorId: request.actorId,
        roleId: request.roleId,
        operationId: request.operationId,
        at: request.at,
      }).allowed,
  };
}

/** A charter port over a definition kernel plus the projection's committed grants. */
export function createCommittedCharterAuthorizationPort(input: {
  readonly kernel: CharterKernel;
  readonly projection: WorldProjection;
}): CharterAuthorizationPort {
  return createCharterAuthorizationPort(charterKernelWithCommitted(input.kernel, input.projection));
}

/** The Track G question in one binding, for a composition root that already has it. */
export function createGRealPorts(input: {
  readonly kernel: CharterKernel;
  readonly projection?: WorldProjection;
}): {
  readonly charter: CharterAuthorizationPort;
} {
  return {
    charter:
      input.projection === undefined
        ? createCharterAuthorizationPort(input.kernel)
        : createCommittedCharterAuthorizationPort({
            kernel: input.kernel,
            projection: input.projection,
          }),
  };
}

/**
 * `charter-kernel-v1`: whether committed charter grants suspend `actorId` on `subjectId`.
 *
 * Returns `false` when no committed charter grants exist for `(subjectId, actorId)` (legacy/v0
 * towns and firms without insolvency or charter grants keep their historical behavior). When at
 * least one grant for `(subjectId, actorId)` is `suspended` (e.g. insolvency acceptance), checks
 * the committed grants through `createCharterAuthorizationPort` / `decideCharterOperation` and
 * returns `true` unless another active grant authorizes the actor for `operationId`.
 */
export function charterSuspendsActor(input: {
  readonly projection: WorldProjection;
  readonly subjectId: string;
  readonly actorId: string;
  readonly operationId?: string;
}): boolean {
  const committed = charterProjectionOf(input.projection);
  if (committed === undefined) return false;
  const actorGrants: CharterGrant[] = Object.values(committed.grants).filter(
    (grant) => grant.subjectId === input.subjectId && grant.actorId === input.actorId,
  );
  if (!actorGrants.some((grant) => grant.status === 'suspended')) return false;
  const roleOperations = new Map<string, Set<string>>();
  for (const grant of actorGrants) {
    const ops = roleOperations.get(grant.roleId) ?? new Set<string>();
    for (const op of grant.operationIds) ops.add(op);
    roleOperations.set(grant.roleId, ops);
  }
  const revision = Math.max(committed.revision, ...actorGrants.map((grant) => grant.revision));
  const kernel: CharterKernel = {
    version: CHARTER_KERNEL_VERSION,
    subjectId: input.subjectId,
    revision,
    roles: [...roleOperations.entries()].map(([roleId, ops]) => ({
      roleId,
      subjectId: input.subjectId,
      operationIds: [...ops],
      delegable: false,
    })),
    grants: actorGrants,
    appointments: [...roleOperations.keys()].map((roleId) => ({
      appointmentId: `committed:${input.subjectId}:${roleId}:${input.actorId}`,
      roleId,
      holderId: input.actorId,
      from: 0,
    })),
    holdings: committed.holdings,
    amendment: {
      revision,
      proposerRoles: [...roleOperations.keys()],
      consentBps: 10_000,
      maxDelegationDepth: 0,
    },
  };
  const port = createCharterAuthorizationPort(kernel);
  const at = input.projection.clock.now;
  for (const grant of actorGrants) {
    if (grant.status !== 'active') continue;
    const ops = input.operationId === undefined ? grant.operationIds : [input.operationId];
    if (
      ops.some((operationId) =>
        port.authorize({
          subjectId: input.subjectId,
          actorId: input.actorId,
          roleId: grant.roleId,
          operationId,
          at,
        }),
      )
    )
      return false;
  }
  return true;
}
