/**
 * `public-statistics-v1` publication and read (Track S1, RFC W2b §4 D3).
 *
 * A release is immutable: it names a method, a period, a lag and a revision. A correction is a new
 * release with the next revision, never an edit. Small cells are suppressed on their flow count and
 * a lone suppressed cell is joined by its next-smallest neighbour, so a difference cannot restore
 * the hidden number.
 *
 * The read side answers one cell (or a row total) from the newest revision of one period. It is a
 * pure fold over the town's own published facts; the statistics module never imports the observer
 * side.
 */
import {
  assertStatisticsPublication,
  type PublicStatisticsTerms,
  type StatisticsCell,
  type StatisticsPriceBasket,
  type StatisticsPublication,
  type StatisticsStatementRow,
  type StatisticsSuppressionRule,
} from './publicStatistics';

export type StatisticsPricePoint = {
  readonly commodity: string;
  readonly basePrice: number;
  readonly currentPrice: number;
};

export type StatisticsReleaseBook = {
  readonly releases: Readonly<Record<string, StatisticsPublication>>;
  /** `${methodId}/${period}/${revision}` → release id, so a revision can never overwrite. */
  readonly revisions: Readonly<Record<string, string>>;
};

export function emptyStatisticsReleaseBook(): StatisticsReleaseBook {
  return { releases: {}, revisions: {} };
}

const EPSILON = 1e-9;
const revisionKey = (methodId: string, period: string, revision: number): string =>
  `${methodId}/${period}/${revision}`;

/**
 * The fixed-basket price index: the weight-weighted mean of each commodity's price ratio. The
 * basket and the base period come from the definition, so the index is a method, not a snapshot.
 */
export function basketPriceIndex(
  basket: StatisticsPriceBasket,
  prices: readonly StatisticsPricePoint[],
): number {
  if (basket.items.length === 0) throw new Error('invalid-price-index:empty-basket');
  const byCommodity = new Map(prices.map((point) => [point.commodity, point]));
  let weighted = 0;
  let weights = 0;
  for (const item of basket.items) {
    const point = byCommodity.get(item.commodity);
    if (point === undefined) throw new Error(`invalid-price-index:missing:${item.commodity}`);
    if (!(point.basePrice > 0) || !(point.currentPrice >= 0))
      throw new Error(`invalid-price-index:price:${item.commodity}`);
    weighted += item.weight * (point.currentPrice / point.basePrice);
    weights += item.weight;
  }
  if (weights <= 0) throw new Error('invalid-price-index:weights');
  return weighted / weights;
}

/** Suppresses one row on its flow counts; the hidden amount is published as zero, never rounded. */
export function suppressCells(
  cells: readonly StatisticsCell[],
  rule: StatisticsSuppressionRule,
): readonly StatisticsCell[] {
  if (!Number.isSafeInteger(rule.thresholdK) || rule.thresholdK < 1)
    throw new Error('invalid-suppression:threshold');
  const suppressed = new Set<string>();
  for (const cell of cells) {
    const count = cell.count ?? 0;
    if (count < rule.thresholdK) suppressed.add(cell.accountId);
  }
  if (suppressed.size === 1 && rule.secondarySuppression) {
    const candidates = cells
      .filter((cell) => !suppressed.has(cell.accountId))
      .sort((left, right) => {
        const leftCount = left.count ?? 0;
        const rightCount = right.count ?? 0;
        if (leftCount !== rightCount) return leftCount - rightCount;
        return left.accountId < right.accountId ? -1 : left.accountId > right.accountId ? 1 : 0;
      });
    const secondary = candidates[0];
    if (secondary !== undefined) suppressed.add(secondary.accountId);
  }
  return cells.map((cell) =>
    suppressed.has(cell.accountId)
      ? { accountId: cell.accountId, amount: 0, suppressed: true, count: 0 }
      : cell,
  );
}

/**
 * The per-period statistical identity: every sector's net lending equals its net financial
 * investment and equals the sum of its cells; each statement sums to zero across the closed five
 * sectors. A doctored row is a defect, never a rounding question.
 */
export function assertStatisticsIdentity(publication: StatisticsPublication): void {
  assertStatisticsPublication(publication);
  const byStatement = new Map<string, number>();
  for (const row of publication.rows) {
    if (Math.abs(row.netLending - row.netFinancialInvestment) > EPSILON)
      throw new Error(`invalid-statistics-identity:row:${row.statement}/${row.sector}`);
    const cellTotal = row.cells.reduce((sum, cell) => sum + cell.amount, 0);
    if (
      !row.cells.some((cell) => cell.suppressed) &&
      Math.abs(cellTotal - row.netLending) > EPSILON
    )
      throw new Error(`invalid-statistics-identity:cells:${row.statement}/${row.sector}`);
    byStatement.set(row.statement, (byStatement.get(row.statement) ?? 0) + row.netLending);
  }
  for (const [statement, total] of byStatement)
    if (Math.abs(total) > EPSILON)
      throw new Error(`invalid-statistics-identity:total:${statement}`);
}

export type BuildPublicationInput = {
  readonly terms: PublicStatisticsTerms;
  readonly releaseId: string;
  readonly period: string;
  readonly publishedAt: number;
  readonly revision: number;
  readonly rows: readonly StatisticsStatementRow[];
  readonly prices: readonly StatisticsPricePoint[];
};

/** Builds one immutable release: suppression first, then the basket index and the identity check. */
export function buildStatisticsPublication(input: BuildPublicationInput): StatisticsPublication {
  if (!Number.isSafeInteger(input.revision) || input.revision < 1)
    throw new Error('invalid-statistics-publication:revision');
  const rows = input.rows.map((row) => {
    const cells = suppressCells(row.cells, input.terms.suppression);
    return { ...row, cells };
  });
  const publication: StatisticsPublication = {
    version: 'public-statistics-v1',
    releaseId: input.releaseId,
    methodId: input.terms.methodId,
    methodVersion: input.terms.methodVersion,
    period: input.period,
    publishedAt: input.publishedAt,
    lagDays: input.terms.lagDays,
    revision: input.revision,
    priceIndex: basketPriceIndex(input.terms.priceBasket, input.prices),
    rows,
  };
  assertStatisticsIdentity(publication);
  return publication;
}

/** True when the lag has elapsed: the publication may be made at or after this instant. */
export function statisticsDueAt(input: {
  readonly terms: PublicStatisticsTerms;
  readonly periodStart: number;
}): number {
  return input.periodStart + (input.terms.periodDays + input.terms.lagDays) * 86_400_000;
}

/** Appends one release. A duplicate id, key or out-of-order revision is refused. */
export function appendPublication(
  book: StatisticsReleaseBook,
  publication: StatisticsPublication,
): StatisticsReleaseBook {
  assertStatisticsIdentity(publication);
  if (book.releases[publication.releaseId] !== undefined)
    throw new Error(`invalid-statistics-release:duplicate:${publication.releaseId}`);
  const key = revisionKey(publication.methodId, publication.period, publication.revision);
  if (book.revisions[key] !== undefined)
    throw new Error(`invalid-statistics-release:revision-exists:${key}`);
  const priorRevision = publication.revision - 1;
  if (
    priorRevision >= 1 &&
    book.revisions[revisionKey(publication.methodId, publication.period, priorRevision)] ===
      undefined
  )
    throw new Error(`invalid-statistics-release:revision-gap:${key}`);
  return {
    releases: { ...book.releases, [publication.releaseId]: publication },
    revisions: { ...book.revisions, [key]: publication.releaseId },
  };
}

/** The newest revision of one method and period, or `undefined` before anything is published. */
export function latestPublication(
  book: StatisticsReleaseBook,
  methodId: string,
  period: string,
): StatisticsPublication | undefined {
  let latest: StatisticsPublication | undefined;
  for (const publication of Object.values(book.releases)) {
    if (publication.methodId !== methodId || publication.period !== period) continue;
    if (latest === undefined || publication.revision > latest.revision) latest = publication;
  }
  return latest;
}

export type StatisticsCellRequest = {
  readonly seriesId: string;
  readonly period: string;
  readonly cellId?: string;
};

export type StatisticsCellReading = {
  readonly available: boolean;
  readonly suppressed: boolean;
  readonly value?: number;
};

/** `seriesId` is `${statement}:${sector}`, e.g. `real:households`. */
export function statisticsSeriesId(statement: 'real' | 'financial', sector: string): string {
  return `${statement}:${sector}`;
}

/**
 * Reads one cell (or the row total when `cellId` is absent) from the newest revision. A suppressed
 * cell is available but carries no value; an unpublished period is unavailable.
 */
export function readStatisticsCell(
  book: StatisticsReleaseBook,
  methodId: string,
  request: StatisticsCellRequest,
): StatisticsCellReading {
  const [statement, sector] = request.seriesId.split(':');
  if (statement === undefined || sector === undefined)
    return { available: false, suppressed: false };
  const publication = latestPublication(book, methodId, request.period);
  if (publication === undefined) return { available: false, suppressed: false };
  const row = publication.rows.find(
    (entry) => entry.statement === statement && entry.sector === sector,
  );
  if (row === undefined) return { available: false, suppressed: false };
  if (request.cellId === undefined)
    return { available: true, suppressed: false, value: row.netLending };
  const cell = row.cells.find((entry) => entry.accountId === request.cellId);
  if (cell === undefined) return { available: false, suppressed: false };
  return cell.suppressed
    ? { available: true, suppressed: true }
    : { available: true, suppressed: false, value: cell.amount };
}
