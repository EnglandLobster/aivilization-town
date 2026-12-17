import { createMoneyTransfer, economicAccount } from '@aivilization/economy';
import {
  householdCareAccountingTransaction,
  residentialUpkeepAccountingTransaction,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { describe, expect, test } from 'vitest';
import { committedWorldEventFlows } from '../moneyBoundaryFlows';
import {
  emptyLedgerState,
  foldLedgerWorldEvents,
  ledgerAccountsOf,
  ledgerGoodsEntries,
  ledgerGoodsViewsFor,
  ledgerMoneyEntries,
  ledgerMoneyEntriesByPurpose,
  ledgerMoneyViewsFor,
  normalizeLedgerState,
  LEDGER_PAGE_COUNT,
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
  const careTx = householdCareAccountingTransaction({
    eventId: 'care-1',
    payerId: 'alice',
    beneficiaryId: 'bob',
    amount: 4_000,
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
    evt(
      'care-1',
      'HouseholdCareTransferred',
      {
        payerId: 'alice',
        beneficiaryId: 'bob',
        amount: 4_000,
        payerPreviousBalance: 47_000,
        payerNextBalance: 43_000,
        beneficiaryPreviousBalance: 20_000,
        beneficiaryNextBalance: 24_000,
        reason: 'household-care-payment',
        transactions: [careTx],
      },
      300,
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

describe('generic ledger-v2 fold and views', () => {
  test('folds every accounting transaction and real goods transfer once, with no second book', () => {
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const money = Object.fromEntries(ledgerMoneyEntries(ledger).map((entry) => [entry.id, entry]));
    const goods = Object.fromEntries(ledgerGoodsEntries(ledger).map((entry) => [entry.id, entry]));
    expect(Object.keys(money).sort()).toEqual(
      ['tx-gift', 'tx-goods', 'tx-wages', 'tx-agreement', 'tx-debt', 'upkeep-1', 'care-1'].sort(),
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
    expect(money['upkeep-1']).toMatchObject({
      eventType: 'ResidentialUpkeepCharged',
      purpose: 'rent',
      entries: [
        { accountId: 'agent:alice', sector: 'agent', amount: -3_000 },
        {
          accountId: 'external:housing-maintenance',
          sector: 'external',
          amount: 3_000,
        },
      ],
    });
    expect(money['care-1']).toMatchObject({
      eventType: 'HouseholdCareTransferred',
      purpose: 'family',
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
    // Folding the same events again is idempotent.
    expect(foldLedgerWorldEvents(ledger, fixtureEvents())).toEqual(ledger);
  });

  test('legacy money events without carried transactions stay absent from the ledger', () => {
    const legacy = evt(
      'legacy-upkeep',
      'ResidentialUpkeepCharged',
      {
        agentId: 'alice',
        residentialTier: 1,
        amount: 3_000,
        unpaidAmount: 0,
        previousBalance: 50_000,
        nextBalance: 47_000,
        reason: 'residential-upkeep',
      },
      10,
    );
    const legacyCare = evt(
      'legacy-care',
      'HouseholdCareTransferred',
      {
        payerId: 'alice',
        beneficiaryId: 'bob',
        amount: 3_000,
        payerPreviousBalance: 47_000,
        payerNextBalance: 44_000,
        beneficiaryPreviousBalance: 20_000,
        beneficiaryNextBalance: 23_000,
        reason: 'household-care-payment',
      },
      11,
    );
    const ledger = foldLedgerWorldEvents(emptyLedgerState(), [legacy, legacyCare]);
    expect(ledger).toEqual(emptyLedgerState());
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
          id: 'upkeep-1:agent:alice',
          direction: 'out',
          amountCents: 3_000,
          counterparty: { kind: 'other', id: 'external:housing-maintenance' },
          purpose: 'rent',
          purposeLabel: '房租',
        }),
        expect.objectContaining({
          id: 'care-1:agent:alice',
          direction: 'out',
          amountCents: 4_000,
          counterparty: { kind: 'resident', id: 'bob' },
          purpose: 'family',
          purposeLabel: '家用',
        }),
      ]),
    );
    expect(all.some((entry) => entry.id === 'tx-agreement:bob')).toBe(false);
    expect(ledgerMoneyViewsFor(state, 'alice', { withPartyId: 'bob' })).toHaveLength(4);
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
    expect(
      ledgerMoneyViewsFor(state, 'alice', { withPartyId: 'bob', purpose: 'family' }).map(
        (entry) => entry.id,
      ),
    ).toEqual(['care-1:agent:alice']);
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

  test('carried upkeep in ResidentTimeSettled is classified once, and legacy settlements keep their map flow', () => {
    const tx = residentialUpkeepAccountingTransaction({
      eventId: 'settle-new',
      agentId: 'alice',
      amount: 30,
    })!;
    const newEvent = evt(
      'settle-new',
      'ResidentTimeSettled',
      {
        policyVersion: 'resident-time-settlement-v1',
        from: 0,
        bodies: {},
        changes: {},
        transactions: [tx],
        upkeep: { alice: 30 },
        shelter: {},
        replaced: { ResidentialUpkeepCharged: 1 },
      },
      50,
    );
    const before = { moneySupply: 1_000 } as unknown as WorldProjection;
    const after = { moneySupply: 970 } as unknown as WorldProjection;
    const newFlows = committedWorldEventFlows({ event: newEvent, before, after });
    expect(newFlows).toHaveLength(1);
    expect(newFlows[0]).toMatchObject({
      transactionId: 'settle-new',
      reason: 'residential-upkeep',
      direction: 'out',
      category: 'services',
      amount: 30,
      accountId: 'external:housing-maintenance',
    });

    const oldEvent = evt(
      'settle-old',
      'ResidentTimeSettled',
      {
        policyVersion: 'resident-time-settlement-v1',
        from: 0,
        bodies: {},
        changes: {},
        transactions: [],
        upkeep: { alice: 30 },
        shelter: {},
        replaced: { ResidentialUpkeepCharged: 1 },
      },
      50,
    );
    const oldFlows = committedWorldEventFlows({ event: oldEvent, before, after });
    expect(oldFlows).toHaveLength(1);
    expect(oldFlows[0]).toMatchObject({
      transactionId: 'settle-old:upkeep:alice',
      reason: 'residential-upkeep',
      direction: 'out',
      category: 'services',
      amount: 30,
    });

    // A combined settlement whose carried upkeep covers only part of the map emits the remainder.
    const partial = evt(
      'settle-partial',
      'ResidentTimeSettled',
      {
        policyVersion: 'resident-time-settlement-v1',
        from: 0,
        bodies: {},
        changes: {},
        transactions: [tx],
        upkeep: { alice: 50 },
        shelter: {},
        replaced: { ResidentialUpkeepCharged: 1 },
      },
      50,
    );
    const partialFlows = committedWorldEventFlows({
      event: partial,
      before: { moneySupply: 1_000 } as unknown as WorldProjection,
      after: { moneySupply: 950 } as unknown as WorldProjection,
    });
    expect(partialFlows.reduce((sum, flow) => sum + flow.amount, 0)).toBe(50);
    expect(partialFlows.some((flow) => flow.transactionId === 'settle-partial:upkeep:alice')).toBe(
      true,
    );
  });

  test('ledger pages are copy-on-write: a new entry clones only its touched page', () => {
    const base = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    expect(base.moneyPages).toHaveLength(LEDGER_PAGE_COUNT);
    const extraTx = createMoneyTransfer({
      transactionId: 'tx-extra',
      reason: 'payments.transfer',
      from: economicAccount('agent', 'alice'),
      to: economicAccount('agent', 'carol'),
      amount: 700,
    });
    const extra = evt(
      'e-extra',
      'ResidentCommerceCommitted',
      {
        policyVersion: 'resident-commerce-v1',
        events: [],
        transactions: [extraTx],
        stockTransfers: [],
      },
      400,
    );
    const next = foldLedgerWorldEvents(base, [extra]);
    const changed = next.moneyPages.flatMap((page, index) =>
      page === base.moneyPages[index] ? [] : [index],
    );
    expect(changed).toHaveLength(1);
    expect(next.goodsPages).toBe(base.goodsPages);
    expect(next.moneyPages[changed[0]!]!['tx-extra']).toMatchObject({ purpose: 'other' });
    // Folding the same events again is a no-op and keeps the state object.
    expect(foldLedgerWorldEvents(next, [extra])).toBe(next);
  });

  test('read views update with a new ledger revision and reuse cached views for the same one', () => {
    const base = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const state = { world, ledger: base };
    const first = ledgerMoneyViewsFor(state, 'bob');
    expect(ledgerMoneyViewsFor(state, 'bob')).toBe(first);
    const giftBefore = ledgerMoneyEntriesByPurpose(base, 'gift');
    expect(ledgerMoneyEntriesByPurpose(base, 'gift')).toBe(giftBefore);
    const extraTx = createMoneyTransfer({
      transactionId: 'tx-extra',
      reason: 'payments.transfer',
      from: economicAccount('agent', 'bob'),
      to: economicAccount('agent', 'alice'),
      amount: 700,
    });
    const next = foldLedgerWorldEvents(base, [
      evt(
        'e-extra',
        'ResidentCommerceCommitted',
        {
          policyVersion: 'resident-commerce-v1',
          events: [
            {
              type: 'PaymentReceiptRecorded',
              receipt: {
                id: 'tx-extra:receipt',
                fromId: 'bob',
                toId: 'alice',
                amount: 700,
                note: '随礼',
                at: 400,
                purpose: 'gift',
              },
            },
          ],
          transactions: [extraTx],
          stockTransfers: [],
        },
        400,
      ),
    ]);
    const nextState = { world, ledger: next };
    const moved = ledgerMoneyViewsFor(nextState, 'bob');
    expect(moved).not.toBe(first);
    expect(moved.some((entry) => entry.id === 'tx-extra:agent:bob')).toBe(true);
    expect(ledgerMoneyEntriesByPurpose(next, 'gift').some((entry) => entry.id === 'tx-extra')).toBe(
      true,
    );
  });

  test('flat ledger-v1 snapshots normalize to the same chunked pages as a fresh fold', () => {
    const fresh = foldLedgerWorldEvents(emptyLedgerState(), fixtureEvents());
    const legacy = {
      version: 'ledger-v1' as const,
      money: Object.fromEntries(ledgerMoneyEntries(fresh).map((entry) => [entry.id, entry])),
      goods: Object.fromEntries(ledgerGoodsEntries(fresh).map((entry) => [entry.id, entry])),
    };
    expect(normalizeLedgerState(legacy)).toEqual(fresh);
    expect(normalizeLedgerState(fresh)).toBe(fresh);
  });
});
