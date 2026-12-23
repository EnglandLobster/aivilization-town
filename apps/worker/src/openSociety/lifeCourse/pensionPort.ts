/**
 * The pension trigger port under `life-course-v2` (RFC §4 D8/D16, §7 Track V).
 *
 * Retirement is Track P's fact; *paying* the pension is Track V's boundary-transfer schedule. This
 * module is only the seam: it says which schedule a retirement record names and when its first
 * transfer is due, and it never mints, moves or estimates money. A real binding in Track V's BoP
 * transfer scheduler reads these facts and posts the payment.
 */
import type { RetirementRecord } from '@aivilization/society';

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
