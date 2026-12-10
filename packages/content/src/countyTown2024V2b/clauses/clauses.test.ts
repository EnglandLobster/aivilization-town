import { describe, expect, test } from 'vitest';
import { assertW2bTerms } from '@aivilization/world';
import { CRAFT_MASTERY_CLAUSE } from './craftMastery';
import { CONTACT_BOOK_CLAUSE } from './contactBook';
import { ENCOUNTER_RECALL_CLAUSE } from './encounterRecall';
import { INTRODUCTIONS_CLAUSE } from './introductions';
import { INVENTION_REGISTRY_CLAUSE } from './inventionRegistry';
import { KNOWLEDGE_TRANSFER_CLAUSE } from './knowledgeTransfer';
import { PLACE_NOTICES_CLAUSE } from './placeNotices';
import { RESEARCH_TRIALS_CLAUSE } from './researchTrials';

describe('county-town-2024-v2b block-3 clauses', () => {
  test('the research, mastery and transfer clauses pass the W2b definition validator', () => {
    expect(() =>
      assertW2bTerms({
        researchTrials: RESEARCH_TRIALS_CLAUSE,
        craftMastery: CRAFT_MASTERY_CLAUSE,
        knowledgeTransfer: KNOWLEDGE_TRANSFER_CLAUSE,
      }),
    ).not.toThrow();
    expect(RESEARCH_TRIALS_CLAUSE.auditRules).toEqual(['T5', 'T6', 'T7', 'T8', 'T9']);
    expect(CRAFT_MASTERY_CLAUSE.floorByTier['professional']).toBeGreaterThan(
      CRAFT_MASTERY_CLAUSE.floorByTier['general']!,
    );
  });

  test('the registry clause names roots and a positive fee', () => {
    expect(INVENTION_REGISTRY_CLAUSE.rootArtifactIds.length).toBeGreaterThan(0);
    expect(INVENTION_REGISTRY_CLAUSE.registrationFee).toBeGreaterThan(0);
  });

  test('the contact clause marks the ~8% newcomer cohort and unique counters', () => {
    expect(CONTACT_BOOK_CLAUSE.newcomerCohortBps).toBe(800);
    const ids = CONTACT_BOOK_CLAUSE.counters.map((counter) => counter.counterId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(INTRODUCTIONS_CLAUSE.requireFactRefs).toBe(true);
  });

  test('notice and encounter clauses are positive and bounded', () => {
    expect(PLACE_NOTICES_CLAUSE.defaultDurationMs).toBe(7 * 24 * 60 * 60 * 1_000);
    expect(PLACE_NOTICES_CLAUSE.maxBodyChars).toBeGreaterThan(0);
    expect(ENCOUNTER_RECALL_CLAUSE.maxFragments).toBe(5);
  });
});
