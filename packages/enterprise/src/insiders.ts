import type { EnterpriseState } from './model';

/**
 * commerce-enterprise-sellers-v1: whether a resident is an insider of an enterprise, with the same
 * relations public-offices-v3 treats as a benefit: its owner, anyone holding a positive share, its
 * employees, and whoever currently controls it (a resident or one of the collectives they belong
 * to). The enterprise's status is irrelevant: the relation is what it is, even after closure.
 * It decides a relation only; whether that relation forbids an action belongs to the caller.
 */
export function enterpriseInsider(
  e: EnterpriseState,
  agentId: string,
  memberCollectives: readonly string[],
): boolean {
  if (String(e.ownerAgentId) === agentId) return true;
  if ((e.ownershipShares?.[agentId] ?? 0) > 0) return true;
  if (e.employeeAgentIds.some((id) => String(id) === agentId)) return true;
  const controller = e.control?.controller;
  if (controller?.kind === 'resident' && controller.id === agentId) return true;
  if (
    controller?.kind === 'collective' &&
    memberCollectives.some((collectiveId) => collectiveId === controller.id)
  )
    return true;
  return false;
}
