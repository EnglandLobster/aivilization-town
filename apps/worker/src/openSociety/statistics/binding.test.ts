import { describe, expect, test } from 'vitest';
import {
  accumulatorOf,
  appendPublication,
  buildStatisticsPublication,
  emptyStatisticsReleaseBook,
  statisticsRows,
} from '@aivilization/economy';
import { createStatisticsReadPort } from './binding';

const terms = {
  version: 'public-statistics-v1' as const,
  methodId: 'county-monthly',
  methodVersion: 'method-1',
  periodDays: 30,
  lagDays: 5,
  suppression: {
    version: 'public-statistics-v1' as const,
    thresholdK: 3,
    secondarySuppression: true,
  },
  priceBasket: {
    version: 'public-statistics-v1' as const,
    basePeriod: '2024-01',
    items: [{ commodity: 'grain', weight: 1 }],
  },
};

describe('real statistics read port', () => {
  const accumulator = accumulatorOf([
    {
      id: 'f-1',
      period: '2024-01',
      amount: 100,
      from: { sector: 'households' as const, accountId: 'wage' },
      to: { sector: 'nonfinancial-corporations' as const, accountId: 'payroll' },
    },
  ]);
  const publication = buildStatisticsPublication({
    terms,
    releaseId: 'release-1',
    period: '2024-01',
    publishedAt: 35 * 86_400_000,
    revision: 1,
    rows: statisticsRows(accumulator, '2024-01'),
    prices: [{ commodity: 'grain', basePrice: 10, currentPrice: 11 }],
  });
  const book = appendPublication(emptyStatisticsReleaseBook(), publication);
  const port = createStatisticsReadPort(book, terms.methodId);

  test('answers a published, an unavailable and a suppressed reading', () => {
    expect(port.read({ seriesId: 'real:households', period: '2024-01' })).toEqual({
      available: true,
      suppressed: false,
      value: -100,
    });
    expect(port.read({ seriesId: 'real:households', period: '2024-02' })).toEqual({
      available: false,
      suppressed: false,
    });
    expect(port.read({ seriesId: 'real:households', period: '2024-01', cellId: 'wage' })).toEqual({
      available: true,
      suppressed: true,
    });
  });
});
