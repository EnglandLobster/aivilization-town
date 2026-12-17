import { expect, test } from 'vitest';
import {
  applyCommerceEvent,
  emptyCommerceState,
  type CommerceCommand,
  type CommercePorts,
  type PaymentPartyPort,
} from './model';
import { decideCommerce } from './aggregate';

type Party = { readonly sector: 'agent' | 'enterprise' | 'treasury'; readonly owner: string };

function harness() {
  const balances: Record<string, number> = {
    'agent:alice': 100_000,
    'agent:bob': 10_000,
    'enterprise:shop': 50_000,
    'enterprise:factory': 5_000,
    'treasury:public-treasury': 20_000,
  };
  const parties: Record<string, Party> = {
    alice: { sector: 'agent', owner: 'alice' },
    bob: { sector: 'agent', owner: 'bob' },
    'enterprise:shop': { sector: 'enterprise', owner: 'shop' },
    'enterprise:factory': { sector: 'enterprise', owner: 'factory' },
    public: { sector: 'treasury', owner: 'public-treasury' },
  };
  const paymentParty: PaymentPartyPort = {
    exists: (id) => {
      if (id === 'public') return true;
      if (parties[id] !== undefined) return true;
      return parties[`enterprise:${id}`]?.sector === 'enterprise';
    },
    canonicalId: (id) => {
      if (id === 'public' || parties[id] !== undefined) return id;
      return parties[`enterprise:${id}`] ? `enterprise:${id}` : id;
    },
    balance: (id) => balances[paymentParty.accountOf(id).accountId] ?? 0,
    accountOf: (id) => {
      const canonical = paymentParty.canonicalId(id);
      if (canonical === 'public')
        return { sector: 'treasury', accountId: 'treasury:public-treasury' };
      if (canonical.startsWith('enterprise:')) {
        const enterpriseId = canonical.slice('enterprise:'.length);
        return { sector: 'enterprise', accountId: `enterprise:${enterpriseId}` };
      }
      return { sector: 'agent', accountId: `agent:${canonical}` };
    },
    canActAsEnterprise: (actorId, enterpriseId) =>
      enterpriseId === 'shop' && (actorId === 'alice' || actorId === 'owner'),
  };
  const ports: CommercePorts = {
    exists: (id) => parties[id] !== undefined,
    balance: (id) => balances[id] ?? 0,
    stock: () => 0,
    coLocated: () => false,
    commodityExists: () => false,
    paymentParty,
  };
  let state = emptyCommerceState();
  const call = (actor: string, command: CommerceCommand, transactionId = 'tx-1') => {
    const decision = decideCommerce(state, actor, 1_000, command, ports, transactionId);
    if (!decision.accepted) return decision;
    for (const transaction of decision.transactions) {
      expect(transaction.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(0);
      for (const entry of transaction.entries)
        balances[entry.account.accountId] = (balances[entry.account.accountId] ?? 0) + entry.amount;
    }
    state = decision.events.reduce(applyCommerceEvent, state);
    return decision;
  };
  return { call, balances, state: () => state, paymentParty };
}

test('payments.transfer pays a resident and records a receipt both sides can read', () => {
  const h = harness();
  const decision = h.call(
    'alice',
    {
      type: 'payments.transfer',
      targetId: 'bob',
      amount: 20_000,
      note: '随礼：结婚',
      purpose: 'gift',
      ref: 'A1',
    },
    'tx-gift',
  );
  expect(decision.accepted).toBe(true);
  if (!decision.accepted) return;
  expect(decision.stockTransfers).toEqual([]);
  expect(decision.transactions).toHaveLength(1);
  expect(decision.transactions[0]).toMatchObject({
    transactionId: 'tx-gift',
    reason: 'payments.transfer',
    entries: [
      { account: { sector: 'agent', accountId: 'agent:alice' }, amount: -20_000 },
      { account: { sector: 'agent', accountId: 'agent:bob' }, amount: 20_000 },
    ],
  });
  expect(decision.events).toEqual([
    {
      type: 'PaymentReceiptRecorded',
      receipt: {
        id: 'tx-gift:receipt',
        fromId: 'alice',
        toId: 'bob',
        amount: 20_000,
        note: '随礼：结婚',
        at: 1_000,
        purpose: 'gift',
        ref: 'A1',
      },
    },
  ]);
  expect(h.state().receipts?.['tx-gift:receipt']).toMatchObject({
    purpose: 'gift',
    ref: 'A1',
    fromId: 'alice',
    toId: 'bob',
  });
  expect(h.balances['agent:alice']).toBe(80_000);
  expect(h.balances['agent:bob']).toBe(30_000);
});

test('payments.transfer reaches an enterprise by bare or prefixed id and the public account', () => {
  const h = harness();
  const bare = h.call(
    'alice',
    {
      type: 'payments.transfer',
      targetId: 'shop',
      amount: 1_500,
      note: '货款',
      purpose: 'goods',
      ref: 'order-1',
    },
    'tx-shop-bare',
  );
  expect(bare.accepted).toBe(true);
  if (!bare.accepted) return;
  expect(bare.events[0]).toMatchObject({
    type: 'PaymentReceiptRecorded',
    receipt: {
      id: 'tx-shop-bare:receipt',
      fromId: 'alice',
      toId: 'enterprise:shop',
      purpose: 'goods',
      ref: 'order-1',
    },
  });
  expect(bare.transactions[0]!.entries).toContainEqual({
    account: { sector: 'enterprise', accountId: 'enterprise:shop' },
    amount: 1_500,
  });

  const prefixed = h.call(
    'alice',
    {
      type: 'payments.transfer',
      targetId: 'factory',
      amount: 500,
      note: '订金',
    },
    'tx-factory',
  );
  expect(prefixed.accepted).toBe(true);
  if (!prefixed.accepted) return;
  expect(prefixed.events[0]).toMatchObject({
    receipt: { toId: 'enterprise:factory', note: '订金' },
  });

  const tax = h.call(
    'alice',
    {
      type: 'payments.transfer',
      targetId: 'public',
      amount: 2_000,
      note: '摊位费',
      purpose: 'fee',
    },
    'tx-public',
  );
  expect(tax.accepted).toBe(true);
  if (!tax.accepted) return;
  expect(tax.events[0]).toMatchObject({
    receipt: { fromId: 'alice', toId: 'public', purpose: 'fee' },
  });
  expect(tax.transactions[0]).toMatchObject({
    entries: [
      { account: { sector: 'agent', accountId: 'agent:alice' }, amount: -2_000 },
      { account: { sector: 'treasury', accountId: 'treasury:public-treasury' }, amount: 2_000 },
    ],
  });
  expect(h.balances['treasury:public-treasury']).toBe(22_000);
});

test('payments.transfer can pay as an enterprise only with its authority', () => {
  const h = harness();
  const paid = h.call(
    'alice',
    {
      type: 'payments.transfer',
      targetId: 'bob',
      amount: 3_000,
      note: '工钱',
      purpose: 'wages',
      asEnterpriseId: 'shop',
    },
    'tx-wages',
  );
  expect(paid.accepted).toBe(true);
  if (!paid.accepted) return;
  expect(paid.events[0]).toMatchObject({
    receipt: {
      fromId: 'enterprise:shop',
      toId: 'bob',
      purpose: 'wages',
      actorId: 'alice',
    },
  });
  expect(paid.transactions[0]!.entries[0]).toEqual({
    account: { sector: 'enterprise', accountId: 'enterprise:shop' },
    amount: -3_000,
  });

  const unauthorized = h.call('bob', {
    type: 'payments.transfer',
    targetId: 'alice',
    amount: 100,
    note: '越权',
    asEnterpriseId: 'shop',
  });
  expect(unauthorized).toEqual({ accepted: false, reason: 'not-authorized-for-enterprise' });
});

test('payments.transfer refuses invalid payees, amounts, notes, purposes and refs', () => {
  const h = harness();
  const base = {
    type: 'payments.transfer' as const,
    targetId: 'bob',
    amount: 1_000,
    note: 'test',
  };
  expect(h.call('alice', { ...base, targetId: 'nobody' })).toEqual({
    accepted: false,
    reason: 'invalid-transfer',
  });
  expect(h.call('alice', { ...base, targetId: 'alice' })).toEqual({
    accepted: false,
    reason: 'invalid-transfer',
  });
  expect(h.call('alice', { ...base, amount: 0 })).toEqual({
    accepted: false,
    reason: 'invalid-transfer',
  });
  expect(h.call('alice', { ...base, amount: 1.5 })).toEqual({
    accepted: false,
    reason: 'invalid-transfer',
  });
  expect(h.call('alice', { ...base, note: '   ' })).toEqual({
    accepted: false,
    reason: 'invalid-transfer',
  });
  expect(h.call('alice', { ...base, purpose: 'bribe' as never })).toEqual({
    accepted: false,
    reason: 'invalid-purpose',
  });
  expect(h.call('alice', { ...base, ref: '  ' })).toEqual({
    accepted: false,
    reason: 'invalid-ref',
  });
  expect(h.call('alice', { ...base, amount: 200_000 })).toEqual({
    accepted: false,
    reason: 'insufficient-balance',
  });
  expect(h.call('alice', { ...base, asEnterpriseId: 'factory' })).toEqual({
    accepted: false,
    reason: 'not-authorized-for-enterprise',
  });
});

test('without the payment-party port the legacy resident-to-resident transfer still works', () => {
  const state = emptyCommerceState();
  const ports: CommercePorts = {
    exists: (id) => id === 'alice' || id === 'bob',
    balance: (id) => (id === 'alice' ? 5_000 : 0),
    stock: () => 0,
    coLocated: () => true,
    commodityExists: () => true,
  };
  const decision = decideCommerce(
    state,
    'alice',
    1_000,
    { type: 'payments.transfer', targetId: 'bob', amount: 500, note: 'legacy' },
    ports,
    'tx-legacy',
  );
  expect(decision.accepted).toBe(true);
  if (!decision.accepted) return;
  expect(decision.transactions[0]!.entries).toEqual([
    { account: { sector: 'agent', accountId: 'agent:alice' }, amount: -500 },
    { account: { sector: 'agent', accountId: 'agent:bob' }, amount: 500 },
  ]);
  const publicDecision = decideCommerce(
    state,
    'alice',
    1_000,
    { type: 'payments.transfer', targetId: 'public', amount: 500, note: 'legacy' },
    ports,
    'tx-legacy-public',
  );
  expect(publicDecision).toEqual({ accepted: false, reason: 'invalid-transfer' });
});
