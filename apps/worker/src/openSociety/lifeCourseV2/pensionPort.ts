/**
 * The pension trigger port under `life-course-v2` (RFC §4 D8/D16, §7 Track V).
 *
 * Retirement is Track P's fact; *paying* the pension is Track V's boundary-transfer schedule. This
 * module is only the seam: it says which schedule a retirement record names and when its first
 * transfer is due, and it never mints, moves or estimates money. A real binding in Track V's BoP
 * transfer scheduler reads these facts and posts the payment.
 */
import type { RetirementRecord } from '@aivilization/society';

export const PENSION_TRIGGER_VERSION = 'pension-trigger-v1' as const;
export type PensionTriggerVersion = typeof PENSION_TRIGGER_VERSION;

export type PensionPolicy = {
  readonly version: PensionTriggerVersion;
  readonly periodDays: number;
  readonly amountPerPeriod: number;
};

export const DEFAULT_PENSION_POLICY: PensionPolicy = {
  version: PENSION_TRIGGER_VERSION,
  periodDays: 30,
  amountPerPeriod: 120,
};

export type PensionTransfer = {
  readonly residentId: string;
  readonly scheduleId: string;
  readonly dueAt: number;
  readonly amount: number;
};

export type PensionSchedulePort = {
  scheduleIdFor(record: RetirementRecord): string;
  /** The transfers due exactly at `at`; empty before retirement or between period boundaries. */
  dueTransfers(record: RetirementRecord, at: number): readonly PensionTransfer[];
};

/** A deterministic schedule trigger; Track V owns the real payment behind the same shape. */
export function createPensionSchedulePort(
  policy: PensionPolicy = DEFAULT_PENSION_POLICY,
): PensionSchedulePort {
  if (!Number.isSafeInteger(policy.periodDays) || policy.periodDays <= 0)
    throw Error('invalid-pension-policy:period');
  if (!Number.isFinite(policy.amountPerPeriod) || policy.amountPerPeriod <= 0)
    throw Error('invalid-pension-policy:amount');
  const periodMs = policy.periodDays * 86_400_000;
  return {
    scheduleIdFor: (record) => record.pensionScheduleId,
    dueTransfers: (record, at) => {
      if (!Number.isSafeInteger(at) || at < record.retiredAt) return [];
      const elapsed = at - record.retiredAt;
      if (elapsed % periodMs !== 0) return [];
      return [
        {
          residentId: record.residentId,
          scheduleId: record.pensionScheduleId,
          dueAt: at,
          amount: policy.amountPerPeriod,
        },
      ];
    },
  };
}
