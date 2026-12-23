import { asAgentId } from '@aivilization/sim-core';
import { expect, test } from 'vitest';
import { applyEnterpriseDomainEvent, ownershipPayments } from './aggregate';
import { enterpriseMayOperate } from './control';
import { enterpriseCapitalDistributions } from './liquidation';
import type { EnterpriseState } from './model';
import { decideChangePartners, decisionProblem, partnerGone } from './partners';

const founded = applyEnterpriseDomainEvent(undefined, {
  type: 'EnterpriseFounded',
  enterpriseId: 'shop',
  name: '面馆',
  ownerAgentId: asAgentId('a'),
  occupationName: '店主',
  initialCapital: 10_000,
  occurredAt: 0,
});
const third = 1 / 3;
const table = (rows: readonly (readonly [string, number])[]) =>
  rows.map(([id, share]) => ({ id, share, paysInCents: 0, takesCents: 0 }));
function held(
  rows: readonly (readonly [string, number])[],
  managerId: string,
  soloLimit?: number,
): EnterpriseState {
  const decision = decideChangePartners({
    enterprise: founded,
    rows: table(rows),
    managerId,
    ...(soloLimit === undefined ? {} : { soloLimit }),
    signedBy: rows.map(([id]) => id),
  });
  if (decision.status === 'rejected') throw new Error(JSON.stringify(decision.reason));
  return applyEnterpriseDomainEvent(founded, decision.event);
}

test('a change nobody left out, that adds up, signed by everybody who holds a share before or after', () => {
  const pair = held(
    [
      ['a', 0.6],
      ['b', 0.4],
    ],
    'a',
  );
  const change = (rows: readonly (readonly [string, number])[], signedBy: readonly string[]) =>
    decideChangePartners({ enterprise: pair, rows: table(rows), managerId: 'a', signedBy });
  const three = [
    ['a', 0.5],
    ['b', 0.3],
    ['c', 0.2],
  ] as const;
  expect(change(three, ['a', 'c'])).toMatchObject({
    reason: { code: 'firm-needs-everybody', facts: { waitingFor: ['b'] } },
  });
  expect(change(three, ['a', 'b'])).toMatchObject({ reason: { facts: { waitingFor: ['c'] } } });
  expect(change([['a', 1]], ['a', 'b'])).toMatchObject({ reason: 'partners:holder-left-out' });
  expect(
    change(
      [
        ['a', 0.6],
        ['b', 0.3],
      ],
      ['a', 'b'],
    ),
  ).toMatchObject({ reason: { code: 'partners:shares-do-not-add-up', facts: { percent: 90 } } });
  expect(change(three, ['a', 'b', 'c'])).toMatchObject({ status: 'accepted' });
});

test('whoever runs it pays up to the limit alone; of a purse, nobody anything', () => {
  const shop = held(
    [
      ['a', 0.6],
      ['b', 0.4],
    ],
    'a',
    500,
  );
  expect(decisionProblem({ enterprise: shop, actorId: 'a', outCents: 500 })).toBeUndefined();
  for (const asked of [
    { actorId: 'a', outCents: 501 },
    { actorId: 'b', outCents: 1 },
    { actorId: 'a' },
  ])
    expect(decisionProblem({ enterprise: shop, ...asked })).toMatchObject({
      code: 'firm-needs-everybody',
    });
  expect(decisionProblem({ enterprise: shop, actorId: 'c', outCents: 1 })).toBe(
    'enterprise-owner-only',
  );
  const purse = held(
    [
      ['a', 0.5],
      ['b', 0.5],
    ],
    'a',
    0,
  );
  expect(enterpriseMayOperate(shop, 'a', 'trade')).toBe(true);
  expect(enterpriseMayOperate(purse, 'a', 'trade')).toBe(false);
  expect(decisionProblem({ enterprise: purse, actorId: 'a', outCents: 1 })).toBeDefined();
});

test('a holder who died takes their part, less the wages owed; whoever holds most runs it then', () => {
  const shop: EnterpriseState = {
    ...held(
      [
        ['a', third],
        ['b', third],
        ['c', third],
      ],
      'a',
    ),
    wageArrears: 1_000,
    inventory: { 面粉: 7 },
  };
  const gone = partnerGone(shop, 'a')!;
  expect(gone.moves).toEqual([{ agentId: 'a', paidIn: 0, takenOut: 3_000, goodsOut: { 面粉: 2 } }]);
  const after = applyEnterpriseDomainEvent(shop, gone);
  expect(after).toMatchObject({ ownerAgentId: 'b', balance: 7_000, inventory: { 面粉: 5 } });
  expect(after.ownershipShares).toEqual({ b: 0.5, c: 0.5 });
  expect(partnerGone(applyEnterpriseDomainEvent(after, partnerGone(after, 'b')!), 'c')).toBe(
    undefined,
  );
});

test('a dividend and what is left at the end are divided to the last cent and the last good', () => {
  const shop = {
    ...held(
      [
        ['a', third],
        ['b', third],
        ['c', third],
      ],
      'a',
    ),
    inventory: { 面粉: 8, 油: 1.5 },
  };
  const paid = ownershipPayments({ enterprise: shop, totalAmount: 100 });
  expect(paid.map(({ amount }) => amount)).toEqual([34, 33, 33]);
  const parts = enterpriseCapitalDistributions(shop);
  const sum = (of: (part: (typeof parts)[number]) => number) =>
    parts.reduce((all, part) => all + of(part), 0);
  expect(sum((part) => part.balance)).toBe(10_000);
  expect(sum((part) => part.inventory['面粉'] ?? 0)).toBe(8);
  expect(sum((part) => part.inventory['油'] ?? 0)).toBe(1.5);
});
