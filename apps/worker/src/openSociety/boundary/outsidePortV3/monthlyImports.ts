/**
 * The monthly-by-commodity import table (Track D, RFC §3 ⑧). It is a pure fold over committed
 * `PortTradeSettledV3` events: imports add quantity and amount for the month the trade happened
 * in, exports are ignored. The query is gated by the feature policy: a town without
 * `outside-port-v3` gets a stable refusal instead of a silently empty table, so an old town's
 * catalog and Skill pages are unchanged.
 *
 * Periods use the same 30-day month as definition transfers, so a reader compares the import
 * table and the transfer schedule on one calendar.
 */
import type { W1EventOf } from '@aivilization/world';
import { OUTSIDE_PORT_V3_POLICY, type OutsidePortV3Policy } from './policy';

export const IMPORT_TABLE_DAY_MS = 86_400_000;
export const IMPORT_TABLE_MONTH_DAYS = 30;

export type MonthlyImportLine = {
  readonly commodity: string;
  readonly quantity: number;
  readonly amount: number;
  readonly trades: number;
};

export type MonthlyImportPeriod = {
  readonly period: string;
  readonly periodIndex: number;
  readonly lines: readonly MonthlyImportLine[];
  readonly totals: {
    readonly quantity: number;
    readonly amount: number;
    readonly trades: number;
  };
};

export type MonthlyImportTable = {
  readonly policy: OutsidePortV3Policy;
  /** period index -> commodity -> aggregate */
  readonly periods: Readonly<
    Record<
      string,
      Readonly<
        Record<
          string,
          { readonly quantity: number; readonly amount: number; readonly trades: number }
        >
      >
    >
  >;
};

export function importMonthIndex(at: number): number {
  if (!Number.isFinite(at) || at < 0) throw new Error('invalid-import-table-instant');
  return Math.floor(at / (IMPORT_TABLE_DAY_MS * IMPORT_TABLE_MONTH_DAYS));
}

export function importMonthKey(at: number): string {
  return `month:${importMonthIndex(at)}`;
}

export function initialMonthlyImports(
  policy: OutsidePortV3Policy = OUTSIDE_PORT_V3_POLICY,
): MonthlyImportTable {
  return { policy, periods: {} };
}

/**
 * Folds one committed port event. Exports and zero totals are no-ops; an import adds exactly the
 * event's recorded quantity and total, never a recomputed price.
 */
export function applyPortTradeToMonthlyImports(
  table: MonthlyImportTable,
  event: W1EventOf<'PortTradeSettledV3'>,
): MonthlyImportTable {
  const payload = event.payload;
  if (payload.direction !== 'import' || payload.quantity <= 0 || payload.total < 0) return table;
  const period = importMonthKey(payload.at);
  const commodities = table.periods[period] ?? {};
  const current = commodities[payload.commodity] ?? { quantity: 0, amount: 0, trades: 0 };
  return {
    ...table,
    periods: {
      ...table.periods,
      [period]: {
        ...commodities,
        [payload.commodity]: {
          quantity: current.quantity + payload.quantity,
          amount: current.amount + payload.total,
          trades: current.trades + 1,
        },
      },
    },
  };
}

/** One period's table, sorted by commodity, with totals. An absent period is an empty table. */
export function monthlyImportPeriod(
  table: MonthlyImportTable,
  periodIndex: number,
): MonthlyImportPeriod {
  const key = `month:${periodIndex}`;
  const lines = Object.entries(table.periods[key] ?? {})
    .map(([commodity, aggregate]) => ({
      commodity,
      quantity: aggregate.quantity,
      amount: aggregate.amount,
      trades: aggregate.trades,
    }))
    .sort((left, right) =>
      left.commodity < right.commodity ? -1 : left.commodity > right.commodity ? 1 : 0,
    );
  return {
    period: key,
    periodIndex,
    lines,
    totals: {
      quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
      amount: lines.reduce((sum, line) => sum + line.amount, 0),
      trades: lines.reduce((sum, line) => sum + line.trades, 0),
    },
  };
}

/**
 * The gated read-only query. `policy === undefined` is the pre-feature town: the query is not
 * offered at all. A town with the policy folds the events it supplies.
 */
export function queryMonthlyImports(input: {
  readonly policy: OutsidePortV3Policy | undefined;
  readonly events: Iterable<W1EventOf<'PortTradeSettledV3'>>;
  readonly periodIndex: number;
}): MonthlyImportPeriod {
  if (input.policy === undefined) throw new Error('outside-port-v3-disabled');
  let table = initialMonthlyImports(input.policy);
  for (const event of input.events) table = applyPortTradeToMonthlyImports(table, event);
  return monthlyImportPeriod(table, input.periodIndex);
}
