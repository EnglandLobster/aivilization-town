import { describe, expect, test } from 'vitest';
import { INDUSTRY_EVENT_TYPES } from '@aivilization/world';
import { isW2bObservedType, translateW2bEvent } from './w2b';

describe('industry S2 observation translations', () => {
  test('the industry facts translate into neutral research/invention facts', () => {
    const payloads: Record<string, Record<string, unknown>> = {
      RecipeMakingEnded: {
        trialId: 'trial-1',
        actorId: 'r-1',
        definitionId: 'pd:abc',
        outcome: 'success',
        made: { '我的饼#1': 1 },
      },
      ProductDefinitionRegistered: {
        record: { definitionId: 'pd:abc', registrantId: 'r-1', displayName: '我的饼' },
      },
      ProductDefinitionLabelChanged: {
        definitionId: 'pd:abc',
        displayName: '新名字',
        by: 'r-1',
      },
    };
    // The start of a making is no fact of its own: its end carries what came of it.
    for (const type of INDUSTRY_EVENT_TYPES.filter((one) => one !== 'RecipeMakingStarted')) {
      expect(isW2bObservedType(type), type).toBe(true);
      const result = translateW2bEvent({
        type,
        payload: payloads[type]!,
        at: 10,
        eventIndex: 0,
      });
      expect(result.recognized, type).toBe(true);
      expect(result.untranslated, type).toBeUndefined();
      expect(result.facts.length, type).toBeGreaterThan(0);
      expect(['research-trial', 'invention'], type).toContain(result.facts[0]!.kind);
    }
  });
});
