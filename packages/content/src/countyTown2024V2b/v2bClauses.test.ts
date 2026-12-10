import { describe, expect, test } from 'vitest';
import { assertW2bTerms } from '@aivilization/world';
import { ATTESTATIONS_CLAUSE } from './clauses/attestations';
import { SCOPED_VISIBILITY_CLAUSE } from './clauses/visibility';
import { ESCROW_ADJUDICATOR_CLAUSE } from './clauses/adjudication';
import { CONDITION_SOURCES_CLAUSE } from './clauses/conditionSources';
import { NATURAL_STOCK_CLAUSE, REGENERATING_STOCK_CLAUSE } from './clauses/regeneratingStock';
import { METERED_ACCESS_CLAUSE } from './clauses/meteredAccess';

/**
 * The v2b clause directory is not on the content barrel: the v0 table pins enumerate every barrel
 * export, so the branch's clauses stay behind their directory exactly as the county-v2 entry does.
 * This test reads them directly and proves the four world-side clauses pass the frozen validator.
 */
describe('county-town-2024-v2b block 2 clauses', () => {
  test('the world-side clauses satisfy the frozen W2b validator', () => {
    expect(() =>
      assertW2bTerms({
        adjudication: ESCROW_ADJUDICATOR_CLAUSE,
        regeneratingStock: REGENERATING_STOCK_CLAUSE,
        naturalStock: NATURAL_STOCK_CLAUSE,
        meteredAccess: METERED_ACCESS_CLAUSE,
      }),
    ).not.toThrow();
  });

  test('the information-side clauses carry bounds only and no score', () => {
    expect(ATTESTATIONS_CLAUSE.maxFactRefs).toBeGreaterThan(0);
    expect(ATTESTATIONS_CLAUSE.maxTextChars).toBeGreaterThan(0);
    expect(SCOPED_VISIBILITY_CLAUSE.defaultScope).toBe('public');
    expect(CONDITION_SOURCES_CLAUSE.allowedKinds).not.toContain('score');
    expect(CONDITION_SOURCES_CLAUSE.allowedKinds).not.toContain('reputation');
    expect(CONDITION_SOURCES_CLAUSE.suppressedStatisticsUnsatisfied).toBe(true);
  });
});
