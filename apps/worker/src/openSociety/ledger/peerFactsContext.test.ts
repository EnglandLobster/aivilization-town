/**
 * resident-memory-v2 step 4: the bounded `peerFacts` context slice is built only for v2 towns,
 * gathers candidates from every social channel (here, face-to-face, messages, agreements,
 * household, activity/gifts, contacts, follows, encounters, employment even after it ended),
 * obeys the single-resident privacy boundary, and stays bounded per wake.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { WorldCommandPolicies, WorldEvent } from '@aivilization/world';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { buildOpenResidentContext } from '../context';
import { createOpenSocietyManifest } from '../manifest';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';
import { emptyLedgerState, foldLedgerWorldEvents } from './ledger';
import {
  buildPeerFactsContext,
  PEER_FACTS_CONTEXT_FACTS_PER_PEER,
  PEER_FACTS_CONTEXT_MAX_PEERS,
} from './peerFactsContext';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

const policies = {} as WorldCommandPolicies;

function town(count: number, memoryOn: boolean) {
  const root = mkdtempSync(join(tmpdir(), 'peer-facts-context-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({ count, continuity: true });
  const manifest = memoryOn
    ? {
        ...base,
        enabledG2Features: [...(base.enabledG2Features ?? []), 'resident-memory-v2' as const],
      }
    : base;
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((resident) => resident.id);
  return { manifest, state: runtime.state, ids };
}

function giftLedger(fromId: string, toId: string, at = 120) {
  const tx = createMoneyTransfer({
    transactionId: `tx-gift-${fromId}-${toId}`,
    reason: 'payments.transfer',
    from: economicAccount('agent', fromId),
    to: economicAccount('agent', toId),
    amount: 20_000,
  });
  const events = [
    {
      id: `ev-gift-${fromId}-${toId}`,
      type: 'ResidentCommerceCommitted',
      payload: {
        policyVersion: 'resident-commerce-v1',
        events: [
          {
            type: 'PaymentReceiptRecorded',
            receipt: {
              id: `tx-gift-${fromId}-${toId}:receipt`,
              fromId,
              toId,
              amount: 20_000,
              note: '随礼',
              at,
              purpose: 'gift',
              ref: 'activity-wedding',
            },
          },
        ],
        transactions: [tx],
        stockTransfers: [],
      },
      occurredAt: at,
    },
  ] as unknown as WorldEvent[];
  return foldLedgerWorldEvents(emptyLedgerState(), events);
}

function withChannel(
  base: OpenSocietyState,
  actorId: string,
  peerId: string,
  channel:
    | 'inPerson'
    | 'message'
    | 'gift'
    | 'activity'
    | 'household'
    | 'follow'
    | 'contact'
    | 'encounter'
    | 'employment'
    | 'agreement'
    | 'credit',
): OpenSocietyState {
  const state = { ...base } as unknown as Record<string, unknown>;
  switch (channel) {
    case 'inPerson':
      state['inPerson'] = {
        version: 'resident-in-person-v1',
        statements: {
          'st-1': {
            id: 'st-1',
            speakerId: actorId,
            recipientIds: [peerId],
            locationId: 'loc-1',
            at: 100,
            chars: 4,
            content: '明天见',
          },
        },
      };
      break;
    case 'message': {
      const message = {
        id: 'msg-1',
        senderId: peerId,
        recipientId: actorId,
        content: '周三还钱',
        sentAt: 110,
      };
      state['information'] = {
        ...base.information,
        messages: { ...base.information.messages, 'msg-1': message },
      };
      state['residents'] = {
        ...base.residents,
        [actorId]: {
          ...base.residents[actorId]!,
          unreadMessageIds: [...base.residents[actorId]!.unreadMessageIds, 'msg-1'],
        },
      };
      break;
    }
    case 'gift':
      state['ledger'] = giftLedger(actorId, peerId, 120);
      break;
    case 'activity':
      state['activity'] = {
        version: 'activity-v1',
        activities: {
          'activity-1': {
            id: 'activity-1',
            hostId: peerId,
            kind: 'wedding',
            title: '喜宴',
            startAt: 130,
            visibility: 'invited',
            createdAt: 125,
            status: 'held',
            heldAt: 130,
            endAt: 140,
          },
        },
        invitations: {
          'invite-1': {
            id: 'invite-1',
            activityId: 'activity-1',
            hostId: peerId,
            guestId: actorId,
            status: 'attending',
            invitedAt: 126,
          },
        },
        occasions: {},
      };
      break;
    case 'household':
      state['households'] = {
        version: 'household-registry-v1',
        partnerships: {
          'p-1': {
            id: 'p-1',
            memberIds: [actorId, peerId].sort((a, b) => a.localeCompare(b, 'en')) as [
              string,
              string,
            ],
            since: 140,
            revision: 1,
            status: 'active',
          },
        },
        proposals: {},
        kin: {},
        agreements: {},
      };
      break;
    case 'follow':
      state['followEdges'] = {
        version: 'resident-follow-v1',
        followers: { [actorId]: [peerId] },
        cursors: {},
      };
      break;
    case 'contact':
      state['w2b'] = {
        families: {
          contacts: {
            entries: {
              'contact-1': {
                version: 'contact-book-v1',
                ownerId: actorId,
                contactId: peerId,
                source: 'met',
                sourceFactId: 'fact-1',
                addedAt: 160,
              },
            },
          },
        },
      };
      break;
    case 'encounter':
      state['w2b'] = {
        families: {
          encounters: {
            sightings: {
              [actorId]: {
                [peerId]: { metCount: 2, lastSeenAt: 170, lastPlaceId: 'loc-1' },
              },
            },
          },
        },
      };
      break;
    case 'employment': {
      const world = base.world as unknown as Record<string, unknown>;
      const enterprises = base.world.enterprises as unknown as Record<string, unknown>;
      state['world'] = {
        ...world,
        enterprises: {
          ...enterprises,
          'firm-1': {
            enterpriseId: 'firm-1',
            name: '小铺',
            ownerAgentId: actorId,
            occupationName: '伙计',
            employeeAgentIds: [peerId],
            status: 'closed',
            foundedAt: 50,
            closedAt: 180,
          },
        },
      };
      break;
    }
    case 'agreement':
      state['agreements'] = {
        agreements: {
          'ag-1': {
            id: 'ag-1',
            proposerId: actorId,
            counterpartyId: peerId,
            text: '农忙时互相帮工',
            legs: [],
            status: 'accepted',
            proposedAt: 190,
            expiresAt: 9_000,
            decidedAt: 195,
          },
        },
        obligations: {},
        cases: {},
        openAgreements: [],
        openObligations: [],
        openCases: [],
      };
      break;
    case 'credit':
      state['agreements'] = {
        agreements: {},
        obligations: {
          'ob-1': {
            id: 'ob-1',
            source: { kind: 'agreement', id: 'ag-1' },
            debtorId: peerId,
            creditorId: actorId,
            content: { kind: 'money', amountCents: 50_000 },
            dueAt: 300,
            graceUntil: 400,
            status: 'defaulted',
            createdAt: 200,
            closedAt: 350,
            defaultedAt: 310,
          },
        },
        cases: {},
        openAgreements: [],
        openObligations: [],
        openCases: [],
      };
      // A loan template marks the obligation as credit rather than an ordinary agreement.
      (state['agreements'] as { agreements: Record<string, unknown> }).agreements['ag-1'] = {
        id: 'ag-1',
        proposerId: actorId,
        counterpartyId: peerId,
        text: '借给阿福五百元',
        templateId: 'private-loan',
        legs: [],
        status: 'accepted',
        proposedAt: 200,
        expiresAt: 9_000,
        decidedAt: 205,
      };
      break;
  }
  return state as unknown as OpenSocietyState;
}

describe('peerFacts context slice', () => {
  test('gathers candidates from every social channel and keeps dual time', () => {
    const { manifest, state: base, ids } = town(4, true);
    const actorId = ids[0]!;
    const peerId = ids[1]!;
    const cases: readonly {
      readonly channel: Parameters<typeof withChannel>[3];
      readonly fact: string;
      readonly summary: string;
    }[] = [
      { channel: 'inPerson', fact: 'inPerson', summary: '明天见' },
      { channel: 'message', fact: 'message-inbox', summary: '周三还钱' },
      { channel: 'gift', fact: 'ledger-v1', summary: '用途：随礼' },
      { channel: 'activity', fact: 'activity-v1', summary: '结婚' },
      { channel: 'household', fact: 'household', summary: '伴侣' },
      { channel: 'follow', fact: 'follow', summary: '关注了你' },
      { channel: 'contact', fact: 'contact-book', summary: '通讯录' },
      { channel: 'encounter', fact: 'encounterRecall', summary: '偶遇' },
      { channel: 'employment', fact: 'employment', summary: '已离职' },
      { channel: 'agreement', fact: 'agreement', summary: '互相帮工' },
      { channel: 'credit', fact: 'credit', summary: '已违约' },
    ];
    for (const entry of cases) {
      const state = withChannel(base, actorId, peerId, entry.channel);
      const slice = buildPeerFactsContext(state, manifest, actorId);
      const peer = slice?.peers.find((candidate) => candidate.peerId === peerId);
      expect(peer, entry.channel).toBeDefined();
      const fact = peer?.facts.find((candidate) => candidate.channel === entry.fact);
      expect(fact, `${entry.channel} -> ${entry.fact}`).toBeDefined();
      expect(fact?.summary).toContain(entry.summary);
      expect(typeof fact?.occurredAt).toBe('number');
      expect(typeof fact?.learnedAt).toBe('number');
      if (entry.channel === 'employment') {
        expect(fact?.invalidatedAt).toBe(180);
        expect(peer?.relationTags).not.toContain('员工');
      }
    }
  });

  test('context key appears only under resident-memory-v2 and keeps facts bounded per wake', () => {
    const on = town(10, true);
    const actorId = on.ids[0]!;
    const state = withChannel(on.state, actorId, on.ids[1]!, 'inPerson');
    const context = buildOpenResidentContext(
      state,
      on.manifest,
      actorId,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    const peerFacts = context.peerFacts as {
      version: string;
      viewerId: string;
      peers: { peerId: string; facts: unknown[] }[];
    };
    expect(peerFacts.version).toBe('peer-fact-ledger-v1');
    expect(peerFacts.viewerId).toBe(actorId);
    expect(peerFacts.peers.map((peer) => peer.peerId)).toContain(on.ids[1]!);

    const off = town(4, false);
    const legacyState = withChannel(off.state, off.ids[0]!, off.ids[1]!, 'inPerson');
    const legacy = buildOpenResidentContext(
      legacyState,
      off.manifest,
      off.ids[0]!,
      policies,
      undefined,
      40,
    ) as Record<string, unknown>;
    expect('peerFacts' in legacy).toBe(false);

    // More candidates than the cap, and many facts per peer, still stay bounded.
    const contacts: Record<string, unknown> = {};
    for (let index = 1; index < on.ids.length; index++)
      contacts[`contact-${index}`] = {
        version: 'contact-book-v1',
        ownerId: actorId,
        contactId: on.ids[index]!,
        source: 'met',
        sourceFactId: `fact-${index}`,
        addedAt: 100 + index,
      };
    const many = {
      ...on.state,
      w2b: { families: { contacts: { entries: contacts } } },
    } as unknown as OpenSocietyState;
    const bounded = buildPeerFactsContext(many, on.manifest, actorId)!;
    expect(bounded.peers.length).toBeLessThanOrEqual(PEER_FACTS_CONTEXT_MAX_PEERS);
    expect(bounded.peers.length).toBe(PEER_FACTS_CONTEXT_MAX_PEERS);
    for (const peer of bounded.peers)
      expect(peer.facts.length).toBeLessThanOrEqual(PEER_FACTS_CONTEXT_FACTS_PER_PEER);
  });

  test('a private message or whisper never enters a third resident ledger', () => {
    const { manifest, state: base, ids } = town(3, true);
    const actorId = ids[0]!;
    const peerId = ids[1]!;
    const thirdId = ids[2]!;
    const withMessage = withChannel(base, actorId, peerId, 'message');
    const state = {
      ...withMessage,
      inPerson: {
        version: 'resident-in-person-v1',
        statements: {
          'whisper-1': {
            id: 'whisper-1',
            speakerId: actorId,
            recipientIds: [peerId],
            locationId: 'loc-1',
            at: 150,
            chars: 12,
            content: '秘密：存了三百元',
            whisper: true,
            overheardBy: [thirdId],
          },
        },
      },
    } as unknown as OpenSocietyState;
    const actorSlice = buildPeerFactsContext(state, manifest, actorId)!;
    expect(
      actorSlice.peers
        .find((peer) => peer.peerId === peerId)
        ?.facts.map((fact) => fact.summary)
        .join('\n'),
    ).toContain('周三还钱');
    const thirdSlice = buildPeerFactsContext(state, manifest, thirdId);
    expect(JSON.stringify(thirdSlice)).not.toContain('周三还钱');
    expect(JSON.stringify(thirdSlice)).not.toContain('存了三百元');
    const bystanderFact = thirdSlice?.peers
      .find((peer) => peer.peerId === actorId)
      ?.facts.find((fact) => fact.channel === 'inPerson');
    expect(bystanderFact?.summary).toContain('低声说话');
  });
});
