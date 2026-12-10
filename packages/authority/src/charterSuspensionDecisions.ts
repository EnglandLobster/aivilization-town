/**
 * The `adjudicated` grant producer and the suspension it triggers (RFC W3 §4 D5, invariant 5).
 *
 * The W2a kernel refuses to issue an `adjudicated` grant itself; this module is the only producer,
 * and it produces one only from a committed ruling (a case id the court accepted). Suspension takes
 * every active grant of the debtor at once, with the ruling that caused it. A restoration happens
 * only with a reorganization plan's fact; an adjudicated grant is usable only while its case is open
 * and only for the scope the ruling named.
 */
import type { CharterGrant } from './charterKernel';
import {
  ADJUDICATED_GRANT_VERSION,
  type AdjudicatedGrant,
  type GrantSuspension,
  type GrantSuspensionReason,
} from './charterSuspension';
import type { CustodyDecision } from './custodyLedger';

const ok = <T>(value: T): CustodyDecision<T> => ({ accepted: true, value });
const no = <T>(reason: string): CustodyDecision<T> => ({ accepted: false, reason });

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** The closed scope an insolvency administrator's adjudicated grant may carry. */
export const ADMINISTRATOR_SCOPE = [
  'review-claim',
  'file-plan',
  'list-auction',
  'liquidate',
  'distribute',
  'manage-premises',
] as const;
export type AdministratorScopeItem = (typeof ADMINISTRATOR_SCOPE)[number];

/** Issue the administrator's grant from a committed ruling. */
export function issueAdjudicatedGrant(input: {
  readonly caseId: string;
  readonly holderId: string;
  readonly scope?: readonly string[];
  readonly at: number;
}): CustodyDecision<AdjudicatedGrant> {
  if (!isName(input.caseId)) return no('adjudicated:case');
  if (!isName(input.holderId)) return no('adjudicated:holder');
  const scope = [...(input.scope ?? ADMINISTRATOR_SCOPE)];
  if (scope.length === 0 || !scope.every(isName)) return no('adjudicated:scope');
  return ok({
    version: ADJUDICATED_GRANT_VERSION,
    grantId: `adjudicated:${input.caseId}`,
    source: 'adjudicated',
    caseId: input.caseId,
    holderId: input.holderId,
    scope,
    issuedAt: input.at,
    endsWithCase: true,
  });
}

/** True only for the holder, inside the named scope, while the case has not closed. */
export function adjudicatedGrantUsable(
  grant: AdjudicatedGrant | undefined,
  input: { readonly actorId: string; readonly scopeItem: string; readonly caseOpen: boolean },
): boolean {
  return (
    grant !== undefined &&
    input.caseOpen &&
    grant.holderId === input.actorId &&
    grant.scope.includes(input.scopeItem)
  );
}

/** Every active grant held over the subject is suspended by the same ruling. */
export function suspendGrantsForRuling(
  grants: readonly CharterGrant[],
  input: {
    readonly subjectId: string;
    readonly reason: GrantSuspensionReason;
    readonly causedBy: string;
    readonly at: number;
  },
): readonly GrantSuspension[] {
  return grants
    .filter((grant) => grant.subjectId === input.subjectId && grant.status === 'active')
    .map((grant) => grant.grantId)
    .sort()
    .map((grantId) => ({
      version: ADJUDICATED_GRANT_VERSION,
      grantId,
      reason: input.reason,
      causedBy: input.causedBy,
      suspendedAt: input.at,
    }));
}

/** A suspended grant comes back only with a plan fact (reorganization), never by itself. */
export function decideGrantRestoration(input: {
  readonly suspensions: readonly GrantSuspension[];
  readonly planFactRef: string | undefined;
}): CustodyDecision<readonly string[]> {
  if (!isName(input.planFactRef)) return no('restoration-requires-plan-fact');
  return ok(input.suspensions.map((suspension) => suspension.grantId));
}
