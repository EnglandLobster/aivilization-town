/**
 * Common-account charter adapter (W2a Track G, RFC §3: common accounts map through `world`).
 *
 * `economy` keeps the common-account aggregate and does not gain an `authority` edge. This world
 * adapter maps the account's exact collective authority — a decision id, decision revision and
 * charter version — onto the shared charter kernel whose subject is the owning collective. The
 * account invariant stays in `economy`; only the authorization shape is shared.
 */
import type { CommonAccount, CommonAccountAuthority } from '@aivilization/economy';
import { decideCharterOperation, type CharterKernel } from '@aivilization/authority';

/** The charter facts a common account needs; a collective's own aggregate supplies them. */
export type CommonAccountCharter = {
  readonly collectiveId: string;
  readonly version: number;
  readonly at: number;
  readonly members: readonly string[];
  readonly voters: readonly string[];
};

export const COMMON_ACCOUNT_OPERATOR_ROLE = 'common-account-operator';
export const COMMON_ACCOUNT_TRANSFER_OPERATION = 'transfer-common-account';

/** Build the collective-side kernel a common-account authority is checked against. */
export function commonAccountCharterKernel(charter: CommonAccountCharter): CharterKernel {
  const holders = [...new Set([...charter.members, ...charter.voters])].sort((left, right) =>
    left.localeCompare(right, 'en'),
  );
  return {
    version: 'charter-kernel-v1',
    subjectId: charter.collectiveId,
    revision: charter.version,
    roles: [
      {
        roleId: COMMON_ACCOUNT_OPERATOR_ROLE,
        subjectId: charter.collectiveId,
        operationIds: [COMMON_ACCOUNT_TRANSFER_OPERATION],
        delegable: false,
      },
    ],
    grants: holders.map((holder) => ({
      grantId: `common-account-grant:${holder}`,
      roleId: COMMON_ACCOUNT_OPERATOR_ROLE,
      actorId: holder,
      subjectId: charter.collectiveId,
      operationIds: [COMMON_ACCOUNT_TRANSFER_OPERATION],
      source: 'charter-grant' as const,
      status: 'active' as const,
      grantedAt: charter.at,
      revision: charter.version,
    })),
    appointments: holders.map((holder) => ({
      appointmentId: `common-account-appointment:${holder}`,
      roleId: COMMON_ACCOUNT_OPERATOR_ROLE,
      holderId: holder,
      from: charter.at,
    })),
    holdings: [],
    amendment: {
      revision: charter.version,
      proposerRoles: [COMMON_ACCOUNT_OPERATOR_ROLE],
      consentBps: 10_000,
      maxDelegationDepth: 0,
    },
  };
}

export type CommonAccountAuthorityResult =
  | { readonly accepted: true }
  | { readonly accepted: false; readonly reason: string };

/**
 * Check one exact collective authority against the account and its charter. Equivalent to the
 * `economy` check that the authority names the account's collective with a live charter version
 * and a positive revision; on top of that the acting member is bound by the kernel grant.
 */
export function commonAccountAuthorityAccepted(input: {
  readonly account: CommonAccount;
  readonly authority: CommonAccountAuthority;
  readonly charter: CommonAccountCharter;
  readonly actorId: string;
}): CommonAccountAuthorityResult {
  const { account, authority, charter, actorId } = input;
  if (
    authority.collectiveId !== account.collectiveId ||
    charter.collectiveId !== account.collectiveId ||
    authority.charterVersion !== charter.version ||
    !Number.isSafeInteger(authority.decisionRevision) ||
    authority.decisionRevision < 1
  )
    return { accepted: false, reason: 'exact-collective-authority-required' };
  const kernel = commonAccountCharterKernel(charter);
  const decision = decideCharterOperation(kernel, {
    subjectId: charter.collectiveId,
    actorId,
    roleId: COMMON_ACCOUNT_OPERATOR_ROLE,
    operationId: COMMON_ACCOUNT_TRANSFER_OPERATION,
    at: Math.max(charter.at, 0),
  });
  return decision.allowed
    ? { accepted: true }
    : { accepted: false, reason: 'collective-participant-required' };
}
