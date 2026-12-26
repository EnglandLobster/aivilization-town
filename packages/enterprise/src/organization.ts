import { asAgentId, type AgentId } from '@aivilization/sim-core';
import type { EnterpriseManagementOperation } from './control';
import { nobodyActsAlone, type EnterpriseState } from './model';

/**
 * Daily enterprise management operations delegated to appointed store managers (`delegated-managers-v1`).
 * Explicitly excludes `close`, `layoff`, `resource-control`, `activate-capital`, and dividends.
 */
export const DELEGATED_MANAGER_OPERATIONS: ReadonlySet<EnterpriseManagementOperation> = new Set([
  'trade',
  'import',
  'export',
  'produce',
  'post-job',
]);

/** Audit entry recorded whenever a delegated manager performs an operating action on behalf of the owner. */
export type DelegatedManagerActionEntry = {
  readonly at: number;
  readonly actorId: string;
  readonly action: string;
  readonly detail: string;
};

type Managed = Pick<
  EnterpriseState,
  'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy' | 'ownershipShares' | 'soloLimit'
>;

/**
 * Active delegated managers configured on an enterprise's operating policy.
 * Always intersected with current `employeeAgentIds` and excludes the owner so a laid-off
 * or departed employee loses delegated authority immediately with zero dangling privileges.
 */
export function activeDelegatedManagerIds(enterprise: Managed): readonly AgentId[] {
  if (nobodyActsAlone(enterprise)) return [];
  const configured = enterprise.operatingPolicy?.managerIds;
  if (configured === undefined || configured.length === 0) return [];
  const activeEmployees = new Set<string>(enterprise.employeeAgentIds);
  const owner = String(enterprise.ownerAgentId);
  return [...new Set(configured.map((id) => String(id)))]
    .filter((id) => id !== owner && activeEmployees.has(id))
    .sort((left, right) => left.localeCompare(right, 'en'))
    .map((id) => asAgentId(id));
}

/** True when `actorId` is an active employee currently holding delegated manager authority. */
export function isDelegatedManager(enterprise: Managed, actorId: string): boolean {
  if (actorId === String(enterprise.ownerAgentId)) return false;
  return activeDelegatedManagerIds(enterprise).some((id) => String(id) === actorId);
}

/** True when `actorId` runs the firm day by day: whoever the holders put in charge, or a manager. */
export function isEnterpriseOwnerOrManager(enterprise: Managed, actorId: string): boolean {
  return (
    (actorId === String(enterprise.ownerAgentId) && !nobodyActsAlone(enterprise)) ||
    isDelegatedManager(enterprise, actorId)
  );
}

/**
 * What somebody is at a firm: who runs it, a partner, in a shop its manager; else the job they were
 * hired for (`job`, as they hold it).
 */
export function enterpriseRoleLabel(
  enterprise: Pick<
    EnterpriseState,
    | 'ownerAgentId'
    | 'employeeAgentIds'
    | 'operatingPolicy'
    | 'ownershipShares'
    | 'soloLimit'
    | 'occupationName'
    | 'jobPosting'
  >,
  actorId: string,
  job: string | null | undefined,
): string {
  if (String(enterprise.ownerAgentId) === actorId) return enterprise.occupationName;
  if ((enterprise.ownershipShares?.[actorId] ?? 0) > 0) return '合伙人';
  if (enterprise.occupationName === SHOPKEEPER && isDelegatedManager(enterprise, actorId))
    return '店长';
  return job ?? hiredAs(enterprise);
}

/** What a shop's owner is; whoever they hire is not. */
const SHOPKEEPER = '店主';

/** What somebody who joins the firm now is hired as: the job its posting names, else its trade. */
export const hiredAs = (
  enterprise: Pick<EnterpriseState, 'occupationName' | 'jobPosting'>,
): string =>
  enterprise.jobPosting?.occupationName ??
  (enterprise.occupationName === SHOPKEEPER ? '店员' : enterprise.occupationName);

/**
 * The bonus owed for finished production batches. Payroll never drives a firm's cash below zero:
 * when the cash does not cover the whole bonus, `payableCents` is 0.
 */
export function evaluatePieceworkBonus(input: {
  readonly perBatchCents: number;
  readonly completedBatches: number;
  readonly enterpriseCashCents: number;
}): { readonly owedCents: number; readonly payableCents: number } {
  const owedCents =
    Math.max(0, input.perBatchCents) * Math.max(0, Math.floor(input.completedBatches));
  return { owedCents, payableCents: input.enterpriseCashCents < owedCents ? 0 : owedCents };
}
