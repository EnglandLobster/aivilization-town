/**
 * The real pension schedule port (Track V, RFC §4 D16, §7 Track V).
 *
 * Track P's `PensionSchedulePort` answered "which schedule and when is the first transfer due" but
 * never paid. This is the real binding: it reads the definition's age/insurance-class schedule and
 * returns the exact benefits due at an instant. Paying them is the world handler's job
 * (`planPensionTransfer`), so this module still moves no money.
 */
import {
  DEFAULT_PENSION_SCHEDULE,
  pensionBenefitAmount,
  pensionCohortFor,
  type PensionSchedule,
} from '@aivilization/economy';
import type { RetirementRecord } from '@aivilization/society';
import type { PensionSchedulePort, PensionTransfer } from '../lifeCourseV2/pensionPort';

export type DefinitionPensionPortOptions = {
  readonly schedule?: PensionSchedule;
  /** The insured class a resident belongs to; the county-v2 definition defaults to `standard`. */
  readonly insuranceClass?: string;
};

/** A deterministic schedule trigger backed by the definition's pension schedule data. */
export function createDefinitionPensionPort(
  options: DefinitionPensionPortOptions = {},
): PensionSchedulePort {
  const schedule = options.schedule ?? DEFAULT_PENSION_SCHEDULE;
  const insuranceClass = options.insuranceClass ?? 'standard';
  return {
    scheduleIdFor: (record: RetirementRecord) => record.pensionScheduleId,
    dueTransfers: (record: RetirementRecord, at: number): readonly PensionTransfer[] => {
      if (record.pensionScheduleId !== schedule.scheduleId) return [];
      if (!Number.isSafeInteger(at) || at < record.retiredAt) return [];
      const cohort = pensionCohortFor({
        schedule,
        insuranceClass,
        ageDays: record.ageDays,
      });
      if (cohort === undefined) return [];
      const periodMs = cohort.periodDays * 86_400_000;
      if ((at - record.retiredAt) % periodMs !== 0) return [];
      const amount = pensionBenefitAmount(cohort, record.ageDays);
      if (!(amount > 0)) return [];
      return [
        {
          residentId: record.residentId,
          scheduleId: record.pensionScheduleId,
          dueAt: at,
          amount,
        },
      ];
    },
  };
}
