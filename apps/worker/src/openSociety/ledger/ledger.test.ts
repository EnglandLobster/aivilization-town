import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  residentialUpkeepAccountingTransaction,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import {
  emptyLedgerState,
  foldLedgerWorldEvents,
  ledgerAccountsOf,
  ledgerGoodsViewsFor,
  ledgerMoneyEntries,
  ledgerMoneyViewsFor,
  type LedgerState,
} from './ledger';

const evt = (id: string, type: string, payload: unknown, occurredAt: number): WorldEvent =>
  ({ id, type, payload, occurredAt }) as unknown as WorldEvent;

function fixtureEvents(): WorldEvent[] {
  const giftTx = createMoneyTransfer({
    transactionId: 'tx-gift',
    reason: 'payments.transfer',
    from: economicAccount('agent', 'alice'),
    to: economicAccount('agent', 'bob'),
    amount: 20_000,
  });
  const goodsTx = createMoneyTransfer({
    transactionId: 'tx-goods',
    reason: 'payments.transfer',
    from: economicAccount('agent', 'alice'),
    to: economicAccount('enterprise', 'shop'),
    amount: 5_000,
  });
  const wageTx = createMoneyTransfer({
    transactionId: 'tx-wages',
    reason: 'payments.transfer',
    from: economicAccount('enterprise', 'shop'),
    to: economicAccount('agent', 'bob'),
    amount: 1_500,
  });
  const agreementTx = createMoneyTransfer({
    transactionId: 'tx-agreement',
    reason: 'agreement-obligation',
    from: economicAccount('agent', 'bob'),
    to: economicAccount('agent', 'carol'),
    amount: 1_000,
  });
  const debtTx = createMoneyTransfer({
    transactionId: 'tx-debt',
    reason: 'payments.transfer',
    from: economicAccount('agent', 'bob'),
    to: economicAccount('agent', 'alice'),
    amount: 1_000,
  });
  const upkeepTx = residentialUpkeepAccountingTransaction({
    eventId: 'upkeep-1',
    agentId: 'alice',
    amount: 3_000,
  })!;
  const receipt = (
    id: string,
    fromId: string,
    toId: string,
    amount: number,
    purpose: string,
    note: string,
    ref?: string,
  ) => ({
    type: 'PaymentReceiptRecorded',
    receipt: {
      id,
      fromId,
      toId,
      amount,
      note,
      at: 100,
      purpose,
      ...(ref === undefined ? {} : { ref }),
    },
  });
  return [
    evt(
      'e-gift',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [receipt('tx-gift:receipt', 'alice', 'bob', 20_000, 'gift', '随礼', 'A1')],
        transactions: [giftTx],
        stockTransfers: [],
      },
      100,
    ),
    evt(
      'e-goods',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [receipt('tx-goods:receipt', 'alice', 'enterprise:shop', 5_000, 'goods', '货款')],
        transactions: [goodsTx],
        stockTransfers: [
          { from: 'bob', to: 'shop', toKind: 'enterprise', commodity: '米', quantity: 2 },
        ],
      },
      110,
    ),
    evt(
      'e-wages',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [
          receipt('tx-wages:receipt', 'enterprise:shop', 'bob', 1_500, 'wages', '工钱', 'job-1'),
        ],
        transactions: [wageTx],
        stockTransfers: [],
      },
      120,
    ),
    evt(
      'e-agreement',
      'ResidentAgreementSettled',
      {
        policyVersion: 'agreement-settlement-v1',
        ref: 'agreement-1',
        reason: 'obligation',
        transfers: [{ from: 'bob', to: 'carol', amount: 1_000, transaction: agreementTx }],
        goods: [
          { from: 'bob', to: 'alice', commodity: '酒', quantity: 3 },
          { from: 'bob', to: 'carol', commodity: '烟', quantity: 1 },
        ],
      },
      130,
    ),
    evt(
      'e-resource',
      'ResourceTransferred',
      {
        sourceAgentId: 'alice',
        targetAgentId: 'bob',
        commodityName: '鸡',
        quantity: 1,
        note: '送礼',
      },
      140,
    ),
    evt(
      'e-debt',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [receipt('tx-debt:receipt', 'bob', 'alice', 1_000, 'debt', '还钱')],
        transactions: [debtTx],
        stockTransfers: [],
      },
      150,
    ),
    evt(
      'upkeep-1',
      'ResidentialUpkeepCharged',
      {
        agentId: 'alice',
        residentialTier: 1,
        amount: 3_000,
        unpaidAmount: 0,
        previousBalance: 50_000,
        nextBalance: 47_000,
        reason: 'residential-upkeep',
        transactions: [upkeepTx],
      },
      200,
    ),
  ];
}

const world = {
  enterprises: {
    shop: { enterpriseId: 'shop', ownerAgentId: 'alice', status: 'active' },
    closed: { enterpriseId: 'closed', ownerAgentId: 'alice', status: 'closed' },
    other: { enterpriseId: 'other', ownerAgentId: 'bob', status: 'active' },
  },
} as unknown as WorldProjection;

const UPKEEP = 'day-0:residential-upkeep:agent/agent:alice|external/external:housing-maintenance';

const goodsEntries = (ledger: LedgerState) =>
  ledger.goodsPages.flatMap((page) => Object.values(page));

describe('generic ledger-v2 fold and views', () => {
  test('folds every accounting transaction and real goods transfer once, with no second book', () => {
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const money = Object.fromEntries(ledgerMoneyEntries(ledger).map((entry) => [entry.id, entry]));
    const goods = Object.fromEntries(goodsEntries(ledger).map((entry) => [entry.id, entry]));
    expect(Object.keys(money).sort()).toEqual(
      ['tx-gift', 'tx-goods', 'tx-wages', 'tx-agreement', 'tx-debt', UPKEEP].sort(),
    );
    expect(money['tx-gift']).toMatchObject({
      reason: 'payments.transfer',
      purpose: 'gift',
      note: '随礼',
      ref: 'A1',
      eventId: 'e-gift',
      entries: [
        { accountId: 'agent:alice', sector: 'agent', amount: -20_000 },
        { accountId: 'agent:bob', sector: 'agent', amount: 20_000 },
      ],
    });
    expect(money[UPKEEP]).toMatchObject({
      eventType: 'ResidentialUpkeepCharged',
      purpose: 'fee',
      note: '住处的维护费',
      entries: [
        { accountId: 'agent:alice', sector: 'agent', amount: -3_000 },
        {
          accountId: 'external:housing-maintenance',
          sector: 'external',
          amount: 3_000,
        },
      ],
    });
    expect(money['tx-agreement']).toMatchObject({
      eventType: 'ResidentAgreementSettled',
      purpose: 'debt',
    });

    expect(Object.keys(goods).sort()).toEqual(
      [
        'e-goods:stock:0',
        'e-agreement:goods:0',
        'e-agreement:goods:1',
        'e-resource:goods:0',
      ].sort(),
    );
    expect(goods['e-goods:stock:0']).toMatchObject({
      fromId: 'bob',
      toId: 'enterprise:shop',
      commodity: '米',
      quantity: 2,
    });
    expect(goods['e-agreement:goods:0']).toMatchObject({
      fromId: 'bob',
      toId: 'alice',
      commodity: '酒',
      quantity: 3,
    });
    // What somebody did is in the book once; what the clock pays comes to a day's sum.
    const isUpkeep = ({ type }: WorldEvent) => type === 'ResidentialUpkeepCharged';
    const upkeep = fixtureEvents().filter(isUpkeep);
    const did = fixtureEvents().filter((event) => !isUpkeep(event));
    expect(foldLedgerWorldEvents(ledger, did)).toEqual(ledger);
    const later = ledgerMoneyEntries(foldLedgerWorldEvents(ledger, upkeep));
    expect(later).toHaveLength(6);
    expect(later.find(({ id }) => id === UPKEEP)?.entries[0]?.amount).toBe(-6_000);
  });

  test('a resident reads personal and owned-enterprise money movements, filtered by party or purpose', () => {
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const state = { world, ledger };
    expect([...ledgerAccountsOf(world, 'alice')].sort()).toEqual([
      'agent:alice',
      'enterprise:closed',
      'enterprise:shop',
    ]);
    const all = ledgerMoneyViewsFor(state, 'alice');
    expect(all).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'tx-gift:agent:alice',
          direction: 'out',
          amountCents: 20_000,
          counterparty: { kind: 'resident', id: 'bob' },
          purpose: 'gift',
          purposeLabel: '随礼',
          note: '随礼',
          ref: 'A1',
          accountId: 'agent:alice',
        }),
        expect.objectContaining({
          id: 'tx-wages:enterprise:shop',
          direction: 'out',
          amountCents: 1_500,
          counterparty: { kind: 'resident', id: 'bob' },
          purpose: 'wages',
          purposeLabel: '工钱',
          accountId: 'enterprise:shop',
        }),
        expect.objectContaining({
          id: 'tx-debt:agent:alice',
          direction: 'in',
          amountCents: 1_000,
          counterparty: { kind: 'resident', id: 'bob' },
          purpose: 'debt',
        }),
        expect.objectContaining({
          id: `${UPKEEP}:agent:alice`,
          direction: 'out',
          amountCents: 3_000,
          counterparty: { kind: 'other', id: 'external:housing-maintenance' },
          purpose: 'fee',
          purposeLabel: '费用',
        }),
      ]),
    );
    expect(all.some((entry) => entry.id === 'tx-agreement:bob')).toBe(false);
    expect(ledgerMoneyViewsFor(state, 'alice', { withPartyId: 'bob' })).toHaveLength(3);
    expect(ledgerMoneyViewsFor(state, 'alice', { withPartyId: 'enterprise:shop' })).toEqual([
      expect.objectContaining({
        id: 'tx-goods:agent:alice',
        counterparty: { kind: 'enterprise', id: 'shop' },
        purpose: 'goods',
      }),
    ]);
    expect(ledgerMoneyViewsFor(state, 'alice', { withPartyId: 'shop' })).toHaveLength(1);
    expect(
      ledgerMoneyViewsFor(state, 'alice', { purpose: 'gift' }).map((entry) => entry.id),
    ).toEqual(['tx-gift:agent:alice']);
  });

  test('a resident reads goods movements in both directions, including in-person and agreement transfers', () => {
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const state = { world, ledger };
    const all = ledgerGoodsViewsFor(state, 'alice');
    expect(all).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'e-goods:stock:0',
          direction: 'in',
          counterparty: { kind: 'resident', id: 'bob' },
          commodity: '米',
          quantity: 2,
        }),
        expect.objectContaining({
          id: 'e-agreement:goods:0',
          direction: 'in',
          counterparty: { kind: 'resident', id: 'bob' },
          commodity: '酒',
          quantity: 3,
        }),
        expect.objectContaining({
          id: 'e-resource:goods:0',
          direction: 'out',
          counterparty: { kind: 'resident', id: 'bob' },
          commodity: '鸡',
          quantity: 1,
          note: '送礼',
        }),
      ]),
    );
    expect(all.some((entry) => entry.id === 'e-agreement:goods:1')).toBe(false);
    expect(ledgerGoodsViewsFor(state, 'alice', { withPartyId: 'bob' })).toHaveLength(3);
    expect(ledgerGoodsViewsFor(state, 'alice', { withPartyId: 'carol' })).toHaveLength(0);
  });
});
