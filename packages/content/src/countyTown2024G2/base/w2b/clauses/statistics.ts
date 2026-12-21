/**
 * `public-statistics-v1` clause for `county-town-2024-v2b` (Track S1).
 *
 * A monthly method with a five-day lag; a cell whose flow count is below three is suppressed, and a
 * lone suppressed cell drags its next-smallest neighbour with it. The fixed basket is the
 * reference household's three staples, weighted by its W2a shares.
 */
import type { W2bTerms } from '@aivilization/world';
import { deepFreeze } from '../../../../deepFreeze';

export const COUNTY_V2B_STATISTICS = deepFreeze({
  version: 'public-statistics-v1',
  methodId: 'county-monthly',
  methodVersion: 'method-1',
  periodDays: 30,
  lagDays: 5,
  suppression: {
    version: 'public-statistics-v1',
    thresholdK: 3,
    secondarySuppression: true,
  },
  priceBasket: {
    version: 'public-statistics-v1',
    basePeriod: '2024-01',
    items: [
      { commodity: '大米', weight: 0.45 },
      { commodity: '面粉', weight: 0.2 },
      { commodity: '蔬菜', weight: 0.35 },
    ],
  },
} satisfies NonNullable<W2bTerms['statistics']>);
export const PUBLIC_STATISTICS_CLAUSE = { feature: 'public-statistics-v1' } as const;
