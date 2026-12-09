/**
 * Collective charter adapter (W2a Track G, RFC §4 D4).
 *
 * A collective keeps its own charter, decisions and votes. This adapter maps its existing
 * resource-execution authorization — an active charter, a member or voter, a passed decision for
 * the current charter version, inside the execution window — onto the shared charter kernel's
 * role/grant shape. The old aggregate is not replaced; the adapter answers the authorization
 * question with the same reasons so every case is decision-equivalent.
 */
import {
  decideCharterOperation,
  type CharterKernel,
  type CharterOperationId,
} from '@aivilization/authority';
import type { CollectiveCharter, CollectiveDecision, CollectivesState } from './collectiveModel';

/** The one operation a collective member's role grants, in the collaboration context. */
export const COLLECTIVE_RESOURCE_OPERATION = 'execute-collective-resource';

export const COLLECTIVE_PARTICIPANT_ROLE = 'collective-participant';

function uniqueHolders(charter: CollectiveCharter): readonly string[] {
  return [...new Set([...charter.members, ...charter.voters])].sort((left, right) =>
    left.localeCompare(right, 'en'),
  );
}

/**
 * Build the collective-side kernel for one charter version. Every member and voter holds the
 * participant role under a charter grant at the charter's own version; a later charter version is
 * a different kernel, never a silently widened grant.
 */
export function collectiveCharterKernel(charter: CollectiveCharter): CharterKernel {
  const holders = uniqueHolders(charter);
  const revision = charter.version;
  return {
    version: 'charter-kernel-v1',
    subjectId: charter.id,
    revision,
    roles: [
      {
        roleId: COLLECTIVE_PARTICIPANT_ROLE,
        subjectId: charter.id,
        operationIds: [COLLECTIVE_RESOURCE_OPERATION],
        delegable: false,
      },
    ],
    grants: holders.map((holder) => ({
      grantId: `collective-grant:${holder}`,
      roleId: COLLECTIVE_PARTICIPANT_ROLE,
      actorId: holder,
      subjectId: charter.id,
      operationIds: [COLLECTIVE_RESOURCE_OPERATION],
      source: 'charter-grant' as const,
      status: 'active' as const,
      grantedAt: charter.at,
      revision,
    })),
    appointments: holders.map((holder) => ({
      appointmentId: `collective-appointment:${holder}`,
      roleId: COLLECTIVE_PARTICIPANT_ROLE,
      holderId: holder,
      from: charter.at,
    })),
    holdings: [],
    amendment: {
      revision,
      proposerRoles: [COLLECTIVE_PARTICIPANT_ROLE],
      consentBps:
        charter.voters.length === 0
          ? 10_000
          : Math.min(
              10_000,
              Math.round((charter.threshold * 10_000) / Math.max(1, charter.voters.length)),
            ),
      maxDelegationDepth: 0,
    },
  };
}

/**
 * The kernel authorization for one collective resource execution, keeping the aggregate's own
 * reasons. Equivalent to `collectiveExecutionRefusal` in `collectives.ts`; a test pins every
 * case.
 */
export function collectiveCharterExecutionRefusal(
  state: CollectivesState,
  decision: CollectiveDecision,
  actorId: string,
  at: number,
): string | undefined {
  const charter = state.charters[decision.collectiveId];
  if (!charter || charter.status !== 'active') return 'collective-not-active';
  const kernel = collectiveCharterKernel(charter);
  const decisionResult = decideCharterOperation(kernel, {
    subjectId: charter.id,
    actorId,
    roleId: COLLECTIVE_PARTICIPANT_ROLE,
    operationId: COLLECTIVE_RESOURCE_OPERATION satisfies CharterOperationId,
    at,
  });
  if (!decisionResult.allowed) return 'collective-participant-required';
  if (decision.status !== 'passed') return 'passed-decision-required';
  if (at >= decision.executeBefore) return 'decision-execution-expired';
  if (kernel.revision !== decision.charterVersion) return 'collective-authority-version-changed';
  return undefined;
}

/** True when the kernel's member/voter check agrees with the legacy participant check. */
export function collectiveParticipantAgrees(
  charter: CollectiveCharter,
  actorId: string,
  at: number,
): boolean {
  const legacy = charter.members.includes(actorId) || charter.voters.includes(actorId);
  const kernel = collectiveCharterKernel(charter);
  const mapped = decideCharterOperation(kernel, {
    subjectId: charter.id,
    actorId,
    roleId: COLLECTIVE_PARTICIPANT_ROLE,
    operationId: COLLECTIVE_RESOURCE_OPERATION,
    at: Math.max(at, charter.at),
  }).allowed;
  return legacy === mapped;
}
