import { describe, expect, test } from 'vitest';
import type { WorldEvent } from '@aivilization/world';
import {
  applyW2bStateEvent,
  W2B_STATE_FAMILIES,
  registeredW2bStateFamilies,
  type OpenSocietyW2bState,
} from './w2bStateAppliers';

const event = <TType extends string, TPayload>(type: TType, payload: TPayload): WorldEvent =>
  ({ type, payload }) as unknown as WorldEvent;

describe('W2b information-side state seam', () => {
  test('block-3 registers its four information families', () => {
    expect(registeredW2bStateFamilies()).toEqual([
      'contacts',
      'introductions',
      'placeNotices',
      'encounters',
    ]);
    expect(W2B_STATE_FAMILIES).toContain('encounters');
  });

  test('an event no family owns leaves the whole state object unchanged', () => {
    const state: OpenSocietyW2bState = { families: {} };
    const noSuch = { type: 'NoSuchEvent' } as unknown as WorldEvent;
    expect(applyW2bStateEvent(state, noSuch)).toBe(state);
  });

  test('contacts fold a committed edge and an introduction adds both directions on acceptance', () => {
    let state: OpenSocietyW2bState = { families: {} };
    state = applyW2bStateEvent(
      state,
      event('ContactAdded', {
        ownerId: 'r-a',
        contactId: 'r-b',
        source: 'family',
        sourceFactId: 'f1',
        addedAt: 1,
      }),
    );
    expect(state.families.contacts?.['entries']).toMatchObject({ 'r-a/r-b': { contactId: 'r-b' } });
    state = applyW2bStateEvent(
      state,
      event('IntroductionProposed', {
        introductionId: 'intro-1',
        introducerId: 'r-x',
        partyIds: ['r-a', 'r-c'],
        factRefs: ['fact-1'],
        proposedAt: 2,
      }),
    );
    state = applyW2bStateEvent(
      state,
      event('IntroductionAccepted', { introductionId: 'intro-1', at: 3 }),
    );
    expect(state.families.contacts?.['entries']).toMatchObject({
      'r-a/r-c': { source: 'introduction' },
      'r-c/r-a': { source: 'introduction' },
    });
    expect(state.families.introductions?.['introductions']).toMatchObject({
      'intro-1': { status: 'accepted' },
    });
  });

  test('notice and encounter folds keep only their own facts', () => {
    let state: OpenSocietyW2bState = { families: {} };
    state = applyW2bStateEvent(
      state,
      event('PlaceNoticePosted', {
        noticeId: 'n-1',
        placeId: 'tea-house',
        authorId: 'r-a',
        postedAt: 1,
        expiresAt: 10,
        body: 'hello',
        contactId: 'r-a',
      }),
    );
    state = applyW2bStateEvent(
      state,
      event('EncounterRecorded', {
        residentId: 'r-a',
        otherId: 'r-b',
        placeId: 'tea-house',
        at: 4,
      }),
    );
    expect(state.families.placeNotices?.['notices']).toMatchObject({ 'n-1': { body: 'hello' } });
    expect(state.families.encounters?.['sightings']).toMatchObject({
      'r-a': { 'r-b': { metCount: 1, lastSeenAt: 4 } },
    });
  });
});
