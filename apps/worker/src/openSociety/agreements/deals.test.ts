/**
 * Money follows performance, for every agreement: goods and their price change hands together, a
 * job is paid when whoever pays confirms it, and one nobody confirmed can be claimed before a judge.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { AiToolErr, AiToolOk } from '../aiNative';
import { homeTitlesOf } from '@aivilization/world';
import { homeBedsOf } from '../housing/homeBeds';
import { withoutHomeOrWorkLines } from '../newcomers/withoutHomeOrWork';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';

const HOUR = 3_600_000;
let root: string;
let town: OpenSocietyRuntime;
let calls = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'deals-'));
  town = new OpenSocietyRuntime(
    root,
    createTownManifest({
      profile: 'county-g2',
      count: 40,
      seed: 'deals',
      ...townLifeFeatures(),
    }),
  );
});
afterEach(() => {
  town.close();
  rmSync(root, { recursive: true, force: true });
});

const act = (actorId: string, name: string, args: Readonly<Record<string, unknown>>) => {
  town.beginTurn(actorId);
  try {
    return town.invoke(actorId, { name, arguments: args, requestId: `deal-${++calls}` });
  } finally {
    town.finishTurn(actorId, { summary: '办事' });
  }
};
const done = (actorId: string, name: string, args: Readonly<Record<string, unknown>>) => {
  const result = act(actorId, name, args) as unknown as AiToolOk;
  expect(result.ok, JSON.stringify(result)).toBe(true);
  return (result.effects ?? []).join('\n');
};
const refused = (actorId: string, name: string, args: Readonly<Record<string, unknown>>) => {
  const result = act(actorId, name, args) as unknown as AiToolErr;
  expect(result.ok).toBe(false);
  return result.error;
};
/** Past `at`: what falls due at an instant is settled as the clock leaves it. */
const until = (at: number) => {
  while (town.state.world.clock.now <= at) {
    const { now } = town.state.world.clock;
    const { ok, error } = town.advanceTime(
      Math.min(6 * HOUR, at + 1_000 - now),
      `clock-${++calls}`,
    );
    expect(ok, error).toBe(true);
    expect(town.state.world.clock.now).toBeGreaterThan(now);
  }
};
const cash = (id: string) => town.state.world.agents[id]!.balance;
const setCash = (id: string, balance: number) => {
  (town.state.world.agents as unknown as Record<string, { balance: number }>)[id]!.balance =
    balance;
};
const firm = (id: string) => town.state.world.enterprises[id]!;
const obligation = (id: string) => town.state.agreements!.obligations[id]!;
const put = (id: string, locationId: string) => {
  (town.state.world.agents as unknown as Record<string, { locationId: string }>)[id]!.locationId =
    locationId;
};
const last = () => Object.keys(town.state.agreements!.agreements).at(-1)!;

/** What waits for their answer, as they read it. */
const brief = (actorId: string) => {
  town.beginTurn(actorId);
  const { pendingRequests } = town.context(actorId) as {
    readonly pendingRequests?: { readonly lines: readonly string[] };
  };
  town.finishTurn(actorId, { summary: '看了看' });
  return (pendingRequests?.lines ?? []).join('\n');
};
/** What somebody without a home reads of it. */
const homeless = (actorId: string) =>
  withoutHomeOrWorkLines({
    state: town.state,
    manifest: town.manifest,
    policies: town['policies'](),
    actorId,
  }).join('\n');

/** Two who run one shop each, and somebody who runs none and works nowhere. */
function people() {
  const { enterprises, agents } = town.state.world;
  const shops = Object.values(enterprises).filter(
    (one) =>
      one.status === 'active' &&
      one.placeId !== undefined &&
      legalCapacityOf(town.state, String(one.ownerAgentId)) === 'full' &&
      Object.values(enterprises).filter((other) => other.ownerAgentId === one.ownerAgentId)
        .length === 1,
  );
  const [seller, buyer] = shops as [(typeof shops)[0], (typeof shops)[0]];
  const hand = Object.keys(agents).find(
    (id) =>
      agents[id]!.job === null &&
      legalCapacityOf(town.state, id) === 'full' &&
      !Object.values(enterprises).some(
        (one) =>
          one.ownerAgentId === id || (one.employeeAgentIds as readonly string[]).includes(id),
      ),
  )!;
  const ids = [String(seller.ownerAgentId), String(buyer.ownerAgentId), hand] as const;
  for (const id of ids) put(id, buyer.placeId!);
  return { seller, buyer, sellerId: ids[0], buyerId: ids[1], hand: ids[2] };
}

test('goods agreed for several days go from shop to shop, each paid for as it arrives', () => {
  const { seller, buyer, sellerId, buyerId } = people();
  const stock = (id: string) => firm(id).inventory['砖'] ?? 0;
  const setFirm = (id: string, bricks: number, balance: number) =>
    Object.assign(firm(id), { inventory: { ...firm(id).inventory, 砖: bricks }, balance });
  const offer = {
    to_person: buyerId,
    template: 'supply',
    text: '砖每天送十块，送三次，货到付钱。',
    my_side: 'provide',
    commodity: '砖',
    quantity: 10,
    unit_price_yuan: 2.5,
    due_time: '5 小时后',
  };
  expect(refused(sellerId, 'propose_agreement', { ...offer, until_time: '5 天后' })).toBe(
    'agreement:how-often',
  );
  // Neither names a shop: each runs one. Both read each time, the price each time and the total.
  const terms = done(sellerId, 'propose_agreement', { ...offer, every_days: 1, times: 3 });
  for (const said of ['砖 10', '付 25 元', '共 3 次', '合计 75 元', buyer.name, seller.name])
    expect(terms).toContain(said);
  const id = last();
  const accepted = done(buyerId, 'respond_agreement', { ref_id: id, answer: 'accept' });
  expect(accepted).toContain('25 元');
  const first = obligation(`${id}.1.1`);
  const kept = stock(buyer.enterpriseId);

  // Three in store and the rest laid out on the counter: a firm's goods are one stock.
  const shelf = (units?: number) => {
    const { offers } = town.state.world.residentCommerce!;
    if (units !== undefined)
      Object.assign(offers, {
        bricks: {
          ...Object.values(offers).find((one) => one.counter === true)!,
          id: 'bricks',
          commodity: '砖',
          sellerId,
          sellerAccount: { kind: 'enterprise', id: seller.enterpriseId },
          shelf: units,
          active: true,
        },
      });
    return offers['bricks']!.shelf;
  };
  setFirm(seller.enterpriseId, 3, 0);
  shelf(22);
  setFirm(buyer.enterpriseId, kept, 6_000);
  until(first.dueAt);
  expect(first.priceCents).toBe(2_500);
  expect(obligation(`${id}.1.1`).status).toBe('fulfilled');
  expect(stock(buyer.enterpriseId)).toBe(kept + 10);
  expect(firm(buyer.enterpriseId).balance).toBe(3_500);
  expect(firm(seller.enterpriseId).balance).toBe(2_500);
  expect([stock(seller.enterpriseId), shelf()]).toEqual([0, 15]);
  // What it was paid for them is in its sales.
  const books = act(sellerId, 'query_table', { topic: 'business', scope: 'mine' });
  expect(JSON.stringify(books)).toContain('"when":"今天","sold_for_yuan":25');

  // No money, no goods: they stay with the seller, who did not default.
  setFirm(buyer.enterpriseId, kept, 1_000);
  until(first.dueAt + 25 * HOUR);
  // What came due and waits to be paid comes before what its owner takes out.
  expect(refused(buyerId, 'manage_enterprise', { action: 'dividend', amount_yuan: 5 })).toBe(
    'firm-owes-first',
  );
  until(first.dueAt + 48 * HOUR);
  expect(obligation(`${id}.1.2`)).toMatchObject({ status: 'discharged' });
  expect(shelf()).toBe(15);
  // No goods: that is the seller's default, and nothing was paid.
  setFirm(seller.enterpriseId, 0, 2_500);
  shelf(0);
  until(first.dueAt + 72 * HOUR);
  expect(obligation(`${id}.1.3`).status).toBe('defaulted');
  const paid = town.journal.commits
    .flatMap((commit) => commit.worldEvents ?? [])
    .flatMap((event) => (event.type === 'ResidentAgreementSettled' ? [event.payload.ref] : []))
    .filter((ref) => ref.startsWith(`${id}.`));
  expect(new Set(paid)).toEqual(new Set([`${id}.1.1`]));
}, 60_000);

test('a job is paid when it is confirmed, never by the clock', () => {
  const { buyer, buyerId: boss, hand } = people();
  setCash(boss, 20_000);
  setCash(hand, 5_000);
  const offer = {
    to_person: hand,
    template: 'paid_task',
    text: '下午来店里洗菜打下手，工钱八十，干完当天给。',
    my_side: 'pay',
    task: '洗菜、打下手',
    amount_yuan: 80,
    due_time: '5 小时后',
  };
  const told = done(boss, 'propose_agreement', offer);
  expect(told).toContain('当面对');
  const id = last();
  // It is said to them like anything else said to somebody's face.
  expect(
    Object.values(town.state.inPerson!.statements).some(
      (one) => one.recipientIds.includes(hand) && one.content.includes(id),
    ),
  ).toBe(true);
  done(hand, 'respond_agreement', { ref_id: id, answer: 'accept' });
  const job = obligation(`${id}.1`);
  expect(job.content).toMatchObject({ kind: 'deed', placeId: buyer.placeId });
  until(job.dueAt + 26 * HOUR);
  expect(obligation(job.id).status).toBe('open');
  // Its payer cannot simply let them off; whoever did it may let the money go.
  expect(refused(boss, 'respond_agreement', { ref_id: job.id, answer: 'forgive' })).toBe(
    'obligation:its-price-is-theirs',
  );
  const [bossHad, handHad] = [cash(boss), cash(hand)];
  expect(done(boss, 'respond_agreement', { ref_id: job.id, answer: 'confirm' })).toContain('80 元');
  expect([cash(boss) - bossHad, cash(hand) - handHad]).toEqual([-8_000, 8_000]);

  // Confirmed with an empty purse: done all the same, and the pay is a debt from now on.
  done(boss, 'propose_agreement', offer);
  const again = last();
  done(hand, 'respond_agreement', { ref_id: again, answer: 'accept' });
  setCash(boss, 100);
  done(boss, 'respond_agreement', { ref_id: `${again}.1`, answer: 'confirm' });
  expect(obligation(`${again}.1`).status).toBe('fulfilled');
  expect(obligation(`${again}.1.pay`)).toMatchObject({
    status: 'open',
    debtorId: boss,
    creditorId: hand,
    content: { kind: 'money', amountCents: 8_000 },
  });
}, 60_000);

test('an offer made while the other is thinking wakes them once they are done, whatever they wait for', () => {
  const { buyerId: boss, hand } = people();
  town.beginTurn(hand);
  done(boss, 'propose_agreement', {
    to_person: hand,
    template: 'meet',
    text: '明天中午来店里坐坐。',
    task: '店里见面',
    due_time: '明天 12:00',
  });
  const waiting = town.invoke(hand, {
    name: 'wait_until',
    arguments: { summary: '歇着', until_time: '6 小时后' },
    requestId: `deal-${++calls}`,
  });
  expect(waiting.ok, waiting.error).toBe(true);
  town.finishTurn(hand, { summary: '歇着' });
  const { nextWakeAt, wakeReason } = town.state.residents[hand]!;
  expect(wakeReason).toContain(`in-person:speaker:${boss}`);
  expect(nextWakeAt! - town.state.world.clock.now).toBeLessThan(HOUR);
});

test('pay nobody confirmed is claimed before the judge, who reads what the town knows', () => {
  const { buyer, sellerId: judge, buyerId: boss, hand } = people();
  expect(town.appointByCounty('judge', judge).ok).toBe(true);
  setCash(boss, 5_000);
  setCash(hand, 5_000);
  // Whoever looks for work may propose it as well.
  done(hand, 'propose_agreement', {
    to_person: boss,
    template: 'paid_task',
    text: '我下午来帮您洗菜，八十块，干完当天结。',
    my_side: 'provide',
    task: '洗菜、打下手',
    amount_yuan: 80,
    due_time: '3 小时后',
  });
  const id = last();
  done(boss, 'respond_agreement', { ref_id: id, answer: 'accept' });
  const job = obligation(`${id}.1`);
  expect(job).toMatchObject({ debtorId: hand, creditorId: boss });
  until(job.dueAt);
  const place = town.state.world.locations[buyer.placeId!]!.name;
  expect(brief(hand)).toContain(`court_case(action="file", against="${job.id}"`);
  for (const actorId of [hand, boss]) {
    expect(brief(actorId)).toContain('镇上的记录');
    expect(brief(actorId)).toContain(place);
  }
  done(hand, 'court_case', { action: 'file', against: id, text: '活干完了，八十块没给。' });
  const kase = Object.values(town.state.agreements!.cases).at(-1)!;
  // Pay for work is claimed without advancing the fee; whoever loses bears it.
  expect(kase.fee).toEqual({ amountCents: 2_000, paidByFiler: false });
  // The agreement holds one unfinished job: the case is about that job.
  expect(kase.subject).toEqual({ kind: 'obligation', id: job.id });
  done(boss, 'court_case', { action: 'answer', case_id: kase.id, text: '他确实来了。' });
  const docket = brief(judge);
  for (const said of ['活干完了', '他确实来了', '80 元', '镇上的记录', 'amount_yuan:80'])
    expect(docket).toContain(said);
  const handHad = cash(hand);
  setCash(boss, 5_000);
  done(judge, 'court_case', {
    action: 'rule',
    case_id: kase.id,
    text: '人到了，活干了，该付。',
    remedies: [{ kind: 'transfer', amount_yuan: 80 }],
  });
  expect(cash(hand) - handHad).toBeGreaterThanOrEqual(5_000);
  // The ruling takes the place of the promise: it cannot be paid a second time.
  expect(obligation(job.id).status).toBe('discharged');
  expect(refused(boss, 'respond_agreement', { ref_id: job.id, answer: 'confirm' })).toBe(
    'obligation:already-closed',
  );
}, 60_000);

test('a case against the judge is heard by somebody else the county names', () => {
  const { sellerId: judge, hand } = people();
  expect(town.appointByCounty('judge', judge).ok).toBe(true);
  setCash(hand, 5_000);
  setCash(judge, 9_000);
  done(judge, 'propose_agreement', {
    to_person: hand,
    template: 'payment',
    text: '欠你五十块。',
    amount_yuan: 50,
    due_time: '2 天后',
  });
  done(hand, 'respond_agreement', { ref_id: last(), answer: 'accept' });
  const before = cash(hand);
  done(hand, 'court_case', { action: 'file', against: `${last()}.1`, text: '他说不还了。' });
  expect(before - cash(hand)).toBe(2_000);
  until(town.state.world.clock.now + 1_000);
  const kase = Object.values(town.state.agreements!.cases).at(-1)!;
  const acting = kase.actingJudgeId!;
  expect(acting).toBeDefined();
  expect([judge, hand]).not.toContain(acting);
  const ruling = {
    action: 'rule',
    case_id: kase.id,
    text: '欠债还钱。',
    remedies: [{ kind: 'transfer', amount_yuan: 50 }],
  };
  expect(refused(judge, 'court_case', ruling)).toBe('case:not-the-judge');
  const had = cash(hand);
  const receipt = done(acting, 'court_case', ruling);
  // What was won, and the fee the winner had advanced.
  expect(cash(hand) - had).toBe(7_000);
  expect(receipt).toBeDefined();
}, 60_000);

test('a rented bed somebody else sleeps in: the tenant reads it, and a judge ends the lease', () => {
  const { sellerId: judge, hand } = people();
  expect(town.appointByCounty('judge', judge).ok).toBe(true);
  setCash(hand, 100_000);
  const { world } = town.state;
  const homes = town.townDefinition.society.housing.assignment.permit!;
  const [landlord, homeId] = Object.keys(world.agents)
    .filter((id) => id !== judge && id !== hand && legalCapacityOf(town.state, id) === 'full')
    .flatMap((id) => homeTitlesOf(world, homes, id).map((one) => [id, one.locationId] as const))
    .find(
      ([, id]) => homeBedsOf(town.state, town.townDefinition).free(id, { from: 0, to: 1e12 }) > 0,
    )!;
  const living = (id: string, at: string | null) => {
    (town.state.world.agents as Record<string, { residenceLocationId?: string | null }>)[
      id
    ]!.residenceLocationId = at;
  };
  living(hand, null);
  for (const id of [landlord, hand]) put(id, homeId);
  done(hand, 'propose_agreement', {
    template: 'rent',
    to_person: landlord,
    my_side: 'pay',
    place_id: homeId,
    quantity: 1,
    amount_yuan: 150,
    every_days: 1,
    due_time: '1 小时后',
    until_time: '6 天后',
    text: '租您一张床，一天一付。',
  });
  const lease = last();
  done(landlord, 'respond_agreement', { ref_id: lease, answer: 'accept' });
  until(town.state.world.clock.now + 2 * HOUR);
  // A child of the house, say, takes the last bed before the tenant has moved in.
  const { capacity } = town.state.world.locations[homeId]!;
  const others = Object.keys(town.state.world.agents).filter((id) => id !== hand);
  for (const id of others) {
    const { agents } = town.state.world;
    if (
      Object.values(agents).filter((one) => one.residenceLocationId === homeId).length < capacity!
    )
      if (agents[id]!.residenceLocationId !== homeId) living(id, homeId);
  }
  for (const id of [landlord, hand]) put(id, homeId);
  const full = act(hand, 'manage_property', { action: 'home_move', place_id: homeId });
  expect(full.ok).toBe(false);
  for (const said of ['住满', 'end_rent', `against="${lease}"`]) {
    expect(JSON.stringify(full).replaceAll('\\"', '"')).toContain(said);
    expect(homeless(hand)).toContain(said);
  }
  expect(homeless(hand)).not.toContain('还没搬进来');

  done(hand, 'court_case', { action: 'file', against: lease, text: '付了钱，没有床。' });
  const kase = Object.values(town.state.agreements!.cases).at(-1)!;
  done(landlord, 'court_case', { action: 'answer', case_id: kase.id, text: '家里添了人。' });
  for (const said of ['没有住进', `obligation_id:"${lease}"`]) expect(brief(judge)).toContain(said);
  const had = cash(hand);
  done(judge, 'court_case', {
    action: 'rule',
    case_id: kase.id,
    text: '床给不出来，退钱，租约了结。',
    remedies: [
      { kind: 'transfer', amount_yuan: 150 },
      { kind: 'discharge', obligation_id: lease },
    ],
  });
  expect(cash(hand) - had).toBeGreaterThanOrEqual(15_000);
  expect(town.state.agreements!.agreements[lease]!.status).toBe('ended');
  const after = cash(hand);
  until(town.state.world.clock.now + 3 * 24 * HOUR);
  const owed = Object.values(town.state.agreements!.obligations).filter(
    ({ source, status }) => source.id === lease && status === 'open',
  );
  expect(owed).toEqual([]);
  expect(after - cash(hand)).toBeLessThan(15_000);
  expect(homeless(hand)).not.toContain(lease);
}, 60_000);
