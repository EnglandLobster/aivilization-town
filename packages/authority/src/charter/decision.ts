/**
 * `charter-kernel-v1` decisions (W2a Track G, RFC §4 D4).
 *
 * The kernel answers exactly one question: may this actor, in this role, under this source, act
 * for this subject with this opaque operation id? Everything else — who the parties are, what an
 * operation means, which context publishes the id — belongs to the owning aggregate.
 *
 * The decision is a pure function of the kernel and the request. It never reads a clock, draws
 * randomness or touches I/O (AGENTS.md §4). Two invariants are structural: a grant's operation
 * must be part of its role's bundle, and subject holdings may not form a cycle.
 *
 * Authorization sources close at three. `adjudicated` is reserved for W3 insolvency
 * administrators: the kernel accepts the value structurally but this W2a producer refuses to issue
 * one. A grant may be `suspended`; a suspended grant is never exercised.
 */
import {
  assertNoHoldingCycle,
  isAuthorizationSource,
  type AuthorizationSource,
  type CharterAppointment,
  type CharterGrant,
  type CharterKernel,
  type CharterOperationId,
  type CharterRole,
  type SubjectHolding,
} from '../charterKernel';

/** Every reason a decision or a kernel mutation can return. Stable and testable. */
export const CHARTER_REASONS = [
  'charter-allowed',
  'charter-subject-mismatch',
  'charter-role-unknown',
  'charter-operation-not-in-role',
  'charter-grant-missing',
  'charter-grant-suspended',
  'charter-grant-not-yet-effective',
  'charter-grant-revision-ahead',
  'charter-appointment-missing',
  'charter-appointment-not-yet-effective',
  'charter-appointment-ended',
  'charter-source-invalid',
  'charter-adjudicated-source-reserved',
  'charter-grant-duplicate',
  'charter-actor-required',
  'charter-operation-subset-required',
  'charter-appointment-duplicate',
  'charter-amendment-public-w3',
  'charter-amendment-revision-stale',
  'charter-amendment-proposer-required',
  'charter-amendment-consent-insufficient',
  'charter-holding-self',
  'charter-holding-duplicate',
  'charter-holding-cycle',
  'charter-holding-share',
] as const;
export type CharterReason = (typeof CHARTER_REASONS)[number];

export type CharterDecisionRequest = {
  readonly subjectId: string;
  readonly actorId: string;
  readonly roleId: string;
  readonly operationId: CharterOperationId;
  readonly at: number;
};

export type CharterDecision = {
  readonly allowed: boolean;
  readonly reason: CharterReason;
  readonly grantId?: string;
  readonly source?: AuthorizationSource;
};

const deny = (reason: CharterReason): CharterDecision => ({ allowed: false, reason });

const allow = (grant: CharterGrant): CharterDecision => ({
  allowed: true,
  reason: 'charter-allowed',
  grantId: grant.grantId,
  source: grant.source,
});

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The grant that would cover the request, ignoring appointment and suspension. */
export function coveringCharterGrant(
  kernel: CharterKernel,
  request: CharterDecisionRequest,
): CharterGrant | undefined {
  return kernel.grants.find(
    (grant) =>
      grant.subjectId === request.subjectId &&
      grant.actorId === request.actorId &&
      grant.roleId === request.roleId &&
      grant.operationIds.includes(request.operationId),
  );
}

/**
 * True only when an active grant covers the actor, role and operation for this subject and the
 * actor holds the role at `at`.
 *
 * An appointment is required for `charter-grant` and `adjudicated` sources. A `statutory` source
 * (guardianship, estate execution) is conferred by law itself, so the grant is the appointment.
 */
export function decideCharterOperation(
  kernel: CharterKernel,
  request: CharterDecisionRequest,
): CharterDecision {
  if (!isName(request.actorId)) return deny('charter-actor-required');
  if (kernel.subjectId !== request.subjectId) return deny('charter-subject-mismatch');
  const role = kernel.roles.find((entry) => entry.roleId === request.roleId);
  if (role === undefined) return deny('charter-role-unknown');
  if (!role.operationIds.includes(request.operationId))
    return deny('charter-operation-not-in-role');
  const grant = coveringCharterGrant(kernel, request);
  if (grant === undefined) return deny('charter-grant-missing');
  if (!isAuthorizationSource(grant.source)) return deny('charter-source-invalid');
  if (grant.status === 'suspended') return deny('charter-grant-suspended');
  if (!isTime(grant.grantedAt) || grant.grantedAt > request.at)
    return deny('charter-grant-not-yet-effective');
  if (grant.revision > kernel.revision) return deny('charter-grant-revision-ahead');
  if (grant.source !== 'statutory') {
    const appointment = kernel.appointments.find(
      (entry) => entry.roleId === request.roleId && entry.holderId === request.actorId,
    );
    if (appointment === undefined) return deny('charter-appointment-missing');
    if (appointment.from > request.at) return deny('charter-appointment-not-yet-effective');
    if (appointment.until !== undefined && request.at >= appointment.until)
      return deny('charter-appointment-ended');
  }
  return allow(grant);
}

export type CharterGrantInput = {
  readonly grantId: string;
  readonly roleId: string;
  readonly actorId: string;
  readonly operationIds: readonly CharterOperationId[];
  readonly source: AuthorizationSource;
  readonly grantedAt: number;
  /** Defaults to the kernel's current revision. */
  readonly revision?: number;
};

export type CharterMutationResult =
  | {
      readonly accepted: true;
      readonly kernel: CharterKernel;
      readonly grant?: CharterGrant;
    }
  | { readonly accepted: false; readonly reason: CharterReason };

const reject = (reason: CharterReason): CharterMutationResult => ({
  accepted: false,
  reason,
});

/**
 * Issue one grant. The new grant may only name operations its role already bundles; the kernel
 * never grows a role by issuing a grant. `adjudicated` is reserved for W3.
 */
export function issueCharterGrant(
  kernel: CharterKernel,
  input: CharterGrantInput,
): CharterMutationResult {
  if (!isName(input.actorId)) return reject('charter-actor-required');
  const role = kernel.roles.find((entry) => entry.roleId === input.roleId);
  if (role === undefined) return reject('charter-role-unknown');
  if (kernel.grants.some((grant) => grant.grantId === input.grantId))
    return reject('charter-grant-duplicate');
  if (!isAuthorizationSource(input.source)) return reject('charter-source-invalid');
  if (input.source === 'adjudicated') return reject('charter-adjudicated-source-reserved');
  if (!isTime(input.grantedAt)) return reject('charter-grant-not-yet-effective');
  if (
    input.operationIds.length === 0 ||
    new Set(input.operationIds).size !== input.operationIds.length ||
    !input.operationIds.every((operationId) => role.operationIds.includes(operationId))
  )
    return reject('charter-operation-subset-required');
  const grant: CharterGrant = {
    grantId: input.grantId,
    roleId: input.roleId,
    actorId: input.actorId,
    subjectId: kernel.subjectId,
    operationIds: [...input.operationIds],
    source: input.source,
    status: 'active',
    grantedAt: input.grantedAt,
    revision: input.revision ?? kernel.revision,
  };
  return {
    accepted: true,
    kernel: { ...kernel, grants: [...kernel.grants, grant] },
    grant,
  };
}
