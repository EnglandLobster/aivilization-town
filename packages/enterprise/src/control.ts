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

/**
 * Whose money, goods and word a firm's are to give: its owner's, and in its daily business whoever
 * the owner put in charge. Staff do their work and sell over the counter at the prices they find.
 */
export function enterpriseMayOperate(
  e: EnterpriseState,
  actorId: string,
  operation: EnterpriseManagementOperation,
): boolean {
  return ownsAlone(e, actorId) || enterpriseDelegatedAuthority(e, actorId, operation);
}
