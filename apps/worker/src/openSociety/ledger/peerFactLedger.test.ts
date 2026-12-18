import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import type { WorldEvent } from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import type { OpenSocietyManifest, OpenSocietyState } from '../types';
import { emptyLedgerState, foldLedgerWorldEvents } from './ledger';
import {
  buildPeerFactLedger,
  PEER_FACT_CHANNELS,
  type PeerFactLedger,
  type PeerFactSummary,
} from './peerFactLedger';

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
        market: {
          reviews: {
            'market-review-1': {
              id: 'market-review-1',
              n: 1,
              orderId: 'order-1',
              registerLineId: 'commerce-1',
              reviewerId: 'alice',
              sellerId: 'bob',
              offerId: 'offer-1',
              kind: 'goods',
              commodity: '米',
              stars: 5,
              content: '米很新鲜',
              at: 285,
            },
          },
        },
      },
    },
    agreements: {
      agreements: {
        'agreement-credit': {
          id: 'agreement-credit',
          proposerId: 'alice',
          counterpartyId: 'bob',
          text: '借给鲍勃五百元',
          templateId: 'private-loan',
          legs: [],
          status: 'accepted',
          proposedAt: 300,
          expiresAt: 9_000,
          decidedAt: 305,
        },
        'agreement-help': {
          id: 'agreement-help',
          proposerId: 'alice',
          counterpartyId: 'bob',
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
          counterpartyId: 'bob',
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
          revision: 1,
          status: 'active',
        },
        p2: {
          id: 'p2',
          memberIds: ['alice', 'dave'],
          since: 90,
          revision: 2,
          status: 'ended',
          endedAt: 95,
        },
      },
      proposals: {},
      kin: {
        k1: {
          id: 'k1',
          memberIds: ['alice', 'carol'],
          registeredAt: 75,
          revision: 1,
          status: 'active',
        },
      },
      agreements: {
        ha1: {
          id: 'ha1',
          kind: 'cost-share',
          memberIds: ['alice', 'bob'],
          terms: {},
          signedAt: 80,
          revision: 1,
          status: 'active',
          signedBy: ['alice', 'bob'],
          householdId: 'p1',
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
    followEdges: {
      version: 'resident-follow-v1',
      followers: {
        bob: ['alice'],
        alice: ['carol'],
      },
      cursors: {},
    },
    activity: {
      version: 'activity-v1',
      activities: {
        act1: {
          id: 'act1',
          hostId: 'alice',
          kind: 'wedding',
          title: '我们的喜宴',
          startAt: 200,
          endAt: 220,
          visibility: 'invited',
          createdAt: 185,
          status: 'held',
          heldAt: 200,
        },
        act2: {
          id: 'act2',
          hostId: 'bob',
          kind: 'market-day',
          title: '集市',
          startAt: 230,
          endAt: 240,
          visibility: 'public',
          createdAt: 210,
          status: 'held',
          heldAt: 230,
        },
        act3: {
          id: 'act3',
          hostId: 'bob',
          kind: 'birthday',
          startAt: 205,
          visibility: 'invited',
          createdAt: 190,
          status: 'cancelled',
          cancelledAt: 205,
        },
        act4: {
          id: 'act4',
          hostId: 'carol',
          kind: 'school',
          visibility: 'public',
          startAt: 300,
          createdAt: 250,
          status: 'planned',
        },
      },
      invitations: {
        inv1: {
          id: 'inv1',
          activityId: 'act1',
          hostId: 'alice',
          guestId: 'bob',
          status: 'attending',
          invitedAt: 190,
          respondedAt: 192,
        },
        inv3: {
          id: 'inv3',
          activityId: 'act3',
          hostId: 'bob',
          guestId: 'carol',
          status: 'pending',
          invitedAt: 195,
        },
      },
      occasions: {},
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
  test('aggregates every visible channel by peer with dual timestamps and objective tags', () => {
    const state = makeState();
    const before = JSON.stringify(state);
    const ledger = buildPeerFactLedger(state, manifest, 'alice');
    expect(JSON.stringify(state)).toBe(before);
    expect(ledger.viewerId).toBe('alice');

    const bob = summaryFor(ledger, 'bob');
    const channels = new Set(bob.facts.map((fact) => fact.channel));
    for (const channel of [
      'ledger-v1',
      'order',
      'credit',
      'employment',
      'agreement',
      'court-ruling',
      'review',
      'message-sent',
      'message-inbox',
      'inPerson',
      'encounterRecall',
      'household',
      'follow',
      'contact-book',
      'activity-v1',
    ] as const)
      expect(channels).toContain(channel);
    for (const channel of channels) expect(PEER_FACT_CHANNELS).toContain(channel);

    expect(bob.relationTags).toEqual(['伴侣', '员工', '同户', '通讯录']);
    expect(bob.interactionCount).toBe(bob.facts.length);
    expect(bob.facts.length).toBeGreaterThan(10);
    expect(bob.lastInteractionAt).toBe(Math.max(...bob.facts.map((fact) => fact.occurredAt)));
    for (let index = 1; index < bob.facts.length; index += 1) {
      const prev = bob.facts[index - 1]!;
      const next = bob.facts[index]!;
      expect(prev.occurredAt).toBeLessThanOrEqual(next.occurredAt);
    }
    for (const fact of bob.facts) {
      expect(fact.sourceId.length).toBeGreaterThan(0);
      expect(fact.summary.length).toBeGreaterThan(0);
      expect(fact.learnedAt).toBeLessThanOrEqual(fact.occurredAt);
      expect(fact).not.toHaveProperty('score');
      expect(fact).not.toHaveProperty('stars');
      expect(fact).not.toHaveProperty('rating');
      expect(fact.summary).not.toMatch(/评分|好感|建议|推荐/u);
    }

    const gift = bob.facts.find(
      (fact) => fact.channel === 'ledger-v1' && fact.sourceId === 'tx-gift',
    )!;
    expect(gift.occurredAt).toBe(115);
    expect(gift.learnedAt).toBe(115);
    expect(gift.summary).toContain('你向鲍勃支付 200 元');
    expect(gift.summary).toContain('随礼');
    expect(gift.summary).toContain('activity-wedding');

    const goods = bob.facts.find(
      (fact) => fact.channel === 'ledger-v1' && fact.sourceId === 'ev-goods:stock:0',
    )!;
    expect(goods.summary).toContain('鲍勃交给你 2 米');

    const order = bob.facts.find((fact) => fact.channel === 'order')!;
    expect(order).toMatchObject({
      sourceId: 'order-1',
      occurredAt: 240,
      learnedAt: 240,
      invalidatedAt: 280,
    });
    expect(order.summary).toContain('你向鲍勃下单购买米 5');
    expect(order.summary).toContain('已结清');

    const credit = bob.facts.find((fact) => fact.channel === 'credit')!;
    expect(credit).toMatchObject({
      sourceId: 'obligation-credit',
      occurredAt: 310,
      learnedAt: 310,
      invalidatedAt: 460,
    });
    expect(credit.summary).toContain('你借给鲍勃 500 元（状态：已违约）');
    expect(credit.summary).not.toContain('曾违约');

    const goodsObligation = bob.facts.find(
      (fact) => fact.channel === 'agreement' && fact.sourceId === 'obligation-goods',
    )!;
    expect(goodsObligation.invalidatedAt).toBe(340);
    expect(goodsObligation.summary).toContain('曾违约');

    const employ = bob.facts.find((fact) => fact.channel === 'employment')!;
    expect(employ.sourceId).toBe('agreement:agreement-employ:leg:0');
    expect(employ.summary).toContain('你在「小铺」雇佣鲍勃任店员');
    expect(employ.summary).toContain('在职');
    expect(employ.invalidatedAt).toBeUndefined();

    const ruling = bob.facts.find((fact) => fact.channel === 'court-ruling')!;
    expect(ruling.sourceId).toBe('case-1');
    expect(ruling.occurredAt).toBe(360);
    expect(ruling.summary).toContain('你就「追讨欠款」起诉鲍勃');
    expect(ruling.summary).toContain('鲍勃 向 爱丽丝 支付 500 元');

    const attested = bob.facts.find(
      (fact) => fact.channel === 'review' && fact.sourceId === 'attested-review-1',
    )!;
    expect(attested.summary).toContain('你评价了鲍勃：随礼很周到');
    const marketReview = bob.facts.find(
      (fact) => fact.channel === 'review' && fact.sourceId === 'market-review-1',
    )!;
    expect(marketReview.summary).toContain('你评价了鲍勃的商品：米很新鲜');
    expect(marketReview.summary).not.toContain('星');

    const sent = bob.facts.find((fact) => fact.channel === 'message-sent')!;
    expect(sent).toMatchObject({ sourceId: 'm1', occurredAt: 120, learnedAt: 120 });
    expect(sent.summary).toContain('你向鲍勃发送私信：借你的钱月底还');
    const inbox = bob.facts.find((fact) => fact.channel === 'message-inbox')!;
    expect(inbox).toMatchObject({ sourceId: 'm2', occurredAt: 130, learnedAt: 130 });
    expect(inbox.summary).toContain('鲍勃向你发送私信：好的，记得带伞');

    const direct = bob.facts.find((fact) => fact.channel === 'inPerson' && fact.sourceId === 's1')!;
    expect(direct.summary).toBe('你当面对鲍勃说：今晚来吃饭');
    const whisper = bob.facts.find(
      (fact) => fact.channel === 'inPerson' && fact.sourceId === 's2',
    )!;
    expect(whisper.summary).toBe('鲍勃对你低声说：其实我有点怕');

    const encounter = bob.facts.find((fact) => fact.channel === 'encounterRecall')!;
    expect(encounter).toMatchObject({
      sourceId: 'encounter:alice:bob',
      occurredAt: 170,
      learnedAt: 170,
    });
    expect(encounter.summary).toContain('共 3 次，最近在东屋');

    const householdFacts = bob.facts.filter((fact) => fact.channel === 'household');
    expect(householdFacts.map((fact) => fact.sourceId).sort()).toEqual(['p1']);
    const householdAgreement = bob.facts.find((fact) => fact.sourceId === 'ha1')!;
    expect(householdAgreement.summary).toContain('家庭分摊开销约定');

    const follow = bob.facts.find((fact) => fact.channel === 'follow')!;
    expect(follow.sourceId).toBe('follow:alice:bob');
    expect(follow.summary).toBe('你关注了鲍勃');

    const contact = bob.facts.find((fact) => fact.channel === 'contact-book')!;
    expect(contact).toMatchObject({
      sourceId: 'contact:alice:bob',
      occurredAt: 110,
      learnedAt: 110,
    });
    expect(contact.summary).toContain('你将鲍勃加入通讯录');

    const invitation = bob.facts.find(
      (fact) => fact.channel === 'activity-v1' && fact.sourceId === 'inv1',
    )!;
    expect(invitation).toMatchObject({
      occurredAt: 190,
      learnedAt: 190,
      invalidatedAt: 220,
    });
    expect(invitation.summary).toContain('你邀请鲍勃参加结婚「我们的喜宴」');
    expect(invitation.summary).toContain('活动已举办');

    const publicActivity = bob.facts.find(
      (fact) => fact.channel === 'activity-v1' && fact.sourceId === 'act2',
    )!;
    expect(publicActivity).toMatchObject({
      occurredAt: 230,
      learnedAt: 210,
      invalidatedAt: 240,
    });
    expect(publicActivity.summary).toContain('鲍勃的公开集市活动');

    const carol = summaryFor(ledger, 'carol');
    expect(carol.relationTags).toEqual(['亲戚', '员工']);
    expect(carol.facts.some((fact) => fact.sourceId === 'act4')).toBe(true);

    const dave = summaryFor(ledger, 'dave');
    const endedEmployment = dave.facts.find((fact) => fact.channel === 'employment')!;
    expect(endedEmployment).toMatchObject({
      sourceId: 'employment:old-shop:alice:dave',
      invalidatedAt: 700,
    });
    expect(endedEmployment.summary).toContain('已离职');
    const endedPartnership = dave.facts.find((fact) => fact.sourceId === 'p2')!;
    expect(endedPartnership).toMatchObject({ invalidatedAt: 95 });
    expect(endedPartnership.summary).toContain('关系已结束');
    expect(dave.relationTags).not.toContain('伴侣');
    expect(dave.relationTags).not.toContain('员工');
  });

  test('same person can be employee, debtor, order counterparty and wedding guest without scores or netting', () => {
    const state = makeState();
    const before = JSON.stringify(state);
    const aliceLedger = buildPeerFactLedger(state, manifest, 'alice');
    const bob = summaryFor(aliceLedger, 'bob');
    const channels = new Set(bob.facts.map((fact) => fact.channel));
    // Bob works for Alice, owes her money, sells her goods and invited her to a wedding.
    expect(channels).toContain('employment');
    expect(channels).toContain('credit');
    expect(channels).toContain('order');
    expect(channels).toContain('activity-v1');
    expect(channels).toContain('agreement');
    expect(bob).not.toHaveProperty('score');
    expect(bob).not.toHaveProperty('balance');
    expect(bob.facts.some((fact) => /好感|评分|清算/u.test(fact.summary))).toBe(false);

    // The co-worker side also exists, seen from Carol: sharing an employer tags 同事, no score.
    const carolLedger = buildPeerFactLedger(state, manifest, 'carol');
    const bobByCarol = summaryFor(carolLedger, 'bob');
    expect(bobByCarol.relationTags).toEqual(['同事']);
    expect(bobByCarol.facts.some((fact) => /好感|评分|清算/u.test(fact.summary))).toBe(false);

    // Building the facts never auto-settles a debt or changes the committed state.
    expect(JSON.stringify(buildPeerFactLedger(state, manifest, 'alice'))).toBe(
      JSON.stringify(aliceLedger),
    );
    expect(JSON.stringify(state)).toBe(before);
  });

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
      'ha1',
      'p1',
      'p2',
      'k1',
      'inv1',
      'attested-review-1',
      'market-review-1',
      'm1',
      'm2',
      'm3',
      's1',
      's2',
      'follow:alice:bob',
      'contact:alice:bob',
      'encounter:alice:bob',
      'employment:old-shop:alice:dave',
    ]);
    for (const peer of erin.peers) {
      for (const fact of peer.facts) {
        expect(privateSourceIds.has(fact.sourceId)).toBe(false);
        expect(fact.channel).toBe('activity-v1');
        expect(fact.summary).not.toMatch(/借你的钱月底还|好的，记得带伞|其实我有点怕|只给鲍勃/u);
      }
    }
    // Only the two public activities hosted by Bob and Carol remain visible to Erin.
    expect(erin.peers.map((peer) => peer.peerId)).toEqual(['bob', 'carol']);
    expect(erin.peers.flatMap((peer) => peer.facts.map((fact) => fact.sourceId)).sort()).toEqual([
      'act2',
      'act4',
    ]);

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
      'ha1',
      'p1',
      'inv1',
      'attested-review-1',
      'market-review-1',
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

  test('cancelled activity, weaker-side updates, and judge visibility carry invalidation times', () => {
    const state = makeState();
    const bobLedger = buildPeerFactLedger(state, manifest, 'bob');
    const carolByBob = summaryFor(bobLedger, 'carol');
    const cancelled = carolByBob.facts.find(
      (fact) => fact.channel === 'activity-v1' && fact.sourceId === 'inv3',
    )!;
    expect(cancelled.invalidatedAt).toBe(205);
    expect(cancelled.summary).toContain('活动已取消');

    // Bob is the speaker of the whisper and the host of the public market day.
    const aliceByBob = summaryFor(bobLedger, 'alice');
    const whisper = aliceByBob.facts.find((fact) => fact.sourceId === 's2')!;
    expect(whisper.summary).toBe('你当面对爱丽丝低声说：其实我有点怕');
    const publicActivity = carolByBob.facts.find(
      (fact) => fact.channel === 'activity-v1' && fact.sourceId === 'act4',
    );
    expect(publicActivity).toMatchObject({ occurredAt: 250, learnedAt: 250 });
    expect(publicActivity?.invalidatedAt).toBeUndefined();

    // The judge sees the case with both parties, but no private messages between them.
    const carolLedger = buildPeerFactLedger(state, manifest, 'carol');
    const aliceByCarol = summaryFor(carolLedger, 'alice');
    const bobByCarol = summaryFor(carolLedger, 'bob');
    expect(aliceByCarol.facts.some((fact) => fact.channel === 'court-ruling')).toBe(true);
    expect(bobByCarol.facts.some((fact) => fact.channel === 'court-ruling')).toBe(true);
    expect(aliceByCarol.facts.some((fact) => fact.sourceId === 'm1')).toBe(false);
    expect(bobByCarol.facts.some((fact) => fact.sourceId === 'm2')).toBe(false);
  });

  test('bounds facts with limitPerPeer and filters with peerIds without changing totals', () => {
    const state = makeState();
    const full = buildPeerFactLedger(state, manifest, 'alice');
    // No default per-peer cap: the complete authorised history is returned unless a caller
    // explicitly asks for a presentation limit.
    expect(full.peers.some((peer) => peer.facts.length > 4)).toBe(true);
    expect(full.peers.map((peer) => peer.peerId)).toEqual(
      [...full.peers.map((peer) => peer.peerId)].sort(),
    );

    const limited = buildPeerFactLedger(state, manifest, 'alice', { limitPerPeer: 3 });
    for (const peer of limited.peers) {
      const original = summaryFor(full, peer.peerId);
      expect(peer.facts.length).toBeLessThanOrEqual(3);
      expect(peer.interactionCount).toBe(original.interactionCount);
      expect(peer.lastInteractionAt).toBe(original.lastInteractionAt);
      expect(peer.facts).toEqual(original.facts.slice(Math.max(0, original.facts.length - 3)));
      expect(peer.relationTags).toEqual(original.relationTags);
      expect(peer.peerName).toBe(original.peerName);
    }
    const bobLimited = summaryFor(limited, 'bob');
    expect(bobLimited.facts.length).toBe(3);
    expect(bobLimited.interactionCount).toBeGreaterThan(3);

    const zero = buildPeerFactLedger(state, manifest, 'alice', { limitPerPeer: 0 });
    expect(zero.peers.every((peer) => peer.facts.length === 0)).toBe(true);
    expect(summaryFor(zero, 'bob').interactionCount).toBe(summaryFor(full, 'bob').interactionCount);

    const filtered = buildPeerFactLedger(state, manifest, 'alice', {
      peerIds: ['bob', 'alice', 'not-a-resident'],
    });
    expect(filtered.peers.map((peer) => peer.peerId)).toEqual(['bob']);
    expect(summaryFor(filtered, 'bob')).toEqual(summaryFor(full, 'bob'));

    const onlyDave = buildPeerFactLedger(state, manifest, 'alice', {
      peerIds: ['dave'],
      limitPerPeer: 1,
    });
    expect(onlyDave.peers.map((peer) => peer.peerId)).toEqual(['dave']);
    expect(onlyDave.peers[0]!.facts).toHaveLength(1);
  });

  test('is deterministic across repeated builds and returns identical JSON', () => {
    const state = makeState();
    const first = buildPeerFactLedger(state, manifest, 'alice');
    const second = buildPeerFactLedger(state, manifest, 'alice');
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(first.viewerId).toBe('alice');
    expect(Object.keys(first).sort()).toEqual(['peers', 'viewerId']);
    for (const peer of first.peers) {
      expect(Object.keys(peer).sort()).toEqual([
        'facts',
        'interactionCount',
        'lastInteractionAt',
        'peerId',
        'peerName',
        'relationTags',
      ]);
      for (const fact of peer.facts) {
        const keys = Object.keys(fact).sort();
        expect(
          keys.every((key) =>
            ['channel', 'invalidatedAt', 'learnedAt', 'occurredAt', 'sourceId', 'summary'].includes(
              key,
            ),
          ),
        ).toBe(true);
      }
    }
  });
});
