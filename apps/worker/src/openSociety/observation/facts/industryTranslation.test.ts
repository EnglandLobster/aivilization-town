import { describe, expect, test } from 'vitest';
import { INDUSTRY_EVENT_TYPES } from '@aivilization/world';
import { isW2bObservedType, translateW2bEvent } from './w2b';

describe('industry S2 observation translations', () => {
  test('the four industry facts translate into neutral research/invention facts', () => {
    const payloads: Record<string, Record<string, unknown>> = {
      TransformationTrialCommitted: {
        trialId: 'trial-1',
        actorId: 'r-1',
        definitionId: 'pd:abc',
        evaluation: {
          outcome: 'success',
          output: { quantity: 1, coordinates: { mass: 1, utility: 0.5 } },
        },
      },
      ProductDefinitionRegistered: {
        record: { definitionId: 'pd:abc', registrantId: 'r-1', displayName: '我的饼' },
      },
      ProductDefinitionRegistrationRefused: {
        definitionId: 'pd:abc',
        registrantId: 'r-1',
        reason: 'product:duplicate',
      },
      ProductDefinitionLabelChanged: {
        definitionId: 'pd:abc',
        displayName: '新名字',
        by: 'r-1',
      },
    };
    for (const type of INDUSTRY_EVENT_TYPES) {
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
