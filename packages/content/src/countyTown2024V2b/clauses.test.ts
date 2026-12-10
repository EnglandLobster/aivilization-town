import { describe, expect, test } from 'vitest';
import { assertW2bTerms, w2bNamedGoods } from '@aivilization/world';
import { COUNTY_V2_WHOLESALE_PRICES } from '../countyTown2024V2/catalog';
import { COUNTY_V2B_W2B, countyV2bW2bTerms } from './w2b';
import { COUNTY_V2B_SOCIETY_REPORT_SECTIONS } from './clauses/societyReport';

describe('county-town-2024-v2b W2b clauses', () => {
  test('the four block-1 clauses validate together and name real county goods', () => {
    expect(() => assertW2bTerms(COUNTY_V2B_W2B)).not.toThrow();
    const goods = w2bNamedGoods(COUNTY_V2B_W2B);
    expect(goods).toContain('大米');
    expect(goods.length).toBeGreaterThan(0);
    for (const good of goods)
      if (good !== '垃圾' && good !== '废料')
        expect(COUNTY_V2_WHOLESALE_PRICES[good], good).toBeDefined();
  });

  test('the builder is deterministic and carries no clause for the other tracks', () => {
    expect(countyV2bW2bTerms()).toEqual(COUNTY_V2B_W2B);
    expect(Object.keys(COUNTY_V2B_W2B).sort()).toEqual([
      'hazard',
      'insurance',
      'loss',
      'statistics',
    ]);
  });

  test('the report lists the frozen seven sections in order', () => {
    expect([...COUNTY_V2B_SOCIETY_REPORT_SECTIONS]).toEqual([
      'sources-and-uses',
      'production-and-destruction',
      'knowledge',
      'organization',
      'niches',
      'attention',
      'institutions',
    ]);
  });
});
