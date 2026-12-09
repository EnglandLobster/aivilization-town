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

export const CHARTER_DECISION_VERSION = 'charter-decision-v1' as const;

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

/** Convenience predicate for callers that only need the boolean. */
export function charterAuthorizes(kernel: CharterKernel, request: CharterDecisionRequest): boolean {
  return decideCharterOperation(kernel, request).allowed;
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

/** Suspend one grant. A suspended grant exists but may never be exercised. */
export function suspendCharterGrant(
  kernel: CharterKernel,
  grantId: string,
  at: number,
): CharterMutationResult {
  if (!isTime(at)) return reject('charter-grant-not-yet-effective');
  const index = kernel.grants.findIndex((grant) => grant.grantId === grantId);
  if (index < 0) return reject('charter-grant-missing');
  const current = kernel.grants[index]!;
  const suspended: CharterGrant = { ...current, status: 'suspended' };
  const grants = [...kernel.grants];
  grants[index] = suspended;
  return { accepted: true, kernel: { ...kernel, grants }, grant: suspended };
}

export type CharterAppointmentInput = {
  readonly appointmentId: string;
  readonly roleId: string;
  /** The role the acting holder is acting in when making the appointment. */
  readonly requesterRoleId: string;
  readonly operationId: CharterOperationId;
  readonly holderId: string;
  readonly from: number;
  readonly until?: number;
  readonly at: number;
};

/** Appoint (or replace) a role holder under the acting holder's own grant. */
export function appointCharterRole(
  kernel: CharterKernel,
  actorId: string,
  input: CharterAppointmentInput,
): CharterMutationResult {
  if (!isName(actorId)) return reject('charter-actor-required');
  if (kernel.roles.every((role) => role.roleId !== input.roleId))
    return reject('charter-role-unknown');
  if (kernel.appointments.some((appointment) => appointment.appointmentId === input.appointmentId))
    return reject('charter-appointment-duplicate');
  const decision = decideCharterOperation(kernel, {
    subjectId: kernel.subjectId,
    actorId,
    roleId: input.requesterRoleId,
    operationId: input.operationId,
    at: input.at,
  });
  if (!decision.allowed) return reject(decision.reason);
  if (!isName(input.holderId)) return reject('charter-actor-required');
  if (!isTime(input.from)) return reject('charter-appointment-not-yet-effective');
  if (input.until !== undefined && (!isTime(input.until) || input.until < input.from))
    return reject('charter-appointment-ended');
  const appointment: CharterAppointment = {
    appointmentId: input.appointmentId,
    roleId: input.roleId,
    holderId: input.holderId,
    from: input.from,
    ...(input.until === undefined ? {} : { until: input.until }),
  };
  return {
    accepted: true,
    kernel: { ...kernel, appointments: [...kernel.appointments, appointment] },
  };
}

export type CharterAmendmentProposal = {
  readonly proposalId: string;
  /** A public body's charter is amended through the W3 constitutional procedure only. */
  readonly subjectKind: 'private' | 'public';
  /** The revision the proposer read; a stale proposal is refused, never guessed. */
  readonly revision: number;
  readonly proposerActorId: string;
  readonly consentActorIds: readonly string[];
  readonly memberActorIds: readonly string[];
  readonly at: number;
};

/**
 * Amend a private charter. The proposer must hold one of the charter's proposer roles, the
 * proposal must name the current revision, and consent must reach the charter's threshold.
 * A public body's amendment is refused: that procedure belongs to W3 (RFC §2 ②).
 */
export function amendCharter(
  kernel: CharterKernel,
  proposal: CharterAmendmentProposal,
): CharterMutationResult {
  if (proposal.subjectKind === 'public') return reject('charter-amendment-public-w3');
  if (proposal.revision !== kernel.revision) return reject('charter-amendment-revision-stale');
  if (!isName(proposal.proposerActorId)) return reject('charter-actor-required');
  const proposer = kernel.appointments.find(
    (appointment) =>
      appointment.holderId === proposal.proposerActorId &&
      kernel.amendment.proposerRoles.includes(appointment.roleId) &&
      appointment.from <= proposal.at &&
      (appointment.until === undefined || proposal.at < appointment.until),
  );
  if (proposer === undefined) return reject('charter-amendment-proposer-required');
  const members = new Set(proposal.memberActorIds);
  if (members.size === 0) return reject('charter-amendment-consent-insufficient');
  const consenting = new Set(proposal.consentActorIds.filter((actorId) => members.has(actorId)));
  const consentBps = Math.floor((consenting.size * 10_000) / members.size);
  if (consentBps < kernel.amendment.consentBps)
    return reject('charter-amendment-consent-insufficient');
  const revision = kernel.revision + 1;
  return {
    accepted: true,
    kernel: {
      ...kernel,
      revision,
      amendment: { ...kernel.amendment, revision },
    },
  };
}

/** Register one subject-holds-subject edge; a cycle is refused at registration. */
export function registerSubjectHolding(
  kernel: CharterKernel,
  holding: SubjectHolding,
): CharterMutationResult {
  if (!isName(holding.holderSubjectId) || !isName(holding.heldSubjectId))
    return reject('charter-actor-required');
  if (holding.holderSubjectId === holding.heldSubjectId) return reject('charter-holding-self');
  if (
    holding.shareBps !== undefined &&
    (!Number.isSafeInteger(holding.shareBps) || holding.shareBps < 0 || holding.shareBps > 10_000)
  )
    return reject('charter-holding-share');
  if (
    kernel.holdings.some(
      (entry) =>
        entry.holderSubjectId === holding.holderSubjectId &&
        entry.heldSubjectId === holding.heldSubjectId,
    )
  )
    return reject('charter-holding-duplicate');
  const holdings = [...kernel.holdings, holding];
  try {
    assertNoHoldingCycle(holdings);
  } catch {
    return reject('charter-holding-cycle');
  }
  return { accepted: true, kernel: { ...kernel, holdings } };
}

/** The roles one actor holds at `at`; used by adapters that need the acting role. */
export function rolesHeldBy(
  kernel: CharterKernel,
  actorId: string,
  at: number,
): readonly CharterRole[] {
  const roleIds = new Set(
    kernel.appointments
      .filter(
        (appointment) =>
          appointment.holderId === actorId &&
          appointment.from <= at &&
          (appointment.until === undefined || at < appointment.until),
      )
      .map((appointment) => appointment.roleId),
  );
  return kernel.roles.filter((role) => roleIds.has(role.roleId));
}
