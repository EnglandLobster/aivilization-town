import { describe, expect, test } from 'vitest';
import type { OpenSocietyState } from '../types';
import { assertDirectMessageReachable } from '../communicationTools';
import { ToolRefusal } from '../arguments';

const stateWithBook = (
  entries: Readonly<Record<string, { ownerId: string; contactId: string }>>,
): OpenSocietyState =>
  ({ w2b: { families: { contacts: { entries } } } }) as unknown as OpenSocietyState;

const edge = (ownerId: string, contactId: string) => ({
  version: 'contact-book-v1' as const,
  ownerId,
  contactId,
  source: 'family' as const,
  sourceFactId: `f:${ownerId}:${contactId}`,
  addedAt: 0,
});

describe('the one direct-message gate', () => {
  test('a town without the contact family is untouched', () => {
    expect(() => assertDirectMessageReachable({} as OpenSocietyState, 'r-a', 'r-b')).not.toThrow();
  });

  test('a known contact is delivered and a stranger is refused with the fallbacks named', () => {
    const state = stateWithBook({ 'r-a/r-b': edge('r-a', 'r-b') });
    expect(() => assertDirectMessageReachable(state, 'r-a', 'r-b')).not.toThrow();
    let refusal: unknown;
    try {
      assertDirectMessageReachable(state, 'r-c', 'r-b');
    } catch (error) {
      refusal = error;
    }
    expect(refusal).toBeInstanceOf(ToolRefusal);
    expect((refusal as Error).message).toContain('direct-message-no-contact');
    expect((refusal as Error).message).toContain('face-to-face');
  });

  test('a reply right is an ordinary contact and lets the reply through', () => {
    const state = stateWithBook({ 'r-b/r-a': edge('r-b', 'r-a') });
    expect(() => assertDirectMessageReachable(state, 'r-b', 'r-a')).not.toThrow();
  });
});
