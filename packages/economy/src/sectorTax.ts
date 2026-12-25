import { createMoneyTransfer, economicAccount, type AccountingTransaction } from './accounting';

/**
 * Unified sector-tax and subsidy schedule.
 *
 * A negative rate is a bounded subsidy paid out of the treasury; positive rates collect into it. All transfers are balanced domestic transfers (`AGENTS.md` §5).
 */

export const SECTOR_TAX_VERSION = 'sector-tax' as const;
export type SectorTaxVersion = typeof SECTOR_TAX_VERSION;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** One classified rate; a negative one is a subsidy. */
export type SectorTaxItem = {
  readonly industryTag: string;
  /** Fraction of the tax base; `[-1, 1]`. Negative is a bounded subsidy. */
  readonly rate: number;
  readonly threshold: number;
};

/** The unified sector-tax/subsidy schedule. */
export type SectorTaxSchedule = {
  readonly version: SectorTaxVersion;
  readonly items: readonly SectorTaxItem[];
};

export function assertSectorTaxItem(item: SectorTaxItem): void {
  if (!isRecord(item)) throw new Error('invalid-sector-tax:item');
  if (!isName(item.industryTag)) throw new Error('invalid-sector-tax:industry-tag');
  if (
    typeof item.rate !== 'number' ||
    !Number.isFinite(item.rate) ||
    item.rate < -1 ||
    item.rate > 1
  )
    throw new Error(`invalid-sector-tax:rate:${item.industryTag}`);
  if (typeof item.threshold !== 'number' || !Number.isFinite(item.threshold) || item.threshold < 0)
    throw new Error(`invalid-sector-tax:threshold:${item.industryTag}`);
}

export function assertSectorTaxSchedule(schedule: SectorTaxSchedule): void {
  if (!isRecord(schedule)) throw new Error('invalid-sector-tax:shape');
  if (schedule.version !== SECTOR_TAX_VERSION)
    throw new Error(`invalid-sector-tax:version:${String(schedule.version)}`);
  if (!isArrayOf<SectorTaxItem>(schedule.items) || schedule.items.length === 0)
    throw new Error('invalid-sector-tax:items');
  const tags = new Set<string>();
  for (const item of schedule.items) {
    assertSectorTaxItem(item);
    if (tags.has(item.industryTag))
      throw new Error(`invalid-sector-tax:duplicate:${item.industryTag}`);
    tags.add(item.industryTag);
  }
}

export function sectorTaxLineForTag(
  schedule: SectorTaxSchedule,
  industryTag: string,
): SectorTaxItem | undefined {
  return schedule.items.find((item) => item.industryTag === industryTag);
}

/** Positive tax due for one line, in whole cents; zero/negative rates collect no tax (subsidies use `assessSectorSubsidy`). */
export function sectorTaxDue(item: SectorTaxItem, base: number): number {
  if (item.rate <= 0 || base <= item.threshold) return 0;
  return Math.round((base - item.threshold) * item.rate);
}

export type SectorTaxSubjectKind = 'process' | 'good';

export type SectorTaxSubject = {
  readonly kind: SectorTaxSubjectKind;
  readonly id: string;
  readonly industryTag: string;
  readonly base: number;
};

export type SectorTaxPayer =
  | { readonly kind: 'agent'; readonly id: string }
  | { readonly kind: 'enterprise'; readonly id: string };

export type SectorTaxAssessment = {
  readonly version: SectorTaxVersion;
  readonly subjectKind: SectorTaxSubjectKind;
  readonly subjectId: string;
  readonly industryTag: string;
  readonly base: number;
  readonly threshold: number;
  readonly rate: number;
  readonly amount: number;
};

export type SectorTaxDecision =
  | { readonly status: 'accepted'; readonly assessment: SectorTaxAssessment }
  | { readonly status: 'rejected'; readonly reason: string };

export function assessSectorTax(input: {
  readonly schedule: SectorTaxSchedule;
  readonly subject: SectorTaxSubject;
}): SectorTaxDecision {
  if (!Number.isFinite(input.subject.base) || input.subject.base < 0)
    return { status: 'rejected', reason: 'sector-tax:negative-base' };
  if (input.subject.industryTag.trim() === '')
    return { status: 'rejected', reason: 'sector-tax:missing-tag' };
  const line = sectorTaxLineForTag(input.schedule, input.subject.industryTag);
  if (line === undefined || line.rate <= 0)
    return {
      status: 'accepted',
      assessment: {
        version: SECTOR_TAX_VERSION,
        subjectKind: input.subject.kind,
        subjectId: input.subject.id,
        industryTag: input.subject.industryTag,
        base: input.subject.base,
        threshold: line?.threshold ?? 0,
        rate: line?.rate ?? 0,
        amount: 0,
      },
    };
  return {
    status: 'accepted',
    assessment: {
      version: SECTOR_TAX_VERSION,
      subjectKind: input.subject.kind,
      subjectId: input.subject.id,
      industryTag: input.subject.industryTag,
      base: input.subject.base,
      threshold: line.threshold,
      rate: line.rate,
      amount: sectorTaxDue(line, input.subject.base),
    },
  };
}
