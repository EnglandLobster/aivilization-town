/**
 * `transfer-schedule` / pension mechanism (Track V, RFC §4 D10/D16).
 *
 * Retirement is Track P's fact; paying the pension is this module. The definition names a schedule
 * id; the schedule fixes a period and an amount per insurance class and age band. Computation is a
 * pure function of `(schedule, retiredAt, at, ageDays, insuranceClass)` so a replay pays exactly the
 * same benefit. The posting is a boundary transfer: the money comes from the outside pension fund,
 * never from the town treasury and never from a mint (AGENTS.md §5).
 */
import { createMoneyTransfer, economicAccount, type AccountingTransaction } from './accounting';

export const PENSION_SCHEDULE_VERSION = 'pension-schedule-v1' as const;
export type PensionScheduleVersion = typeof PENSION_SCHEDULE_VERSION;

/** One cohort: an insurance class, the age it starts at, its period and its age bonus. */
export type PensionCohort = {
  readonly cohortId: string;
  readonly insuranceClass: string;
  readonly minimumAgeDays: number;
  readonly periodDays: number;
  readonly baseAmount: number;
  /** Whole years past `minimumAgeDays` add this much per year. */
  readonly ageBonusPerYear: number;
  readonly maximumAgeBonus: number;
};

export type PensionSchedule = {
  readonly version: PensionScheduleVersion;
  readonly scheduleId: string;
  readonly currency: string;
  readonly cohorts: readonly PensionCohort[];
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isDay = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Throws `invalid-pension-schedule:<detail>`. */
export function assertPensionSchedule(schedule: PensionSchedule): void {
  if (schedule === null || typeof schedule !== 'object' || Array.isArray(schedule))
    throw new Error('invalid-pension-schedule:shape');
  if (schedule.version !== PENSION_SCHEDULE_VERSION)
    throw new Error(`invalid-pension-schedule:version:${String(schedule.version)}`);
  if (!isName(schedule.scheduleId)) throw new Error('invalid-pension-schedule:id');
  if (!isName(schedule.currency)) throw new Error('invalid-pension-schedule:currency');
  const cohorts: readonly PensionCohort[] = schedule.cohorts;
  if (!Array.isArray(cohorts) || cohorts.length === 0)
    throw new Error('invalid-pension-schedule:cohorts');
  const ids = new Set<string>();
  for (const cohort of schedule.cohorts) {
    if (cohort === null || typeof cohort !== 'object')
      throw new Error('invalid-pension-schedule:cohort');
    if (!isName(cohort.cohortId) || ids.has(cohort.cohortId))
      throw new Error(`invalid-pension-schedule:cohort:${String(cohort.cohortId)}`);
    ids.add(cohort.cohortId);
    if (!isName(cohort.insuranceClass))
      throw new Error(`invalid-pension-schedule:class:${cohort.cohortId}`);
    if (!isDay(cohort.minimumAgeDays) || !isDay(cohort.periodDays) || cohort.periodDays === 0)
      throw new Error(`invalid-pension-schedule:window:${cohort.cohortId}`);
    if (!isAmount(cohort.baseAmount) || !isAmount(cohort.ageBonusPerYear))
      throw new Error(`invalid-pension-schedule:amount:${cohort.cohortId}`);
    if (!isAmount(cohort.maximumAgeBonus))
      throw new Error(`invalid-pension-schedule:bonus:${cohort.cohortId}`);
  }
}

/** The most specific cohort for a class and age (highest qualifying minimum age), if any. */
export function pensionCohortFor(input: {
  readonly schedule: PensionSchedule;
  readonly insuranceClass: string;
  readonly ageDays: number;
}): PensionCohort | undefined {
  if (!isName(input.insuranceClass) || !Number.isFinite(input.ageDays) || input.ageDays < 0)
    return undefined;
  let chosen: PensionCohort | undefined;
  for (const cohort of input.schedule.cohorts) {
    if (cohort.insuranceClass !== input.insuranceClass) continue;
    if (input.ageDays < cohort.minimumAgeDays) continue;
    if (chosen === undefined || cohort.minimumAgeDays > chosen.minimumAgeDays) chosen = cohort;
  }
  return chosen;
}

/** The benefit one period pays under a cohort at an age, age bonus capped. */
export function pensionBenefitAmount(cohort: PensionCohort, ageDays: number): number {
  if (!Number.isFinite(ageDays) || ageDays < cohort.minimumAgeDays) return 0;
  const years = Math.floor((ageDays - cohort.minimumAgeDays) / 365);
  const bonus = Math.min(cohort.maximumAgeBonus, years * cohort.ageBonusPerYear);
  return cohort.baseAmount + bonus;
}

export type PensionTransferDecision =
  | {
      readonly accepted: true;
      readonly scheduleId: string;
      readonly residentId: string;
      readonly cohortId: string;
      readonly period: string;
      readonly amount: number;
      readonly dueAt: number;
      readonly transaction: AccountingTransaction;
    }
  | { readonly accepted: false; readonly reason: string };

/** The stable period key of a pension schedule: `pension-v2:0`, `pension-v2:1`, ... */
export function pensionPeriod(scheduleId: string, periodIndex: number): string {
  return `${scheduleId}:${periodIndex}`;
}

/**
 * Decide the benefit due exactly at `at`. A period boundary is the retirement instant and every
 * whole period after it; a partial period is not paid early. Amounts are whole cents.
 */
export function decidePensionTransfer(input: {
  readonly schedule: PensionSchedule;
  readonly scheduleId: string;
  readonly residentId: string;
  readonly insuranceClass: string;
  readonly ageDays: number;
  readonly retiredAt: number;
  readonly at: number;
}): PensionTransferDecision {
  assertPensionSchedule(input.schedule);
  if (!isName(input.scheduleId) || !isName(input.residentId))
    return { accepted: false, reason: 'pension-party' };
  if (input.scheduleId !== input.schedule.scheduleId)
    return { accepted: false, reason: 'pension-schedule-mismatch' };
  if (!Number.isSafeInteger(input.at) || input.at < input.retiredAt)
    return { accepted: false, reason: 'pension-not-due' };
  const cohort = pensionCohortFor({
    schedule: input.schedule,
    insuranceClass: input.insuranceClass,
    ageDays: input.ageDays,
  });
  if (cohort === undefined) return { accepted: false, reason: 'pension-no-cohort' };
  const periodMs = cohort.periodDays * 86_400_000;
  const elapsed = input.at - input.retiredAt;
  if (elapsed % periodMs !== 0) return { accepted: false, reason: 'pension-not-due' };
  const amount = pensionBenefitAmount(cohort, input.ageDays);
  if (!(amount > 0)) return { accepted: false, reason: 'pension-zero-benefit' };
  const periodIndex = elapsed / periodMs;
  const transaction = createMoneyTransfer({
    transactionId: `pension:${input.scheduleId}:${input.residentId}:${periodIndex}`,
    reason: 'pension-transfer',
    from: economicAccount('external', 'pension-fund'),
    to: economicAccount('agent', input.residentId),
    amount,
  });
  return {
    accepted: true,
    scheduleId: input.scheduleId,
    residentId: input.residentId,
    cohortId: cohort.cohortId,
    period: pensionPeriod(input.scheduleId, periodIndex),
    amount,
    dueAt: input.at,
    transaction,
  };
}

/** The schedule the county-v2 definition names as `pension-v2` (whole cents, `money-cents-v1`). */
export const DEFAULT_PENSION_SCHEDULE: PensionSchedule = {
  version: PENSION_SCHEDULE_VERSION,
  scheduleId: 'pension-v2',
  currency: 'credits',
  cohorts: [
    {
      cohortId: 'pension-v2-standard',
      insuranceClass: 'standard',
      minimumAgeDays: 21_900,
      periodDays: 30,
      baseAmount: 12_000,
      ageBonusPerYear: 200,
      maximumAgeBonus: 4_000,
    },
    {
      cohortId: 'pension-v2-farm',
      insuranceClass: 'farm',
      minimumAgeDays: 21_900,
      periodDays: 30,
      baseAmount: 10_000,
      ageBonusPerYear: 300,
      maximumAgeBonus: 6_000,
    },
  ],
};
