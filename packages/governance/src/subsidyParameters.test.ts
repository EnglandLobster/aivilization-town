import { describe, expect, test } from 'vitest';
import {
  PUBLIC_SECTOR_SUBSIDY_PARAMETER_VERSION,
  assertPublicSectorSubsidyTerms,
} from './subsidyParameters';

const terms = () => ({
  version: PUBLIC_SECTOR_SUBSIDY_PARAMETER_VERSION,
  currency: 'credits',
  items: [
    { industryTag: 'retail', rateBps: -1_000, threshold: 0, budgetAccountId: 'budget-affairs' },
    { industryTag: 'food', rateBps: 0, threshold: 100 },
  ],
});

describe('public sector-subsidy parameter row', () => {
  test('accepts bounded non-positive rates with a named budget', () => {
    expect(() => assertPublicSectorSubsidyTerms(terms())).not.toThrow();
  });

  test('refuses a positive rate, an out-of-range rate and a subsidy without a budget', () => {
    expect(() =>
      assertPublicSectorSubsidyTerms({
        ...terms(),
        items: [{ industryTag: 'retail', rateBps: 100, threshold: 0 }],
      }),
    ).toThrow('rate-range');
    expect(() =>
      assertPublicSectorSubsidyTerms({
        ...terms(),
        items: [{ industryTag: 'retail', rateBps: -20_000, threshold: 0, budgetAccountId: 'b' }],
      }),
    ).toThrow('rate-range');
    expect(() =>
      assertPublicSectorSubsidyTerms({
        ...terms(),
        items: [{ industryTag: 'retail', rateBps: -100, threshold: 0 }],
      }),
    ).toThrow('subsidy-without-budget');
  });
});
