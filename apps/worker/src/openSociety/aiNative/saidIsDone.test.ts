/** What four calls of a real run said they did and did not, in one town with stations of its own. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Obligation } from '@aivilization/agreements';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { enterprisePartyId, utilityNetworkLedgerOf } from '@aivilization/world';
import { householdVoting } from '../gen2/townVoice';
import {
  adultsOf,
  advanceTo,
  bootTown,
  callTool,
  closeTowns,
  giveCash,
  giveFirmGoods,
  setState,
} from '../testFixtures/townForTools';

const HOUR = 3_600_000;
let town: ReturnType<typeof bootTown>;
beforeAll(() => {
  town = bootTown({ withLife: true });
});
afterAll(closeTowns);

/** A home of two adults: whose name its bills and its ballot stand in, and the other. */
function couple(): { readonly householdId: string; readonly head: string; readonly other: string } {
  const { runtime, manifest } = town;
  const adults = new Set(adultsOf(runtime));
  const { voterOf } = householdVoting(runtime.state, manifest);
  for (const { householdId, memberIds } of countyOpeningOfDefinition(manifest.townDefinition!)!
    .households) {
    const grown = memberIds.filter((id) => adults.has(id));
    const other = grown.find((id) => voterOf(id) !== id);
    if (other !== undefined) return { householdId, head: voterOf(other)!, other };
  }
  throw new Error('no household of two adults');
}

test('a bill of the home is paid by whoever of it pays, once', () => {
  const { runtime } = town;
  const { householdId, head, other } = couple();
  const connection = Object.values(utilityNetworkLedgerOf(runtime.state.world)!.connections).find(
    ({ accountId, carrier }) => accountId === householdId && carrier === '电',
  )!;
  const { now } = runtime.state.world.clock;
  const bill: Obligation = {
    id: `u:0:${connection.connectionId}`,
    source: { kind: 'utility', id: connection.connectionId },
    debtorId: head,
    creditorId: enterprisePartyId('power-station'),
    content: { kind: 'money', amountCents: 1_785 },
    dueAt: now,
    graceUntil: now + 24 * HOUR,
    status: 'open',
    createdAt: now,
  };
  const agreements = runtime.state.agreements!;
  setState(runtime, {
    ...runtime.state,
    agreements: {
      ...agreements,
      obligations: { ...agreements.obligations, [bill.id]: bill },
      openObligations: [...agreements.openObligations, bill.id],
    },
  });
  giveCash(runtime, other, 10_000);
  const cash = (id: string) => runtime.state.world.agents[id]!.balance;
  const before = { head: cash(head), other: cash(other) };
  const pay = (yuan: number, for_id?: string) =>
    callTool(runtime, other, 'transfer_pay', {
      to_account: 'enterprise:power-station',
      amount_yuan: yuan,
      ...(for_id === undefined ? {} : { for_id }),
    });

  // The bill is not paid by whoever does not say so, nor by more than it is.
  expect(pay(17.85)).toMatchObject({ ok: false, error: 'say-what-it-is-for' });
  expect(pay(20, bill.id)).toMatchObject({ ok: false, error: 'more-than-is-owed' });
  expect(cash(other)).toBe(before.other);

  const paid = pay(17.85, bill.id);
  expect(paid.ok, JSON.stringify(paid)).toBe(true);
  expect(cash(other)).toBe(before.other - 1_785);
  expect(cash(head)).toBe(before.head);
  expect(runtime.state.agreements!.obligations[bill.id]!.status).toBe('fulfilled');
  expect(runtime.state.agreements!.openObligations).not.toContain(bill.id);
});

test('a bill is by whoever wrote it, and its home still has one vote', () => {
  const { runtime } = town;
  const { head, other } = couple();
  const proposed = callTool(runtime, other, 'civic_governance', {
    action: 'propose_bill',
    policy_key: 'market.stall_fee',
    policy_value: '2',
    text: '少收一点',
  });
  expect(proposed.ok, JSON.stringify(proposed)).toBe(true);
  const proposals = () => runtime.state.world.publicGovernance!.authority.proposals;
  const bill = Object.values(proposals()).at(-1)!;
  expect(bill.authorId).toBe(other);
  for (const id of [other, head])
    callTool(runtime, id, 'vote', { bill_id: bill.id, choice: 'yes' });
  expect(Object.keys(proposals()[bill.id]!.votes)).toEqual([head]);
});

test('what a station keeps without a price is not sold, and its one price is on the meters', () => {
  const { runtime } = town;
  const { world } = runtime.state;
  const managerOf = (id: string) => String(world.enterprises[id]!.ownerAgentId);
  const kept = callTool(runtime, managerOf('water-works'), 'set_shop_policy', {
    firm_id: 'water-works',
    skus: [{ commodity: '柴油', target_stock: 120, max_buy_price_yuan: 12 }],
  });
  expect(kept.ok, JSON.stringify(kept)).toBe(true);
  giveFirmGoods(runtime, 'water-works', '柴油', 120);
  const priced = callTool(runtime, managerOf('power-station'), 'set_shop_policy', {
    firm_id: 'power-station',
    skus: [{ commodity: '电', retail_price_yuan: 1.2 }],
  });
  expect.soft(priced.ok && priced.effects?.join()).toContain('电表也按这个价收');

  const network = utilityNetworkLedgerOf(world)!;
  advanceTo(runtime, network.law.periodDays * 24 * HOUR, 'one-period');
  const after = runtime.state.world;
  expect
    .soft(
      Object.values(after.residentCommerce!.offers).filter(
        (offer) => offer.commodity === '柴油' && offer.sellerAccount?.id === 'water-works',
      ),
    )
    .toEqual([]);
  expect.soft(after.enterprises['water-works']!.inventory['柴油']).toBeGreaterThan(0);
  const bills = utilityNetworkLedgerOf(after)!.bills.filter(
    ({ connectionId, quantity }) =>
      quantity > 0 && network.connections[connectionId]?.carrier === '电',
  );
  expect(bills.length).toBeGreaterThan(0);
  expect.soft(bills.filter(({ amount, quantity }) => amount !== quantity * 120)).toEqual([]);
});
