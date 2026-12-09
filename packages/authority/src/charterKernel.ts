/**
 * `charter-kernel-v1` contract (W2a.1): the one kernel that answers "may this actor, in this role,
 * under this source, perform this opaque operation on this subject?".
 *
 * Enterprises, organizations, common accounts and public bodies keep their own aggregates; they
 * map their existing authorization sources to roles and grants here. This file is shape and
 * structural validation only: the decision function, the adapters and the world orchestration
 * arrive with W2a Track G (RFC §3, §4 D4).
 *
 * The authorization *source* is a closed set. `adjudicated` is reserved for W3 insolvency
 * administrators and has no producer in W2a. A grant may be `suspended`; W2a only carries the
 * field, the suspension logic arrives with W3.
 */

export const CHARTER_KERNEL_VERSION = 'charter-kernel-v1' as const;
export type CharterKernelVersion = typeof CHARTER_KERNEL_VERSION;

/** Where a grant's authority comes from. This closes at three; a fourth is a contract version. */
export const AUTHORIZATION_SOURCES = ['charter-grant', 'statutory', 'adjudicated'] as const;
export type AuthorizationSource = (typeof AUTHORIZATION_SOURCES)[number];

/** A suspended grant exists but may not be exercised (the decision function enforces it). */
export const AUTHORIZATION_STATUSES = ['active', 'suspended'] as const;
export type AuthorizationStatus = (typeof AUTHORIZATION_STATUSES)[number];

/** An operation id is opaque here: the owning context publishes its own closed set. */
export type CharterOperationId = string;

/** One grant: a role, the subject it acts for, the operations and where the authority came from. */
export type CharterGrant = {
  readonly grantId: string;
  readonly roleId: string;
  readonly actorId: string;
  readonly subjectId: string;
  readonly operationIds: readonly CharterOperationId[];
  readonly source: AuthorizationSource;
  readonly status: AuthorizationStatus;
  readonly grantedAt: number;
  /** The charter revision the grant was made under; a later revision is a new grant. */
  readonly revision: number;
};

/** A role definition: a named bundle of operations a subject may grant to actors. */
export type CharterRole = {
  readonly roleId: string;
  readonly subjectId: string;
  readonly operationIds: readonly CharterOperationId[];
  /** A role may itself be delegated by the holder to another actor (bounded by `maxDepth`). */
  readonly delegable: boolean;
};

/** One appointment: who holds a role, from when, and until when (absent means open-ended). */
export type CharterAppointment = {
  readonly appointmentId: string;
  readonly roleId: string;
  readonly holderId: string;
  readonly from: number;
  readonly until?: number;
};

/** One subject holding another: the shape that lets a later track model controlling stakes. */
export type SubjectHolding = {
  readonly holderSubjectId: string;
  readonly heldSubjectId: string;
  /** Share in basis points; absent for a non-equity holding (e.g. a statutory wardship). */
  readonly shareBps?: number;
};

/** How a charter revision is proposed and consented to. Values are definition data. */
export type CharterAmendmentRule = {
  readonly revision: number;
  readonly proposerRoles: readonly string[];
  /** Basis points of the member set that must consent for the amendment to take effect. */
  readonly consentBps: number;
  /** A charter may cap how deep delegation may chain. */
  readonly maxDelegationDepth: number;
};

/** One subject's charter: roles, grants, appointments, holdings and the amendment rule. */
export type CharterKernel = {
  readonly version: CharterKernelVersion;
  readonly subjectId: string;
  readonly revision: number;
  readonly roles: readonly CharterRole[];
  readonly grants: readonly CharterGrant[];
  readonly appointments: readonly CharterAppointment[];
  readonly holdings: readonly SubjectHolding[];
  readonly amendment: CharterAmendmentRule;
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

/** True when `value` is one of the frozen authorization sources. */
export function isAuthorizationSource(value: unknown): value is AuthorizationSource {
  return (AUTHORIZATION_SOURCES as readonly unknown[]).includes(value);
}

/** True when `value` is one of the frozen authorization statuses. */
export function isAuthorizationStatus(value: unknown): value is AuthorizationStatus {
  return (AUTHORIZATION_STATUSES as readonly unknown[]).includes(value);
}

function assertOperations(value: unknown, where: string): void {
  if (!isArrayOf(value) || value.length === 0)
    throw new Error(`invalid-charter-kernel:${where}:operations`);
  if (new Set(value).size !== value.length)
    throw new Error(`invalid-charter-kernel:${where}:duplicate`);
  if (!value.every(isName)) throw new Error(`invalid-charter-kernel:${where}:operation`);
}

/** Throws `invalid-charter-kernel:<detail>`. Structural validation only. */
export function assertCharterKernel(kernel: CharterKernel): void {
  if (!isRecord(kernel)) throw new Error('invalid-charter-kernel:shape');
  if (kernel.version !== CHARTER_KERNEL_VERSION)
    throw new Error(`invalid-charter-kernel:version:${String(kernel.version)}`);
  if (!isName(kernel.subjectId)) throw new Error('invalid-charter-kernel:subject');
  if (!Number.isSafeInteger(kernel.revision) || kernel.revision < 1)
    throw new Error('invalid-charter-kernel:revision');
  if (!isArrayOf(kernel.roles) || !isArrayOf(kernel.grants))
    throw new Error('invalid-charter-kernel:grants');
  if (!isArrayOf(kernel.appointments) || !isArrayOf(kernel.holdings))
    throw new Error('invalid-charter-kernel:holdings');

  const roleIds = new Set<string>();
  for (const role of kernel.roles) {
    if (!isRecord(role)) throw new Error('invalid-charter-kernel:role');
    if (!isName(role.roleId)) throw new Error('invalid-charter-kernel:role:id');
    if (roleIds.has(role.roleId))
      throw new Error(`invalid-charter-kernel:role:duplicate:${role.roleId}`);
    roleIds.add(role.roleId);
    if (role.subjectId !== kernel.subjectId)
      throw new Error(`invalid-charter-kernel:role:foreign-subject:${role.roleId}`);
    if (typeof role.delegable !== 'boolean')
      throw new Error(`invalid-charter-kernel:role:delegable:${role.roleId}`);
    assertOperations(role.operationIds, `role:${role.roleId}`);
  }

  const grantIds = new Set<string>();
  for (const grant of kernel.grants) {
    if (!isRecord(grant)) throw new Error('invalid-charter-kernel:grant');
    if (!isName(grant.grantId)) throw new Error('invalid-charter-kernel:grant:id');
    if (grantIds.has(grant.grantId))
      throw new Error(`invalid-charter-kernel:grant:duplicate:${grant.grantId}`);
    grantIds.add(grant.grantId);
    if (!isName(grant.roleId) || !roleIds.has(grant.roleId))
      throw new Error(`invalid-charter-kernel:grant:unknown-role:${grant.grantId}`);
    if (!isName(grant.actorId) || grant.subjectId !== kernel.subjectId)
      throw new Error(`invalid-charter-kernel:grant:party:${grant.grantId}`);
    if (!isAuthorizationSource(grant.source))
      throw new Error(`invalid-charter-kernel:grant:source:${String(grant.source)}`);
    if (!isAuthorizationStatus(grant.status))
      throw new Error(`invalid-charter-kernel:grant:status:${String(grant.status)}`);
    if (!isTime(grant.grantedAt))
      throw new Error(`invalid-charter-kernel:grant:time:${grant.grantId}`);
    if (
      typeof grant.revision !== 'number' ||
      !Number.isSafeInteger(grant.revision) ||
      grant.revision < 1
    )
      throw new Error(`invalid-charter-kernel:grant:revision:${grant.grantId}`);
    assertOperations(grant.operationIds, `grant:${grant.grantId}`);
  }

  for (const appointment of kernel.appointments) {
    if (!isRecord(appointment)) throw new Error('invalid-charter-kernel:appointment');
    if (!isName(appointment.appointmentId) || !isName(appointment.holderId))
      throw new Error('invalid-charter-kernel:appointment:party');
    if (!isName(appointment.roleId) || !roleIds.has(appointment.roleId))
      throw new Error(
        `invalid-charter-kernel:appointment:unknown-role:${appointment.appointmentId}`,
      );
    if (!isTime(appointment.from)) throw new Error('invalid-charter-kernel:appointment:from');
    if (appointment.until !== undefined && !isTime(appointment.until))
      throw new Error('invalid-charter-kernel:appointment:until');
    if (appointment.until !== undefined && appointment.until < appointment.from)
      throw new Error('invalid-charter-kernel:appointment:window');
  }

  for (const holding of kernel.holdings) {
    if (!isRecord(holding)) throw new Error('invalid-charter-kernel:holding');
    if (!isName(holding.holderSubjectId) || !isName(holding.heldSubjectId))
      throw new Error('invalid-charter-kernel:holding:party');
    if (holding.shareBps !== undefined && !isBps(holding.shareBps))
      throw new Error('invalid-charter-kernel:holding:share');
  }
  assertNoHoldingCycle(kernel.holdings);

  const amendment = kernel.amendment;
  if (!isRecord(amendment)) throw new Error('invalid-charter-kernel:amendment');
  if (!Number.isSafeInteger(amendment.revision) || amendment.revision < 1)
    throw new Error('invalid-charter-kernel:amendment:revision');
  if (!isArrayOf(amendment.proposerRoles) || amendment.proposerRoles.length === 0)
    throw new Error('invalid-charter-kernel:amendment:proposers');
  if (!amendment.proposerRoles.every((roleId) => roleIds.has(roleId)))
    throw new Error('invalid-charter-kernel:amendment:unknown-role');
  if (!isBps(amendment.consentBps)) throw new Error('invalid-charter-kernel:amendment:consent');
  if (!Number.isSafeInteger(amendment.maxDelegationDepth) || amendment.maxDelegationDepth < 0)
    throw new Error('invalid-charter-kernel:amendment:delegation-depth');
}

/** Throws `invalid-charter-kernel:holding-cycle` when subject holdings form a cycle. */
export function assertNoHoldingCycle(holdings: readonly SubjectHolding[]): void {
  const edges = new Map<string, string[]>();
  for (const holding of holdings) {
    const list = edges.get(holding.holderSubjectId) ?? [];
    list.push(holding.heldSubjectId);
    edges.set(holding.holderSubjectId, list);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (subjectId: string): void => {
    if (visited.has(subjectId)) return;
    if (visiting.has(subjectId)) throw new Error('invalid-charter-kernel:holding-cycle');
    visiting.add(subjectId);
    for (const nextId of edges.get(subjectId) ?? []) visit(nextId);
    visiting.delete(subjectId);
    visited.add(subjectId);
  };
  for (const subjectId of edges.keys()) visit(subjectId);
}
