import { describe, expect, test } from 'vitest';
import type { WorldEvent } from '@aivilization/world';
import { applyW2bStateEvent, registeredW2bStateFamilies } from './w2bStateAppliers';

describe('W2b information-side state seam', () => {
  test('Wave 0 registers no family, so folding any event leaves the state object unchanged', () => {
    expect(registeredW2bStateFamilies()).toEqual([]);
    const state = { families: {} };
    const event = { type: 'NoSuchEvent' } as unknown as WorldEvent;
    expect(applyW2bStateEvent(state, event)).toBe(state);
  });
});
