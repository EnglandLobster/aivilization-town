import { describe, expect, test } from 'vitest';
import { asEventId, asSimulationId } from '@aivilization/sim-core';
import type { WorldEvent } from '@aivilization/world';
import {
  applyW2bStateEvent,
  W2B_STATE_FAMILIES,
  registeredW2bStateFamilies,
  type OpenSocietyW2bState,
} from './w2bStateAppliers';
import { readAttestationFamily } from './attestations/state';
import { readScopedVisibilityFamily } from './scopedVisibility/state';

const issued = {
  id: asEventId('event-1'),
  simulationId: asSimulationId('sim'),
  type: 'AttestationIssued',
  occurredAt: 0,
  sequence: 1,
  payload: {
    attestationId: 'a-1',
    issuerId: 'r-a',
    subjectId: 'r-b',
    polarity: 'positive' as const,
    factRefs: ['loss-1'],
    adjudicationIds: [],
    issuedAt: 0,
  },
} satisfies WorldEvent;

const event = <TType extends string, TPayload>(type: TType, payload: TPayload): WorldEvent =>
  ({ type, payload }) as unknown as WorldEvent;

describe('W2b information-side state seam', () => {
  test('registers all six information families once, in order', () => {
    expect(registeredW2bStateFamilies()).toEqual([
      'attestations',
      'scopedVisibility',
      'contacts',
      'introductions',
      'placeNotices',
      'encounters',
      'insurance',
    ]);
    expect(registeredW2bStateFamilies()).toEqual([...W2B_STATE_FAMILIES]);
  });

  test('A1 folds a committed attestation and its public scope', () => {
    const state = applyW2bStateEvent({ families: {} }, issued);
    const attestations = readAttestationFamily(state.families['attestations'] ?? {});
    expect(attestations.attestations['a-1']?.issuerId).toBe('r-a');
    const scopes = readScopedVisibilityFamily(state.families['scopedVisibility'] ?? {});
    expect(scopes.scopes['a-1']?.scope).toBe('public');
  });

  test('an event no family owns leaves the whole state object unchanged', () => {
    const state: OpenSocietyW2bState = { families: {} };
    const parsed = JSON.parse(
      '{"id":"e","simulationId":"s","type":"NoSuchEvent","occurredAt":0,"sequence":1,"payload":{}}',
    ) as WorldEvent;
    expect(applyW2bStateEvent(state, parsed)).toBe(state);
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
