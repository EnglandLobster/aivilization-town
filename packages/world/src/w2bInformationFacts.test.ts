/**
 * The information-side facts are checked structurally on every world replay (the registered
 * information applier delegates here), and a valid fact leaves the projection untouched.
 */
import { describe, expect, test } from 'vitest';
import { asAgentId } from '@aivilization/sim-core';
import { applyWorldEvent, createWorldProjection, type WorldEvent } from './index';

const world = createWorldProjection({
  agents: [
    {
      agentId: asAgentId('r-a'),
      physiology: { energy: 100, satiety: 100, health: 100 },
      educationScore: 0,
      balance: 0,
      residentialTier: 1,
      job: null,
      inventory: {},
    },
  ],
  treasury: 0,
});

const fact = (type: string, payload: unknown): WorldEvent =>
  ({
    id: `e-${type}`,
    simulationId: 's',
    type,
    occurredAt: 0,
    sequence: 1,
    payload,
  }) as unknown as WorldEvent;

const ok: readonly [string, unknown][] = [
  [
    'ContactAdded',
    { ownerId: 'a', contactId: 'b', source: 'family', sourceFactId: 'f', addedAt: 1 },
  ],
  ['ContactRemoved', { ownerId: 'a', contactId: 'b', at: 1 }],
  [
    'IntroductionProposed',
    {
      introductionId: 'i',
      introducerId: 'x',
      partyIds: ['a', 'b'],
      factRefs: ['f'],
      proposedAt: 1,
    },
  ],
  ['IntroductionAccepted', { introductionId: 'i', at: 1 }],
  [
    'PlaceNoticePosted',
    { noticeId: 'n', placeId: 'p', authorId: 'a', postedAt: 1, expiresAt: 2, body: 'hi' },
  ],
  ['PlaceNoticeWithdrawn', { noticeId: 'n', withdrawnBy: 'a', at: 2 }],
  ['EncounterRecorded', { residentId: 'a', otherId: 'b', placeId: 'p', at: 1 }],
  [
    'AttestationIssued',
    {
      attestationId: 'x',
      issuerId: 'a',
      subjectId: 'b',
      polarity: 'positive',
      factRefs: [],
      adjudicationIds: [],
      issuedAt: 0,
    },
  ],
];

const bad: readonly [string, unknown, string][] = [
  [
    'ContactAdded',
    { ownerId: 'a', contactId: 'a', source: 'x', sourceFactId: 'f', addedAt: 1 },
    'identity',
  ],
  [
    'ContactAdded',
    { ownerId: 'a', contactId: 'b', source: '', sourceFactId: 'f', addedAt: 1 },
    'source',
  ],
  [
    'ContactAdded',
    { ownerId: 'a', contactId: 'b', source: 's', sourceFactId: 'f', addedAt: -1 },
    ':at',
  ],
  ['ContactRemoved', { ownerId: 'a', contactId: '', at: 1 }, 'shape'],
  [
    'IntroductionProposed',
    { introductionId: '', introducerId: 'x', partyIds: ['a', 'b'], factRefs: ['f'], proposedAt: 1 },
    'identity',
  ],
  [
    'IntroductionProposed',
    { introductionId: 'i', introducerId: 'x', partyIds: ['a'], factRefs: ['f'], proposedAt: 1 },
    'parties',
  ],
  [
    'IntroductionProposed',
    {
      introductionId: 'i',
      introducerId: 'a',
      partyIds: ['a', 'b'],
      factRefs: ['f'],
      proposedAt: 1,
    },
    'introducer-is-party',
  ],
  [
    'IntroductionProposed',
    { introductionId: 'i', introducerId: 'x', partyIds: ['a', 'b'], factRefs: [], proposedAt: 1 },
    'facts',
  ],
  [
    'IntroductionProposed',
    {
      introductionId: 'i',
      introducerId: 'x',
      partyIds: ['a', 'b'],
      factRefs: ['f'],
      proposedAt: 0.5,
    },
    ':at',
  ],
  ['IntroductionAccepted', { introductionId: 'i', at: -2 }, 'shape'],
  [
    'PlaceNoticePosted',
    { noticeId: 'n', placeId: '', authorId: 'a', postedAt: 1, expiresAt: 2, body: 'hi' },
    'identity',
  ],
  [
    'PlaceNoticePosted',
    { noticeId: 'n', placeId: 'p', authorId: 'a', postedAt: -1, expiresAt: 2, body: 'hi' },
    'time',
  ],
  [
    'PlaceNoticePosted',
    { noticeId: 'n', placeId: 'p', authorId: 'a', postedAt: 2, expiresAt: 2, body: 'hi' },
    'expiry',
  ],
  [
    'PlaceNoticePosted',
    { noticeId: 'n', placeId: 'p', authorId: 'a', postedAt: 1, expiresAt: 2, body: ' ' },
    'body',
  ],
  ['PlaceNoticeWithdrawn', { noticeId: 'n', withdrawnBy: '', at: 2 }, 'shape'],
  ['EncounterRecorded', { residentId: 'a', otherId: '', placeId: 'p', at: 1 }, 'identity'],
  ['EncounterRecorded', { residentId: 'a', otherId: 'a', placeId: 'p', at: 1 }, 'self'],
  ['EncounterRecorded', { residentId: 'a', otherId: 'b', placeId: 'p', at: -1 }, ':at'],
];

describe('W2b information facts on the world journal', () => {
  test('valid facts are recognised and change nothing', () => {
    for (const [type, payload] of ok) {
      const next = applyWorldEvent(world, fact(type, payload));
      expect(next.agents, type).toEqual(world.agents);
      expect(next.moneySupply, type).toBe(world.moneySupply);
    }
  });

  test('malformed facts are refused with their reason', () => {
    for (const [type, payload, reason] of bad)
      expect(() => applyWorldEvent(world, fact(type, payload)), `${type} ${reason}`).toThrow(
        reason,
      );
  });
});
