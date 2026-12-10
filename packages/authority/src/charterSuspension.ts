/**
 * The `adjudicated` grant source and the suspension it triggers (RFC W3 §4 D5).
 *
 * When a court accepts an insolvency case, the debtor's original charter grants are suspended in
 * the same commit and the administrator receives a grant whose source is `adjudicated`. A suspended
 * grant cannot be exercised; an adjudicated grant only comes from a committed ruling and ends with
 * the procedure. This module freezes the shape and the structural rules; the accept decision and
 * the restore/regrant path arrive with block Ⅰ.
 *
 * It lives beside the charter kernel because it is the same grant kernel with a new source, not a
 * second authorization system.
 */

export const ADJUDICATED_GRANT_VERSION = 'adjudicated-grant-v1' as const;
export type AdjudicatedGrantVersion = typeof ADJUDICATED_GRANT_VERSION;

/** The closed set of reasons a charter grant is suspended by an outside ruling. */
export const GRANT_SUSPENSION_REASONS = [
  'insolvency-accepted',
  'receivership',
  'court-order',
] as const;
export type GrantSuspensionReason = (typeof GRANT_SUSPENSION_REASONS)[number];

/** A grant derived only from a committed court ruling; it ends with the procedure. */
export type AdjudicatedGrant = {
  readonly version: typeof ADJUDICATED_GRANT_VERSION;
  readonly grantId: string;
  readonly source: 'adjudicated';
  readonly caseId: string;
  readonly holderId: string;
  readonly scope: readonly string[];
  readonly issuedAt: number;
  /** The grant becomes unusable once the procedure closes. */
  readonly endsWithCase: true;
};

/** One suspended grant, with the fact that suspended it. */
export type GrantSuspension = {
  readonly version: typeof ADJUDICATED_GRANT_VERSION;
  readonly grantId: string;
  readonly reason: GrantSuspensionReason;
  readonly causedBy: string;
  readonly suspendedAt: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

/** Throws `invalid-adjudicated-grant:<detail>`. */
export function assertAdjudicatedGrant(grant: AdjudicatedGrant): void {
  if (!isRecord(grant)) throw new Error('invalid-adjudicated-grant:shape');
  if (grant.version !== ADJUDICATED_GRANT_VERSION)
    throw new Error('invalid-adjudicated-grant:version');
  if (!isName(grant.grantId) || !isName(grant.caseId) || !isName(grant.holderId))
    throw new Error('invalid-adjudicated-grant:identity');
  if (grant.source !== 'adjudicated') throw new Error('invalid-adjudicated-grant:source');
  if (!isArrayOf<string>(grant.scope) || grant.scope.length === 0 || !grant.scope.every(isName))
    throw new Error('invalid-adjudicated-grant:scope');
  if (!isTime(grant.issuedAt)) throw new Error('invalid-adjudicated-grant:issued-at');
  if (grant.endsWithCase !== true) throw new Error('invalid-adjudicated-grant:case-lifetime');
}

/** Throws `invalid-grant-suspension:<detail>`. */
export function assertGrantSuspension(suspension: GrantSuspension): void {
  if (!isRecord(suspension)) throw new Error('invalid-grant-suspension:shape');
  if (suspension.version !== ADJUDICATED_GRANT_VERSION)
    throw new Error('invalid-grant-suspension:version');
  if (!isName(suspension.grantId) || !isName(suspension.causedBy))
    throw new Error('invalid-grant-suspension:identity');
  if (!(GRANT_SUSPENSION_REASONS as readonly string[]).includes(suspension.reason))
    throw new Error('invalid-grant-suspension:reason');
  if (!isTime(suspension.suspendedAt)) throw new Error('invalid-grant-suspension:suspended-at');
}
