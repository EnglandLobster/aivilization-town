import { COORDINATION_POLICY, type CoordinationPolicy } from '@aivilization/collaboration';
import { SHARED_RECORDS_POLICY, type SharedRecordsPolicy } from '@aivilization/information';

export type SocietyKernelPolicy = {
  readonly version: 'agent-driven-society-v1';
  readonly records: SharedRecordsPolicy;
  readonly coordination: CoordinationPolicy;
};
export const SOCIETY_KERNEL_POLICY: SocietyKernelPolicy = {
  version: 'agent-driven-society-v1',
  records: SHARED_RECORDS_POLICY,
  coordination: COORDINATION_POLICY,
};
/**
 * Per-object bounds that a town of this population must be able to reach:
 * - Scheduled runs due at one instant must settle in one advance, so the per-advance budget is
 *   also the per-instant admission cap. A town-wide habit (everyone's daily 08:00 program) is
 *   natural, and a time advance already settles every resident in one commit, so the cap is at
 *   least the population: per-commit work stays O(population x program steps), as for passive
 *   time.
 * - A register with one row per resident must fit, so it holds at least `population` live rows.
 */
export function societyKernelPolicy(population: number): SocietyKernelPolicy {
  const maxDuePerAdvance = Math.max(COORDINATION_POLICY.maxDuePerAdvance, population);
  const maxRecords = Math.max(SHARED_RECORDS_POLICY.maxRecords, population);
  return {
    ...SOCIETY_KERNEL_POLICY,
    records: { ...SHARED_RECORDS_POLICY, maxRecords },
    coordination: { ...COORDINATION_POLICY, maxDuePerAdvance },
  };
}
