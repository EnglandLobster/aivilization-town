import { nobodyActsAlone, type EnterpriseState } from './model';
import { DELEGATED_MANAGER_OPERATIONS, isDelegatedManager } from './organization';

export type EnterpriseManagementOperation =
  | 'post-job'
  | 'offer-labor-terms'
  | 'layoff'
  | 'close'
  | 'trade'
  | 'export'
  | 'import'
  | 'produce';

/** The owner, where the firm is one person's to run. */
export const ownsAlone = (e: EnterpriseState, actorId: string): boolean =>
  !nobodyActsAlone(e) && String(e.ownerAgentId) === actorId;

/** True when `actorId` is an active delegated manager authorized for a daily operating action. */
export const enterpriseDelegatedAuthority = (
  e: EnterpriseState,
  actorId: string,
  operation: EnterpriseManagementOperation,
): boolean =>
  e.status !== 'closed' &&
  DELEGATED_MANAGER_OPERATIONS.has(operation) &&
  isDelegatedManager(e, actorId);

/** The owner and the people of the firm; a manager only in the daily business left to them. */
export function enterpriseMayOperate(
  e: EnterpriseState,
  actorId: string,
  operation: EnterpriseManagementOperation,
): boolean {
  if (nobodyActsAlone(e)) return false;
  if (enterpriseDelegatedAuthority(e, actorId, operation)) return true;
  if (isDelegatedManager(e, actorId) && !DELEGATED_MANAGER_OPERATIONS.has(operation)) return false;
  return e.ownerAgentId === actorId || e.employeeAgentIds.some((id) => id === actorId);
}
