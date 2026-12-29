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
  expect(unauthorized).toEqual({ accepted: false, reason: 'enterprise-not-yours-to-trade' });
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
    reason: 'payee-not-found',
  });
  expect(h.call('alice', { ...base, targetId: 'alice' })).toEqual({
    accepted: false,
    reason: 'payment-to-self',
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
    reason: 'enterprise-not-yours-to-trade',
  });
});
