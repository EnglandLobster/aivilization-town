/**
 * `public-statistics-v1` accumulator (Track S1, RFC W2b §4 D3).
 *
 * The accumulator is a pure fold over committed facts. Each committed flow is a real transaction
 * between two institutional sectors and is booked identically into the real and the financial
 * statement, so every sector's net lending equals its net financial investment by construction and
 * the statistical discrepancy is zero in every period. A flow that cannot be booked both ways is
 * refused, never averaged away.
 *
 * Cells keep the number of flows behind them, so the publication can suppress a small cell and its
 * secondary neighbour without leaking the hidden value. No clock, randomness or I/O; the period is
 * a caller argument.
 */
import {
  STATISTICS_SECTORS,
  STATISTICS_STATEMENTS,
  type StatisticsCell,
  type StatisticsSector,
  type StatisticsStatement,
  type StatisticsStatementRow,
} from './publicStatistics';

export const STATISTICS_ACCUMULATOR_VERSION = 'statistics-accumulator-v1' as const;
export type StatisticsAccumulatorVersion = typeof STATISTICS_ACCUMULATOR_VERSION;

export type StatisticsSectorRef = {
  readonly sector: StatisticsSector;
  readonly accountId: string;
};

/** One committed real flow; both books carry it, which is the identity S1 pins. */
export type StatisticsFlow = {
  readonly id: string;
  readonly period: string;
  readonly amount: number;
  readonly from: StatisticsSectorRef;
  readonly to: StatisticsSectorRef;
};

export type StatisticsCellState = {
  readonly amount: number;
  readonly count: number;
};

export type StatisticsPeriodState = {
  /**
   * Keyed `${statement}/${sector}`; each cell map is keyed by account id. The financial book's
   * accounts are prefixed `claim:` so the two books never overwrite each other.
   */
  readonly rows: Readonly<Record<string, Readonly<Record<string, StatisticsCellState>>>>;
};

export type StatisticsAccumulator = {
  readonly version: typeof STATISTICS_ACCUMULATOR_VERSION;
  readonly periods: Readonly<Record<string, StatisticsPeriodState>>;
};

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

const isSector = (value: unknown): value is StatisticsSector =>
  (STATISTICS_SECTORS as readonly unknown[]).includes(value);

const rowKey = (sector: StatisticsSector, statement: StatisticsStatement): string =>
  `${statement}/${sector}`;

export function emptyStatisticsAccumulator(): StatisticsAccumulator {
  return { version: STATISTICS_ACCUMULATOR_VERSION, periods: {} };
}

function assertFlow(flow: StatisticsFlow): void {
  if (!isName(flow.id) || !isName(flow.period)) throw new Error('invalid-statistics-flow:id');
  if (!isAmount(flow.amount)) throw new Error('invalid-statistics-flow:amount');
  for (const [side, ref] of [
    ['from', flow.from],
    ['to', flow.to],
  ] as const) {
    if (!isSector(ref.sector)) throw new Error(`invalid-statistics-flow:${side}-sector`);
    if (!isName(ref.accountId)) throw new Error(`invalid-statistics-flow:${side}-account`);
  }
  if (flow.from.sector === flow.to.sector && flow.from.accountId === flow.to.accountId)
    throw new Error('invalid-statistics-flow:self');
}

function addCell(
  rows: Record<string, Record<string, StatisticsCellState>>,
  sector: StatisticsSector,
  statement: StatisticsStatement,
  accountId: string,
  amount: number,
): void {
  const key = rowKey(sector, statement);
  const row = rows[key] ?? {};
  const cell = row[accountId] ?? { amount: 0, count: 0 };
  row[accountId] = { amount: cell.amount + amount, count: cell.count + 1 };
  rows[key] = row;
}

/**
 * Books one committed flow into both statements. The financial entry mirrors the real entry (a
 * closed town creates no net financial claim out of nothing), which makes the per-sector identity
 * exact rather than asserted after the fact.
 */
export function applyStatisticsFlow(
  accumulator: StatisticsAccumulator,
  flow: StatisticsFlow,
): StatisticsAccumulator {
  if (accumulator.version !== STATISTICS_ACCUMULATOR_VERSION)
    throw new Error('invalid-statistics-accumulator:version');
  assertFlow(flow);
  const period = accumulator.periods[flow.period] ?? { rows: {} };
  const rows: Record<string, Record<string, StatisticsCellState>> = Object.fromEntries(
    Object.entries(period.rows).map(([key, cells]) => [key, { ...cells }]),
  );
  for (const statement of STATISTICS_STATEMENTS) {
    const prefix = statement === 'financial' ? 'claim:' : '';
    addCell(rows, flow.from.sector, statement, `${prefix}${flow.from.accountId}`, -flow.amount);
    addCell(rows, flow.to.sector, statement, `${prefix}${flow.to.accountId}`, flow.amount);
  }
  return {
    ...accumulator,
    periods: { ...accumulator.periods, [flow.period]: { rows } },
  };
}

/** Books every flow in list order; the sum is order-independent because addition is associative. */
export function accumulatorOf(
  flows: readonly StatisticsFlow[],
  accumulator: StatisticsAccumulator = emptyStatisticsAccumulator(),
): StatisticsAccumulator {
  return flows.reduce(applyStatisticsFlow, accumulator);
}

function cellsOf(
  rows: Readonly<Record<string, Readonly<Record<string, StatisticsCellState>>>>,
  sector: StatisticsSector,
  statement: StatisticsStatement,
): readonly StatisticsCell[] {
  const row = rows[rowKey(sector, statement)] ?? {};
  return Object.keys(row)
    .sort()
    .map((accountId) => {
      const cell = row[accountId]!;
      return { accountId, amount: cell.amount, suppressed: false, count: cell.count };
    });
}

function sumCells(cells: readonly StatisticsCell[]): number {
  return cells.reduce((sum, cell) => sum + cell.amount, 0);
}

/**
 * The ten rows of one period. `netLending` and `netFinancialInvestment` are the row sums; they are
 * equal because `applyStatisticsFlow` booked the same amount into both books.
 */
export function statisticsRows(
  accumulator: StatisticsAccumulator,
  period: string,
): readonly StatisticsStatementRow[] {
  if (accumulator.version !== STATISTICS_ACCUMULATOR_VERSION)
    throw new Error('invalid-statistics-accumulator:version');
  const state = accumulator.periods[period];
  const rows: StatisticsStatementRow[] = [];
  for (const sector of STATISTICS_SECTORS) {
    for (const statement of STATISTICS_STATEMENTS) {
      const cells = cellsOf(state?.rows ?? {}, sector, statement);
      const total = sumCells(cells);
      rows.push({
        sector,
        statement,
        netLending: total,
        netFinancialInvestment: total,
        cells,
      });
    }
  }
  return rows;
}

/** The accumulator's per-cell flow counts, for suppression and its tests. */
export function statisticsCellState(
  accumulator: StatisticsAccumulator,
  period: string,
  sector: StatisticsSector,
  statement: StatisticsStatement,
  accountId: string,
): StatisticsCellState | undefined {
  return accumulator.periods[period]?.rows[rowKey(sector, statement)]?.[accountId];
}
