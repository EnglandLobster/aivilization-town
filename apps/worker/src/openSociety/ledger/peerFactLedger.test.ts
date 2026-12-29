import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { emptyLedgerState, foldLedgerWorldEvents } from './ledger';
import { buildPeerFactLedger, type PeerFactLedger, type PeerFactSummary } from './peerFactLedger';

const manifest = {
  residents: [
    { id: 'alice', displayName: '爱丽丝', background: 'founder', acquaintances: [] },
    { id: 'bob', displayName: '鲍勃', background: 'founder', acquaintances: [] },
    { id: 'carol', displayName: '卡罗尔', background: 'founder', acquaintances: [] },
    { id: 'dave', displayName: '戴夫', background: 'founder', acquaintances: [] },
    { id: 'erin', displayName: '艾琳', background: 'founder', acquaintances: [] },
  ],
} as unknown as OpenSocietyManifest;

const evt = (id: string, type: string, payload: unknown, occurredAt: number): WorldEvent =>
  ({ id, type, payload, occurredAt }) as unknown as WorldEvent;

function fixtureLedger() {
  const giftTx = createMoneyTransfer({
    transactionId: 'tx-gift',
    reason: 'payments.transfer',
    from: economicAccount('agent', 'alice'),
    to: economicAccount('agent', 'bob'),
    amount: 20_000,
  });
  const events: WorldEvent[] = [
    evt(
      'ev-gift',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [
          {
            type: 'PaymentReceiptRecorded',
            receipt: {
              id: 'tx-gift:receipt',
              fromId: 'alice',
              toId: 'bob',
              amount: 20_000,
              note: '随礼',
              at: 115,
              purpose: 'gift',
              ref: 'activity-wedding',
            },
          },
        ],
        transactions: [giftTx],
        stockTransfers: [],
      },
      115,
    ),
    evt(
      'ev-goods',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [],
        transactions: [],
        stockTransfers: [{ from: 'bob', to: 'alice', commodity: '米', quantity: 2 }],
      },
      145,
    ),
  ];
  return foldLedgerWorldEvents(emptyLedgerState(), events);
}

function baseState(): Record<string, unknown> {
  return {
    ledger: fixtureLedger(),
    residents: {},
    world: {
      clock: { now: 1_000 },
      agents: {
        alice: {
          agentId: 'alice',
          residenceLocationId: 'home-1',
          registration: { displayName: '爱丽丝' },
        },
        bob: {
          agentId: 'bob',
          residenceLocationId: 'home-1',
          registration: { displayName: '鲍勃' },
        },
        carol: {
          agentId: 'carol',
          residenceLocationId: 'home-2',
          registration: { displayName: '卡罗尔' },
        },
        dave: {
          agentId: 'dave',
          residenceLocationId: 'home-3',
          registration: { displayName: '戴夫' },
        },
        erin: {
          agentId: 'erin',
          residenceLocationId: 'home-4',
          registration: { displayName: '艾琳' },
        },
      },
      locations: {
        'home-1': { name: '东屋' },
        'home-2': { name: '南屋' },
        'home-3': { name: '西屋' },
        'home-4': { name: '北屋' },
      },
      enterprises: {
        shop: {
          enterpriseId: 'shop',
          name: '小铺',
          ownerAgentId: 'alice',
          occupationName: '伙计',
          employeeAgentIds: ['bob', 'carol'],
          status: 'active',
          foundedAt: 50,
        },
        'old-shop': {
          enterpriseId: 'old-shop',
          name: '旧铺',
          ownerAgentId: 'alice',
          occupationName: '学徒',
          employeeAgentIds: ['dave'],
          status: 'closed',
          foundedAt: 600,
          closedAt: 700,
        },
      },
      bank: {
        balance: 0,
        deposits: {},
        creditHistoryByAgent: {},
        loans: {
          'loan-alice': {
            loanId: 'loan-alice',
            borrowerAgentId: 'alice',
            principal: 100_000,
            dailyInterestRate: 0.001,
            termDays: 30,
            issuedAt: 215,
            accruedInterest: 0,
            lastAccrualAt: 400,
            missedPayments: 1,
            status: 'active',
          },
          'loan-bob': {
            loanId: 'loan-bob',
            borrowerAgentId: 'bob',
            principal: 50_000,
            dailyInterestRate: 0.001,
            termDays: 30,
            issuedAt: 215,
            accruedInterest: 0,
            lastAccrualAt: 410,
            missedPayments: 0,
            status: 'repaid',
          },
        },
      },
      residentCommerce: {
        orders: {
          'order-1': {
            id: 'order-1',
            offerId: 'offer-1',
            offerRevision: 1,
            sellerId: 'bob',
            buyerId: 'alice',
            kind: 'goods',
            commodity: '米',
            terms: '送到门口',
            quantity: 5,
            total: 15_000,
            revision: 3,
            status: 'settled',
            escrow: 0,
            stockHeld: 0,
            paid: 15_000,
            refunded: 0,
            delivered: true,
            at: 240,
            deliveredAt: 260,
            settlement: {
              version: 'order-settlement-v1',
              authorId: 'alice',
              refundAmount: 0,
              terms: '已收货',
              orderRevision: 3,
              status: 'accepted',
              at: 280,
            },
            statements: [{ authorId: 'alice', kind: 'note', content: '收到', at: 270 }],
          },
          'order-2': {
            id: 'order-2',
            offerId: 'offer-2',
            offerRevision: 1,
            sellerId: 'carol',
            buyerId: 'bob',
            kind: 'goods',
            commodity: '布',
            terms: '私单',
            quantity: 1,
            total: 3_000,
            revision: 2,
            status: 'cancelled',
            escrow: 0,
            stockHeld: 0,
            paid: 0,
            refunded: 0,
            delivered: false,
            at: 250,
            statements: [],
          },
        },
      },
    },
    agreements: {
      agreements: {
        'agreement-credit': {
          id: 'agreement-credit',
          proposerId: 'alice',
          counterpartyIds: ['bob'],
          text: '借给鲍勃五百元',
          templateId: 'loan',
          legs: [],
          status: 'accepted',
          proposedAt: 300,
          expiresAt: 9_000,
          decidedAt: 305,
        },
        'agreement-help': {
          id: 'agreement-help',
          proposerId: 'alice',
          counterpartyIds: ['bob'],
          text: '农忙时互相帮工',
          legs: [],
          status: 'accepted',
          proposedAt: 320,
          expiresAt: 9_000,
          decidedAt: 330,
        },
        'agreement-employ': {
          id: 'agreement-employ',
          proposerId: 'alice',
          counterpartyIds: ['bob'],
          text: '来小铺当店员',
          legs: [
            {
              kind: 'employ',
              from: 'alice',
              to: 'bob',
              enterpriseId: 'shop',
              occupation: '店员',
              dailyCents: 5_000,
              everyMs: 86_400_000,
              until: 2_000,
            },
          ],
          status: 'accepted',
          proposedAt: 55,
          expiresAt: 9_000,
          decidedAt: 60,
        },
      },
      obligations: {
        'obligation-credit': {
          id: 'obligation-credit',
          source: { kind: 'agreement', id: 'agreement-credit' },
          debtorId: 'bob',
          creditorId: 'alice',
          content: { kind: 'money', amountCents: 50_000 },
          dueAt: 500,
          graceUntil: 550,
          status: 'defaulted',
          createdAt: 310,
          closedAt: 460,
          defaultedAt: 450,
        },
        'obligation-goods': {
          id: 'obligation-goods',
          source: { kind: 'agreement', id: 'agreement-help' },
          debtorId: 'alice',
          creditorId: 'bob',
          content: { kind: 'goods', commodity: '菜', quantity: 3 },
          dueAt: 400,
          graceUntil: 420,
          status: 'fulfilled',
          createdAt: 325,
          closedAt: 340,
          defaultedAt: 335,
        },
      },
      cases: {
        'case-1': {
          id: 'case-1',
          filerId: 'alice',
          respondentId: 'bob',
          subject: { kind: 'obligation', id: 'obligation-credit' },
          claim: '追讨欠款',
          judgeId: 'carol',
          judgeKind: 'court',
          status: 'ruled',
          filedAt: 350,
          ruling: {
            text: '鲍勃应偿还欠款',
            remedies: [{ kind: 'transfer', from: 'bob', to: 'alice', amountCents: 50_000 }],
            at: 360,
          },
        },
      },
      openAgreements: [],
      openObligations: [],
      openCases: [],
    },
    households: {
      version: 'household-registry-v1',
      partnerships: {
        p1: {
          id: 'p1',
          memberIds: ['alice', 'bob'],
          since: 70,
          status: 'active',
        },
        p2: {
          id: 'p2',
          memberIds: ['alice', 'dave'],
          since: 90,
          status: 'ended',
          endedAt: 95,
        },
      },
      kin: {
        k1: {
          id: 'k1',
          memberIds: ['alice', 'carol'],
          registeredAt: 75,
        },
      },
    },
    reviews: {
      version: 'attested-reviews-v1',
      reviews: {
        'attested-review-1': {
          id: 'attested-review-1',
          fact: { kind: 'payment', sourceId: 'tx-gift' },
          authorId: 'alice',
          subjectId: 'bob',
          at: 290,
          revision: 1,
          text: '随礼很周到',
          stars: 5,
        },
      },
      replies: {},
    },
    information: {
      spaces: {},
      documents: {},
      history: {},
      messages: {
        m1: {
          id: 'm1',
          senderId: 'alice',
          recipientId: 'bob',
          content: '借你的钱月底还',
          sentAt: 120,
          readAt: 125,
        },
        m2: {
          id: 'm2',
          senderId: 'bob',
          recipientId: 'alice',
          content: '好的，记得带伞',
          sentAt: 130,
        },
        m3: {
          id: 'm3',
          senderId: 'carol',
          recipientId: 'bob',
          content: '只给鲍勃的悄悄话',
          sentAt: 140,
        },
      },
    },
    inPerson: {
      version: 'resident-in-person-v1',
      statements: {
        s1: {
          id: 's1',
          speakerId: 'alice',
          recipientIds: ['bob'],
          locationId: 'home-1',
          at: 150,
          chars: 6,
          content: '今晚来吃饭',
          overheardBy: ['carol'],
        },
        s2: {
          id: 's2',
          speakerId: 'bob',
          recipientIds: ['alice'],
          locationId: 'home-1',
          at: 160,
          chars: 7,
          content: '其实我有点怕',
          whisper: true,
          overheardBy: ['carol'],
        },
      },
    },
    w2b: {
      families: {
        encounters: {
          sightings: {
            alice: {
              bob: { metCount: 3, lastSeenAt: 170, lastPlaceId: 'home-1' },
            },
            carol: {
              bob: { metCount: 9, lastSeenAt: 180 },
            },
          },
        },
        contacts: {
          entries: {
            'alice/bob': {
              version: 'contact-book-v1',
              ownerId: 'alice',
              contactId: 'bob',
              source: 'face-to-face-exchange',
              sourceFactId: 's1',
              addedAt: 110,
            },
          },
        },
      },
    },
  };
}

function makeState(overrides: Record<string, unknown> = {}): OpenSocietyState {
  return { ...baseState(), ...overrides } as unknown as OpenSocietyState;
}

function summaryFor(ledger: PeerFactLedger, peerId: string): PeerFactSummary {
  const found = ledger.peers.find((peer) => peer.peerId === peerId);
  if (found === undefined) throw new Error(`missing peer ${peerId}`);
  return found;
}

describe('buildPeerFactLedger', () => {
  test('keeps one resident cognitive boundary: a third party sees none of A-B private facts', () => {
    const state = makeState();
    const erin = buildPeerFactLedger(state, manifest, 'erin');
    const privateSourceIds = new Set([
      'tx-gift',
      'ev-goods:stock:0',
      'order-1',
      'agreement-help',
      'obligation-credit',
      'obligation-goods',
      'case-1',
      'p1',
      'p2',
      'k1',
      'attested-review-1',
      'm1',
      'm2',
      'm3',
      's1',
      's2',
      'contact:alice:bob',
      'encounter:alice:bob',
      'employment:old-shop:alice:dave',
    ]);
    expect(erin.peers).toEqual([]);
    expect(privateSourceIds.size).toBeGreaterThan(0);

    // Whisper bystander knows it was said, never the words; the unrelated resident knows nothing.
    const carolLedger = buildPeerFactLedger(state, manifest, 'carol');
    const carolS2 = carolLedger.peers
      .flatMap((peer) => peer.facts)
      .find((fact) => fact.sourceId === 's2')!;
    expect(carolS2.summary).toBe('你看见鲍勃低声说话，没有听见内容');
    expect(carolS2.summary).not.toContain('其实我有点怕');
    expect(erin.peers.flatMap((peer) => peer.facts).some((fact) => fact.sourceId === 's2')).toBe(
      false,
    );

    // Both sides of a private exchange see the same facts from their own side.
    const aliceLedger = buildPeerFactLedger(state, manifest, 'alice');
    const bobLedger = buildPeerFactLedger(state, manifest, 'bob');
    const aliceBob = summaryFor(aliceLedger, 'bob');
    const bobAlice = summaryFor(bobLedger, 'alice');
    const mutual = [
      'tx-gift',
      'ev-goods:stock:0',
      'order-1',
      'agreement-help',
      'obligation-credit',
      'obligation-goods',
      'case-1',
      'p1',
      'attested-review-1',
      'm1',
      'm2',
      's1',
      's2',
    ];
    for (const sourceId of mutual) {
      expect(aliceBob.facts.some((fact) => fact.sourceId === sourceId)).toBe(true);
      expect(bobAlice.facts.some((fact) => fact.sourceId === sourceId)).toBe(true);
    }
    // The contact book is per owner: Alice added Bob, Bob did not add Alice.
    expect(bobAlice.relationTags).toEqual(['伴侣', '雇主', '同户']);
    const bobRuling = bobAlice.facts.find((fact) => fact.channel === 'court-ruling')!;
    expect(bobRuling.summary).toContain('爱丽丝就「追讨欠款」起诉你');
    const bobEmployment = bobAlice.facts.find((fact) => fact.channel === 'employment')!;
    expect(bobEmployment.summary).toContain('你在「小铺」为爱丽丝工作');
    const bobCredit = bobAlice.facts.find((fact) => fact.channel === 'credit')!;
    expect(bobCredit.summary).toContain('你向爱丽丝借入 500 元');
    const bobMessage = bobAlice.facts.find(
      (fact) => fact.channel === 'message-inbox' && fact.sourceId === 'm1',
    )!;
    expect(bobMessage.summary).toContain('爱丽丝向你发送私信：借你的钱月底还');
  });

  test('weaker-side updates and judge visibility', () => {
    const state = makeState();
    const bobLedger = buildPeerFactLedger(state, manifest, 'bob');
    const aliceByBob = summaryFor(bobLedger, 'alice');
    const whisper = aliceByBob.facts.find((fact) => fact.sourceId === 's2')!;
    expect(whisper.summary).toBe('你当面对爱丽丝低声说：其实我有点怕');
    // The judge sees the case with both parties, but no private messages between them.
    const carolLedger = buildPeerFactLedger(state, manifest, 'carol');
    const aliceByCarol = summaryFor(carolLedger, 'alice');
    const bobByCarol = summaryFor(carolLedger, 'bob');
    expect(aliceByCarol.facts.some((fact) => fact.channel === 'court-ruling')).toBe(true);
    expect(bobByCarol.facts.some((fact) => fact.channel === 'court-ruling')).toBe(true);
    expect(aliceByCarol.facts.some((fact) => fact.sourceId === 'm1')).toBe(false);
    expect(bobByCarol.facts.some((fact) => fact.sourceId === 'm2')).toBe(false);
  });
});
