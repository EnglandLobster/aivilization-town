import { describe, expect, test } from 'vitest';
import { W4_METRO_EVENT_TYPES } from '@aivilization/world';
import {
  isW4MetroObservedType,
  translateW4MetroFact,
  W4_METRO_OBSERVED_EVENT_TYPES,
} from './w4Metro';

describe('W4 block Ⅱ v6 translator (block-owned pin)', () => {
  test('observes only its own family', () => {
    const family = new Set<string>(W4_METRO_EVENT_TYPES);
    for (const type of W4_METRO_OBSERVED_EVENT_TYPES) expect(family.has(type), type).toBe(true);
  });

  test('Wave 0: no type observed yet, so every family event stays untranslated', () => {
    expect([...W4_METRO_OBSERVED_EVENT_TYPES]).toEqual([]);
    for (const type of W4_METRO_EVENT_TYPES) {
      expect(isW4MetroObservedType(type)).toBe(false);
      expect(translateW4MetroFact({ type, payload: {}, at: 0, eventIndex: 0 })).toBeUndefined();
    }
  });
});
