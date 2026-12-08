/**
 * `sector-tax-v1` contract (W1.1): an industry tag maps to a rate and a threshold. Only collection
 * is in W1; negative rates and subsidies are refused (RFC §4 D13). The rate is a public parameter a
 * town may change; the closed set and the non-negative check stay here.
 *
 * Contract only: the tax base and the collection handler belong to a later track.
 */

export const SECTOR_TAX_VERSION = 'sector-tax-v1' as const;
export type SectorTaxVersion = typeof SECTOR_TAX_VERSION;

/** One tax line: an industry tag, a rate in basis points, and an exempt threshold. */
export type SectorTaxItem = {
  readonly industryTag: string;
  /** Rate in basis points: 100 = 1%. Non-negative in W1. */
  readonly rateBps: number;
  /** Amount below which no tax is due. */
  readonly threshold: number;
};

export type SectorTaxSchedule = {
  readonly version: SectorTaxVersion;
  readonly currency: string;
  readonly items: readonly SectorTaxItem[];
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

/** Throws `invalid-sector-tax:<detail>`; a negative rate is specifically refused. */
export function assertSectorTaxItem(item: SectorTaxItem): void {
  if (!isRecord(item)) throw new Error('invalid-sector-tax:shape');
  if (!isName(item.industryTag)) throw new Error('invalid-sector-tax:tag');
  if (!Number.isSafeInteger(item.rateBps) || item.rateBps < 0)
    throw new Error('invalid-sector-tax:negative-rate');
  if (item.rateBps > 10_000) throw new Error('invalid-sector-tax:rate-range');
  if (typeof item.threshold !== 'number' || !Number.isFinite(item.threshold) || item.threshold < 0)
    throw new Error('invalid-sector-tax:threshold');
}

/** Throws `invalid-sector-taxes:<detail>`. */
export function assertSectorTaxSchedule(schedule: SectorTaxSchedule): void {
  if (!isRecord(schedule)) throw new Error('invalid-sector-taxes:shape');
  if (schedule.version !== SECTOR_TAX_VERSION)
    throw new Error(`invalid-sector-taxes:version:${String(schedule.version)}`);
  if (!isName(schedule.currency)) throw new Error('invalid-sector-taxes:currency');
  if (!isArrayOf<SectorTaxItem>(schedule.items)) throw new Error('invalid-sector-taxes:items');
  const tags = new Set<string>();
  for (const item of schedule.items) {
    try {
      assertSectorTaxItem(item);
    } catch (error) {
      throw new Error(
        `invalid-sector-taxes:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (tags.has(item.industryTag))
      throw new Error(`invalid-sector-taxes:duplicate-tag:${item.industryTag}`);
    tags.add(item.industryTag);
  }
}

/** The tax due on `base` under one line, or zero at or below the threshold. */
export function sectorTaxDue(item: SectorTaxItem, base: number): number {
  if (base <= item.threshold) return 0;
  return ((base - item.threshold) * item.rateBps) / 10_000;
}
