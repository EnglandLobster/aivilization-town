import { createWorldProjection } from '@aivilization/world';
import { asAgentId } from '@aivilization/sim-core';
import type { EnterpriseState } from '@aivilization/enterprise';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  ORDER_SETTLEMENT_POLICY,
  emptyCommerceState,
  type Offer,
} from '@aivilization/commerce';
import { expect, test } from 'vitest';
import { comparePrices, type OutsideQuotePort } from './priceComparison';

/**
 * The comparison view is a fact list, not a recommendation: outside first, then offers strictly by
 * time (newest first, id ascending), never by price, with a stable cursor. Read-only.
 */
function enterprise(id: string, status: EnterpriseState['status']): EnterpriseState {
  return {
    enterpriseId: id,
    name: id,
    ownerAgentId: asAgentId('owner'),
    occupationName: 'Trader',
    balance: 0,
    inventory: {},
    maxEmployees: 10,
    employeeAgentIds: [],
    status,
    foundedAt: 0,
    cumulativeSales: 0,
    cumulativePurchases: 0,
    cumulativeWages: 0,
  };
}

function offer(over: Partial<Offer> & Pick<Offer, 'id' | 'at' | 'unitPrice'>): Offer {
  return {
    sellerId: 'seller',
    kind: 'goods',
    commodity: 'Apple',
    description: 'apples',
    maxQuantity: 5,
    revision: 1,
    active: true,
    ...over,
  };
}

function world(offers: Record<string, Offer>) {
  const base = createWorldProjection({
    agents: [
      {
        agentId: asAgentId('actor'),
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 100,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
      {
        agentId: asAgentId('owner'),
        locationId: null,
        physiology: { energy: 100, satiety: 100, health: 100 },
        educationScore: 0,
        balance: 0,
        residentialTier: 1,
        job: null,
        inventory: {},
      },
    ],
    enterprises: [enterprise('open-co', 'active'), enterprise('closed-co', 'closed')],
    moneySupply: 100,
    clock: { now: 100, tickDurationMs: 1_000 },
  });
  return {
    ...base,
    residentCommerce: {
      ...emptyCommerceState(COMMERCE_POLICY, MARKET_STREET_POLICY, ORDER_SETTLEMENT_POLICY, {
        enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
        counter: COUNTER_POLICY,
      }),
      offers,
    },
  };
}

const outside: OutsideQuotePort = (commodity, side, quantity) =>
  commodity === 'Apple'
    ? {
        unitPrice: side === 'buy' ? 12 : 8,
        total: (side === 'buy' ? 12 : 8) * quantity,
        fee: 1,
        corrective: true,
      }
    : undefined;

const offers: Record<string, Offer> = {
  // Cheapest is oldest; the enterprise's newest is not the cheapest. The list must not reorder.
  'o-old': offer({ id: 'o-old', at: 10, unitPrice: 1, sellerId: 'actor' }),
  'o-new': offer({ id: 'o-new', at: 20, unitPrice: 9 }),
  ent: offer({
    id: 'ent',
    at: 30,
    unitPrice: 5,
    sellerId: 'owner',
    sellerAccount: { kind: 'enterprise', id: 'open-co' },
  }),
  'ent-closed': offer({
    id: 'ent-closed',
    at: 40,
    unitPrice: 1,
    sellerId: 'owner',
    sellerAccount: { kind: 'enterprise', id: 'closed-co' },
  }),
  counter: offer({
    id: 'counter',
    at: 5,
    unitPrice: 2,
    counter: true,
    shelf: 0,
    placeId: 'shop',
  }),
};

test('C-T13: outside rows lead and offers follow time, never price', () => {
  const result = comparePrices({
    world: world(offers),
    actorId: 'actor',
    commodity: 'Apple',
    quantity: 3,
    outsideQuote: outside,
    limit: 50,
  });
  expect(
    result.rows.map((r) => (r.source === 'outside' ? `outside-${r.side}` : r.offerId)),
  ).toEqual(['outside-buy', 'outside-sell', 'ent', 'o-new', 'o-old', 'counter']);
  expect(result.rows[0]).toMatchObject({
    sellerKind: 'outside',
    unitPrice: 12,
    total: 36,
    delivery: 'outside-market',
  });
  expect(result.rows.find((r) => r.offerId === 'o-old')).toMatchObject({
    mine: true,
    delivery: 'in-person',
    quantity: 3,
    total: 3,
    available: 5,
  });
  expect(result.rows.find((r) => r.offerId === 'counter')).toMatchObject({
    delivery: 'counter',
    place: 'shop',
    quantity: 0,
    total: 0,
    available: 0,
  });
  expect(result.rows.some((r) => r.offerId === 'ent-closed')).toBe(false);
});

test('C-T13: the cursor pages by the same time order and stops at the end', () => {
  const first = comparePrices({
    world: world(offers),
    actorId: 'actor',
    commodity: 'Apple',
    quantity: 1,
    outsideQuote: outside,
    limit: 2,
  });
  expect(first.rows.slice(2).map((r) => r.offerId)).toEqual(['ent', 'o-new']);
  expect(first.nextCursor).toBe('20:o-new');
  const second = comparePrices({
    world: world(offers),
    actorId: 'actor',
    commodity: 'Apple',
    quantity: 1,
    outsideQuote: outside,
    limit: 2,
    ...(first.nextCursor === undefined ? {} : { cursor: first.nextCursor }),
  });
  expect(second.rows.slice(2).map((r) => r.offerId)).toEqual(['o-old', 'counter']);
  expect(second.nextCursor).toBeUndefined();
});

test('C-T13: an absent outside quote is omitted, and bad limits are refused', () => {
  const none = comparePrices({
    world: world({}),
    actorId: 'actor',
    commodity: 'Pear',
    quantity: 1,
    outsideQuote: () => undefined,
    limit: 5,
  });
  expect(none.rows).toEqual([]);
  expect(() =>
    comparePrices({
      world: world({}),
      actorId: 'actor',
      commodity: 'Apple',
      quantity: 1,
      outsideQuote: outside,
      limit: 0,
    }),
  ).toThrow('invalid-price-comparison-limit');
  expect(() =>
    comparePrices({
      world: world({}),
      actorId: 'actor',
      commodity: 'Apple',
      quantity: 0,
      outsideQuote: outside,
      limit: 5,
    }),
  ).toThrow('invalid-price-comparison-quantity');
});
