import { describe, expect, test } from 'vitest';
import type {
  PublicStatisticsTerms,
  StatisticsCell,
  StatisticsStatementRow,
} from './publicStatistics';
import {
  accumulatorOf,
  applyStatisticsFlow,
  emptyStatisticsAccumulator,
  statisticsRows,
} from './accumulator';
import {
  appendPublication,
  basketPriceIndex,
  buildStatisticsPublication,
  emptyStatisticsReleaseBook,
  latestPublication,
  readStatisticsCell,
  statisticsDueAt,
  statisticsSeriesId,
  suppressCells,
} from './publication';

const DAY = 86_400_000;

const terms: PublicStatisticsTerms = {
  version: 'public-statistics-v1',
  methodId: 'county-monthly',
  methodVersion: 'method-1',
  periodDays: 30,
  lagDays: 5,
  suppression: { version: 'public-statistics-v1', thresholdK: 3, secondarySuppression: true },
  priceBasket: {
    version: 'public-statistics-v1',
    basePeriod: '2024-01',
    items: [
      { commodity: 'grain', weight: 0.45 },
      { commodity: 'flour', weight: 0.2 },
      { commodity: 'greens', weight: 0.35 },
    ],
  },
};

const flows = [
  {
    id: 'f-1',
    period: '2024-01',
    amount: 100,
    from: { sector: 'households' as const, accountId: 'wage' },
    to: { sector: 'nonfinancial-corporations' as const, accountId: 'payroll' },
  },
  {
    id: 'f-2',
    period: '2024-01',
    amount: 50,
    from: { sector: 'government' as const, accountId: 'benefit' },
    to: { sector: 'households' as const, accountId: 'benefit' },
  },
];

describe('statistics accumulator', () => {
  test('books every flow into both statements, so the per-period error is exactly zero', () => {
    const accumulator = accumulatorOf(flows);
    const rows = statisticsRows(accumulator, '2024-01');
    expect(rows).toHaveLength(10);
    for (const row of rows) expect(row.netLending).toBe(row.netFinancialInvestment);
    for (const statement of ['real', 'financial'] as const)
      expect(
        rows
          .filter((row) => row.statement === statement)
          .reduce((sum, row) => sum + row.netLending, 0),
      ).toBe(0);
    expect(
      rows.find((row) => row.sector === 'households' && row.statement === 'real')?.netLending,
    ).toBe(-50);
    expect(
      rows.find((row) => row.sector === 'nonfinancial-corporations' && row.statement === 'real')
        ?.netLending,
    ).toBe(100);
  });

  test('rejects an impossible flow instead of booking one side', () => {
    expect(() =>
      applyStatisticsFlow(emptyStatisticsAccumulator(), {
        ...flows[0]!,
        amount: 0,
      }),
    ).toThrow('amount');
    expect(() =>
      applyStatisticsFlow(emptyStatisticsAccumulator(), {
        ...flows[0]!,
        to: { ...flows[0]!.from },
      }),
    ).toThrow('self');
  });
});

describe('suppression', () => {
  const cell = (accountId: string, amount: number, count: number): StatisticsCell => ({
    accountId,
    amount,
    count,
    suppressed: false,
  });

  test('suppresses every cell below k and, when only one is hidden, its next-smallest neighbour', () => {
    const result = suppressCells(
      [cell('a', 1, 1), cell('b', 5, 5), cell('c', 9, 9)],
      terms.suppression,
    );
    expect(result.filter((entry) => entry.suppressed)).toHaveLength(2);
    expect(result.find((entry) => entry.accountId === 'a')).toEqual({
      accountId: 'a',
      amount: 0,
      suppressed: true,
      count: 0,
    });
    // `b` is the next smallest; it is hidden too, so `c` minus `b` cannot restore `a`.
    expect(result.find((entry) => entry.accountId === 'b')?.suppressed).toBe(true);
    expect(result.find((entry) => entry.accountId === 'c')?.suppressed).toBe(false);
  });

  test('does not add a secondary cell when the row already has two hidden cells', () => {
    const result = suppressCells(
      [cell('a', 1, 1), cell('b', 2, 2), cell('c', 9, 9)],
      terms.suppression,
    );
    expect(result.filter((entry) => entry.suppressed)).toHaveLength(2);
    expect(result.find((entry) => entry.accountId === 'c')?.suppressed).toBe(false);
  });
});

describe('publication', () => {
  const prices = [
    { commodity: 'grain', basePrice: 10, currentPrice: 11 },
    { commodity: 'flour', basePrice: 5, currentPrice: 5 },
    { commodity: 'greens', basePrice: 4, currentPrice: 5 },
  ];

  const publish = (revision: number, releaseId = `release-${revision}`) =>
    buildStatisticsPublication({
      terms,
      releaseId,
      period: '2024-01',
      publishedAt: 35 * DAY,
      revision,
      rows: statisticsRows(accumulatorOf(flows), '2024-01'),
      prices,
    });

  test('the fixed-basket index is the weighted mean of price ratios', () => {
    expect(basketPriceIndex(terms.priceBasket, prices)).toBeCloseTo(
      0.45 * 1.1 + 0.2 * 1 + 0.35 * 1.25,
      9,
    );
  });

  test('a doctored row is caught: net lending must equal financial net investment', () => {
    const publication = publish(1);
    const rows: readonly StatisticsStatementRow[] = publication.rows.map((row) =>
      row.sector === 'households' && row.statement === 'real'
        ? { ...row, netFinancialInvestment: row.netFinancialInvestment + 1 }
        : row,
    );
    expect(() =>
      buildStatisticsPublication({
        terms,
        releaseId: 'doctored',
        period: '2024-01',
        publishedAt: 35 * DAY,
        revision: 1,
        rows,
        prices,
      }),
    ).toThrow('invalid-statistics-identity');
  });

  test('releases are immutable and a revision is a new release', () => {
    let book = appendPublication(emptyStatisticsReleaseBook(), publish(1));
    expect(() => appendPublication(book, publish(1, 'copy'))).toThrow('revision-exists');
    expect(() => appendPublication(book, publish(3, 'gap'))).toThrow('revision-gap');
    book = appendPublication(book, publish(2));
    expect(latestPublication(book, terms.methodId, '2024-01')?.revision).toBe(2);
    expect(latestPublication(book, terms.methodId, '2024-02')).toBeUndefined();
  });

  test('a suppressed cell is available but carries no value; the row total stays publishable', () => {
    const book = appendPublication(emptyStatisticsReleaseBook(), publish(1));
    const seriesId = statisticsSeriesId('real', 'households');
    const suppressed = readStatisticsCell(book, terms.methodId, {
      seriesId,
      period: '2024-01',
      cellId: 'wage',
    });
    expect(suppressed).toEqual({ available: true, suppressed: true });
    expect(readStatisticsCell(book, terms.methodId, { seriesId, period: '2024-01' })).toEqual({
      available: true,
      suppressed: false,
      value: -50,
    });
    expect(readStatisticsCell(book, terms.methodId, { seriesId, period: '2024-02' })).toEqual({
      available: false,
      suppressed: false,
    });
  });

  test('the lag is the definition’s, in days from the period start', () => {
    expect(statisticsDueAt({ terms, periodStart: 0 })).toBe(35 * DAY);
  });
});
