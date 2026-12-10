/**
 * `public-statistics-v1`: the frozen publication contract (RFC W2b §4 D3).
 *
 * A publication is a fact about a method: a method id and version, a monthly period, the
 * definition's lag, an immutable revision, five sectors under two statements and a fixed price
 * basket. Suppression is part of the contract (a cell below `thresholdK` is hidden; a lone
 * suppressed cell in a row also hides the next smallest so a difference cannot restore it).
 *
 * This module is types, version constants and structural validators only. The accumulator and
 * the monthly checkpoint arrive with Track S1. The statistics module may not import the observer
 * side (AGENTS.md §3; enforced by `eslint.config.js`).
 */

export const PUBLIC_STATISTICS_VERSION = 'public-statistics-v1' as const;
export type PublicStatisticsVersion = typeof PUBLIC_STATISTICS_VERSION;

/** The five institutional sectors every statement covers. */
export const STATISTICS_SECTORS = [
  'households',
  'nonfinancial-corporations',
  'financial-corporations',
  'government',
  'rest-of-world',
] as const;
export type StatisticsSector = (typeof STATISTICS_SECTORS)[number];

/** The two books: real transactions and financial transactions. */
export const STATISTICS_STATEMENTS = ['real', 'financial'] as const;
export type StatisticsStatement = (typeof STATISTICS_STATEMENTS)[number];

/** Small-count suppression: a cell below the threshold is hidden, with a second cell if alone. */
export type StatisticsSuppressionRule = {
  readonly version: typeof PUBLIC_STATISTICS_VERSION;
  readonly thresholdK: number;
  readonly secondarySuppression: boolean;
};

/** One cell of a statement row; an absent value is a suppressed cell. */
export type StatisticsCell = {
  readonly accountId: string;
  readonly amount: number;
  readonly suppressed: boolean;
  /** Optional flow count behind the cell; suppression is decided on it (additive W2b field). */
  readonly count?: number;
};

/** One sector's two-book row. Net lending must equal financial net investment in every period. */
export type StatisticsStatementRow = {
  readonly sector: StatisticsSector;
  readonly statement: StatisticsStatement;
  readonly netLending: number;
  readonly netFinancialInvestment: number;
  readonly cells: readonly StatisticsCell[];
};

/** A fixed basket of commodities and weights, reused by the W2a price index code. */
export type StatisticsPriceBasket = {
  readonly version: typeof PUBLIC_STATISTICS_VERSION;
  readonly basePeriod: string;
  readonly items: readonly {
    readonly commodity: string;
    readonly weight: number;
  }[];
};

/** The definition clause that names the method, cadence, lag and basket. */
export type PublicStatisticsTerms = {
  readonly version: typeof PUBLIC_STATISTICS_VERSION;
  readonly methodId: string;
  readonly methodVersion: string;
  readonly periodDays: number;
  readonly lagDays: number;
  readonly suppression: StatisticsSuppressionRule;
  readonly priceBasket: StatisticsPriceBasket;
};

/** One immutable release. A revision is a new release, never an edit of this one. */
export type StatisticsPublication = {
  readonly version: typeof PUBLIC_STATISTICS_VERSION;
  readonly releaseId: string;
  readonly methodId: string;
  readonly methodVersion: string;
  readonly period: string;
  readonly publishedAt: number;
  readonly lagDays: number;
  readonly revision: number;
  readonly priceIndex: number;
  readonly rows: readonly StatisticsStatementRow[];
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !isArrayOf(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

function assertBasket(basket: StatisticsPriceBasket): void {
  if (!isName(basket.basePeriod)) throw new Error('basket-base-period');
  if (!isArrayOf(basket.items) || basket.items.length === 0) throw new Error('basket-items');
  const seen = new Set<string>();
  for (const [index, item] of basket.items.entries()) {
    if (!isName(item.commodity)) throw new Error(`basket-commodity:${index}`);
    if (seen.has(item.commodity)) throw new Error(`duplicate-basket-commodity:${item.commodity}`);
    seen.add(item.commodity);
    if (typeof item.weight !== 'number' || !Number.isFinite(item.weight) || item.weight <= 0)
      throw new Error(`basket-weight:${index}`);
  }
}

/** Throws `invalid-public-statistics-terms:<detail>`. */
export function assertPublicStatisticsTerms(terms: PublicStatisticsTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-public-statistics-terms:shape');
  if (terms.version !== PUBLIC_STATISTICS_VERSION)
    throw new Error('invalid-public-statistics-terms:version');
  if (!isName(terms.methodId)) throw new Error('invalid-public-statistics-terms:method');
  if (!isName(terms.methodVersion))
    throw new Error('invalid-public-statistics-terms:method-version');
  if (!Number.isSafeInteger(terms.periodDays) || terms.periodDays <= 0)
    throw new Error('invalid-public-statistics-terms:period');
  if (!Number.isSafeInteger(terms.lagDays) || terms.lagDays < 0)
    throw new Error('invalid-public-statistics-terms:lag');
  if (terms.suppression.version !== PUBLIC_STATISTICS_VERSION)
    throw new Error('invalid-public-statistics-terms:suppression-version');
  if (!Number.isSafeInteger(terms.suppression.thresholdK) || terms.suppression.thresholdK < 1)
    throw new Error('invalid-public-statistics-terms:threshold');
  try {
    assertBasket(terms.priceBasket);
  } catch (error) {
    throw new Error(
      `invalid-public-statistics-terms:${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** Throws `invalid-statistics-publication:<detail>`. */
export function assertStatisticsPublication(publication: StatisticsPublication): void {
  if (!isRecord(publication)) throw new Error('invalid-statistics-publication:shape');
  if (publication.version !== PUBLIC_STATISTICS_VERSION)
    throw new Error('invalid-statistics-publication:version');
  for (const [field, value] of [
    ['release', publication.releaseId],
    ['method', publication.methodId],
    ['method-version', publication.methodVersion],
    ['period', publication.period],
  ] as const)
    if (!isName(value)) throw new Error(`invalid-statistics-publication:${field}`);
  if (!isTime(publication.publishedAt))
    throw new Error('invalid-statistics-publication:published-at');
  if (!Number.isSafeInteger(publication.lagDays) || publication.lagDays < 0)
    throw new Error('invalid-statistics-publication:lag');
  if (!Number.isSafeInteger(publication.revision) || publication.revision < 1)
    throw new Error('invalid-statistics-publication:revision');
  if (
    typeof publication.priceIndex !== 'number' ||
    !Number.isFinite(publication.priceIndex) ||
    publication.priceIndex < 0
  )
    throw new Error('invalid-statistics-publication:price-index');
  if (!isArrayOf(publication.rows) || publication.rows.length !== 10)
    throw new Error('invalid-statistics-publication:rows');
  const seen = new Set<string>();
  for (const row of publication.rows) {
    if (!(STATISTICS_SECTORS as readonly string[]).includes(row.sector))
      throw new Error(`invalid-statistics-publication:sector:${String(row.sector)}`);
    if (!(STATISTICS_STATEMENTS as readonly string[]).includes(row.statement))
      throw new Error(`invalid-statistics-publication:statement:${String(row.statement)}`);
    const key = `${row.sector}/${row.statement}`;
    if (seen.has(key)) throw new Error(`invalid-statistics-publication:duplicate:${key}`);
    seen.add(key);
    if (!isAmount(row.netLending) || !isAmount(row.netFinancialInvestment))
      throw new Error(`invalid-statistics-publication:row:${key}`);
    for (const cell of row.cells) {
      if (!isName(cell.accountId)) throw new Error(`invalid-statistics-publication:cell:${key}`);
      if (!isAmount(cell.amount))
        throw new Error(`invalid-statistics-publication:cell-amount:${key}`);
      if (typeof cell.suppressed !== 'boolean')
        throw new Error(`invalid-statistics-publication:cell-flag:${key}`);
      if (
        cell.count !== undefined &&
        (typeof cell.count !== 'number' || !Number.isSafeInteger(cell.count) || cell.count < 0)
      )
        throw new Error(`invalid-statistics-publication:cell-count:${key}`);
    }
  }
}

/** Runtime defence keeps a typed array typed: `Array.isArray` alone widens to `any[]`. */
function isArrayOf<T>(value: readonly T[]): value is readonly T[];
function isArrayOf(value: unknown): value is readonly unknown[];
function isArrayOf(value: unknown): boolean {
  return Array.isArray(value);
}
