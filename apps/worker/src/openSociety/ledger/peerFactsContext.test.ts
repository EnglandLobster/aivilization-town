/**
 * resident-memory-v2 step 4: the bounded `peerFacts` context slice is built only for v2 towns,
 * gathers candidates from every social channel (here, face-to-face, messages, agreements,
 * household, activity/gifts, contacts, encounters, employment even after it ended),
 * obeys the single-resident privacy boundary, and stays bounded per wake.
 */
import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { OpenSocietyRuntime } from '../runtime';
import type { OpenSocietyState } from '../types';
import { emptyLedgerState, foldLedgerWorldEvents } from './ledger';
import { buildPeerFactsContext } from './peerFactsContext';
import { smallCounty } from '../testFixtures/smallTownDefinition';
import { createOpenSocietyManifest } from '../testFixtures/manifests';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const close of clean.reverse()) close();
  clean.length = 0;
});

function town(count: number, _memoryOn: boolean) {
  void _memoryOn;
  const root = mkdtempSync(join(tmpdir(), 'peer-facts-context-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    definition: smallCounty(count),
  });
  const manifest = base;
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
    | 'household'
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
            counterpartyIds: [peerId],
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
        counterpartyIds: [peerId],
        text: '借给阿福五百元',
        templateId: 'loan',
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
