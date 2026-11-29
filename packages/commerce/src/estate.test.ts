import { expect, test } from 'vitest';
import { closeCommerceOfDeceased } from './estate';
import { applyCommerceEvent, emptyCommerceState, type CommerceState, type Order } from './model';

const order = (id: string, o: Partial<Order>): Order => ({
  id,
  offerId: 'o',
  offerRevision: 1,
  sellerId: 's',
  buyerId: 'b',
  kind: 'goods',
  commodity: 'Apple',
  terms: 't',
  quantity: 1,
  total: 2,
  revision: 4,
  status: 'paid',
  escrow: 2,
  stockHeld: 1,
  paid: 2,
  refunded: 0,
  delivered: false,
  at: 0,
  statements: [],
  ...o,
});
function state(): CommerceState {
  const s = emptyCommerceState();
  return {
    ...s,
    orders: {
      delivered: order('delivered', { status: 'delivered', stockHeld: 0, delivered: true }),
      early: order('early', { status: 'disputed' }),
      late: order('late', { status: 'disputed', stockHeld: 0, delivered: true }),
      other: order('other', { buyerId: 'x', sellerId: 'y' }),
      done: order('done', { status: 'completed', escrow: 0, stockHeld: 0 }),
    },
    deposits: {
      mine: {
        id: 'mine',
        payerId: 's',
        beneficiaryId: 'z',
        amount: 5,
        held: 5,
        purpose: 'p',
        status: 'held',
        revision: 1,
        at: 0,
      },
    },
    requests: {
      only: {
        id: 'only',
        requesterId: 'r',
        payers: ['s'],
        amountEach: 1,
        paidBy: [],
        description: 'd',
        closed: false,
        revision: 1,
        at: 0,
      },
      shared: {
        id: 'shared',
        requesterId: 'r',
        payers: ['s', 'q'],
        amountEach: 1,
        paidBy: [],
        description: 'd',
        closed: false,
        revision: 1,
        at: 0,
      },
    },
  };
}

test('what is open with a dead seller closes by the recorded facts, moving only what escrow holds', () => {
  const s = state();
  const c = closeCommerceOfDeceased(s, 's', 10, (id) => id !== 's');
  let next = s;
  for (const e of c.events) next = applyCommerceEvent(next, e);
  expect(next.orders.delivered).toMatchObject({ status: 'completed', escrow: 0 });
  expect(next.orders.early).toMatchObject({
    status: 'settled',
    escrow: 0,
    stockHeld: 0,
    refunded: 2,
  });
  expect(next.orders.late).toMatchObject({ status: 'settled', escrow: 0, refunded: 0 });
  expect(next.orders.other!.revision).toBe(4);
  expect(next.orders.done!.revision).toBe(4);
  expect(next.deposits.mine).toMatchObject({ status: 'returned', held: 0 });
  expect(next.requests.only!.closed).toBe(true);
  expect(next.requests.shared!.closed).toBe(false);
  // Performed: to the seller; undone: money to the buyer, goods to the seller; deposit to its payer.
  expect(c.cash).toEqual([
    { to: 's', amount: 2 },
    { to: 'b', amount: 2 },
    { to: 's', amount: 2 },
    { to: 's', amount: 5 },
  ]);
  expect(c.goods).toEqual([{ to: 's', commodity: 'Apple', quantity: 1 }]);
  // Everything that left escrow is what escrow held for these items.
  expect(c.cash.reduce((n, m) => n + m.amount, 0)).toBe(11);
});
