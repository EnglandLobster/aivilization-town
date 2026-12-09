/**
 * `sector-tax-v2` contract (W2a.1): the classification schedule gains a bounded negative rate (a
 * subsidy) that may only be paid from a named budget account with a balance (RFC §4 D13).
 *
 * Shape only. Assessment, budget checks, public notice, self-dealing guards and revocation stay in
 * `governance`/`world` with Track V.
 */

export const SECTOR_TAX_V2_VERSION = 'sector-tax-v2' as const;
export type SectorTaxV2Version = typeof SECTOR_TAX_V2_VERSION;

/** One classified rate. A negative rate is a subsidy and must name the budget account it draws on. */
export type SectorTaxItemV2 = {
  readonly industryTag: string;
  /** Fraction of the tax base; `[-1, 1]`. Negative is a bounded subsidy. */
  readonly rate: number;
  /** The definition threshold below which no tax is owed (same meaning as v1). */
  readonly threshold: number;
  /** Required when `rate < 0`: the budget account that pays it. */
  readonly budgetAccountId?: string;
};

/** The whole classification schedule. */
export type SectorTaxScheduleV2 = {
  readonly version: SectorTaxV2Version;
  readonly items: readonly SectorTaxItemV2[];
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-sector-tax-v2:<detail>`. */
export function assertSectorTaxScheduleV2(schedule: SectorTaxScheduleV2): void {
  if (!isRecord(schedule)) throw new Error('invalid-sector-tax-v2:shape');
  if (schedule.version !== SECTOR_TAX_V2_VERSION)
    throw new Error(`invalid-sector-tax-v2:version:${String(schedule.version)}`);
  if (!isArrayOf(schedule.items) || schedule.items.length === 0)
    throw new Error('invalid-sector-tax-v2:items');
  const tags = new Set<string>();
  for (const item of schedule.items) {
    if (!isRecord(item)) throw new Error('invalid-sector-tax-v2:item');
    if (!isName(item.industryTag)) throw new Error('invalid-sector-tax-v2:industry-tag');
    if (tags.has(item.industryTag))
      throw new Error(`invalid-sector-tax-v2:duplicate:${item.industryTag}`);
    tags.add(item.industryTag);
    if (
      typeof item.rate !== 'number' ||
      !Number.isFinite(item.rate) ||
      item.rate < -1 ||
      item.rate > 1
    )
      throw new Error(`invalid-sector-tax-v2:rate:${item.industryTag}`);
    if (
      typeof item.threshold !== 'number' ||
      !Number.isFinite(item.threshold) ||
      item.threshold < 0
    )
      throw new Error(`invalid-sector-tax-v2:threshold:${item.industryTag}`);
    if (item.rate < 0 && !isName(item.budgetAccountId))
      throw new Error(`invalid-sector-tax-v2:subsidy-without-budget:${item.industryTag}`);
    if (item.budgetAccountId !== undefined && !isName(item.budgetAccountId))
      throw new Error(`invalid-sector-tax-v2:budget:${item.industryTag}`);
  }
}

/** True when the schedule names at least one negative rate (a subsidy). */
export function scheduleHasSubsidy(schedule: SectorTaxScheduleV2): boolean {
  return schedule.items.some((item) => item.rate < 0);
}
