import { asAgentId, type AgentId } from '@aivilization/sim-core';
import type { EnterpriseManagementOperation } from './control';
import type { EnterpriseState } from './model';

/**
 * Daily enterprise management operations delegated to appointed store managers (`delegated-managers-v1`).
 * Explicitly excludes `close`, `layoff`, `resource-control`, `activate-capital`, and dividends.
 */
export const DELEGATED_MANAGER_OPERATIONS: ReadonlySet<EnterpriseManagementOperation> = new Set([
  'trade',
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

/**
 * Active delegated managers configured on an enterprise's operating policy.
 * Always intersected with current `employeeAgentIds` and excludes the owner so a laid-off
 * or departed employee loses delegated authority immediately with zero dangling privileges.
 */
export function activeDelegatedManagerIds(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
): readonly AgentId[] {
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
export function isDelegatedManager(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
  actorId: string,
): boolean {
  if (actorId === String(enterprise.ownerAgentId)) return false;
  return activeDelegatedManagerIds(enterprise).some((id) => String(id) === actorId);
}

/** True when `actorId` is the enterprise owner or an active delegated manager. */
export function isEnterpriseOwnerOrManager(
  enterprise: Pick<EnterpriseState, 'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy'>,
  actorId: string,
): boolean {
  return actorId === String(enterprise.ownerAgentId) || isDelegatedManager(enterprise, actorId);
}

/**
 * Resolve an honest human-readable role title for a resident at an enterprise.
 * Retail/hospitality firms carry `occupationName: '店主'` historically, so hired staff must be
 * labeled `'店员'` (or `'店长'` when holding delegated management authority, `'股东'` for minority
 * equity holders) rather than mislabeling non-owners as `'店主'`.
 */
export function enterpriseRoleLabel(
  enterprise: Pick<
    EnterpriseState,
    'ownerAgentId' | 'employeeAgentIds' | 'operatingPolicy' | 'ownershipShares'
  >,
  actorId: string,
  rawOccupation: string,
): string {
  const trimmed = rawOccupation.trim();
  if (trimmed !== '店主') return trimmed || '雇员';
  if (String(enterprise.ownerAgentId) === actorId) return '店主';
  const share = enterprise.ownershipShares?.[actorId];
  if (typeof share === 'number' && share > 0) return '股东';
  if (isDelegatedManager(enterprise, actorId)) return '店长';
  return '店员';
}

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
