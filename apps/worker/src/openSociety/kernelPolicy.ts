import { SHARED_RECORDS_POLICY, type SharedRecordsPolicy } from '@aivilization/information';

export type SocietyKernelPolicy = {
  readonly version: 'agent-driven-society-v1';
  readonly records: SharedRecordsPolicy;
};
export const SOCIETY_KERNEL_POLICY: SocietyKernelPolicy = {
  version: 'agent-driven-society-v1',
  records: SHARED_RECORDS_POLICY,
};
/** A register with one row per resident must fit, so it holds at least `population` live rows. */
export function societyKernelPolicy(population: number): SocietyKernelPolicy {
  const maxRecords = Math.max(SHARED_RECORDS_POLICY.maxRecords, population);
  return { ...SOCIETY_KERNEL_POLICY, records: { ...SHARED_RECORDS_POLICY, maxRecords } };
}
