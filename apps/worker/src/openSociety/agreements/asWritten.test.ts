/**
 * What somebody wrote is what is agreed: who gives and who pays, whose it is, how much, how often and
 * until when. What becomes of a shop's lease and of a suit over it is the loop `shop-handed-on`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { propertyRegistryOf, serviceStateOf } from '@aivilization/world';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { AiToolErr, AiToolOk } from '../aiNative';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { createTownManifest } from '../testFixtures/manifests';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
let root: string;
let town: OpenSocietyRuntime;
let calls = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'as-written-'));
  town = new OpenSocietyRuntime(
    root,
    createTownManifest({ count: 40, seed: 'as-written', ...townLifeFeatures() }),
  );
});
afterEach(() => {
  town.close();
  rmSync(root, { recursive: true, force: true });
});

const act = (actorId: string, name: string, args: Readonly<Record<string, unknown>>) => {
  town.beginTurn(actorId);
  try {
    return town.invoke(actorId, { name, arguments: args, requestId: `written-${++calls}` });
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
  expect(result.ok, JSON.stringify(result)).toBe(false);
  return result;
};
const until = (at: number) => {
  while (town.state.world.clock.now <= at) {
    const { now } = town.state.world.clock;
    const { ok, error } = town.advanceTime(Math.min(6 * HOUR, at + 1_000 - now), `c-${++calls}`);
    expect(ok, error).toBe(true);
  }
};
const now = () => town.state.world.clock.now;
const cash = (id: string) => town.state.world.agents[id]!.balance;
const set = (id: string, change: object) => Object.assign(town.state.world.agents[id]!, change);
const last = () => Object.values(town.state.agreements!.agreements).at(-1)!;
const obligations = (id: string) =>
  Object.values(town.state.agreements!.obligations).filter(({ source }) => source.id === id);
const accept = (actorId: string) =>
  done(actorId, 'respond_agreement', { ref_id: last().id, answer: 'accept' });
const propose = (actorId: string, args: Readonly<Record<string, unknown>>) =>
  done(actorId, 'propose_agreement', { text: '照这样办。', ...args });

/** Grown-ups who run nothing and hold no office, in one place and with money. */
function people(count: number): readonly string[] {
  const { agents, enterprises } = town.state.world;
  const ids = Object.keys(agents)
    .filter(
      (id) =>
        agents[id]!.job === null &&
        legalCapacityOf(town.state, id) === 'full' &&
        Object.values(enterprises).every(
          (one) =>
            String(one.ownerAgentId) !== id &&
            !(one.employeeAgentIds as readonly string[]).includes(id),
        ),
    )
    .slice(0, count);
  expect(ids).toHaveLength(count);
  for (const id of ids) set(id, { locationId: 'county-market', balance: 5_000_000 });
  return ids;
}
const emptyShop = () =>
  town.manifest.townDefinition!.w1!.land.shopfronts!.find(({ placeId }) =>
    Object.values(town.state.world.enterprises).every((one) => one.placeId !== placeId),
  )!.placeId;
const mayorIs = (id: string) => expect(town.appointByCounty('mayor', id).ok).toBe(true);
const rights = () => Object.values(serviceStateOf(town.state.world).useRights);

test('a loan goes from who lends to who borrows, whichever of them proposes it', () => {
  const [poor, rich] = people(2) as [string, string];
  const loan = { amount_yuan: 1_500, repay_yuan: 1_500, due_time: '第 11 天 12:00' };
  for (const [proposer, template, other] of [
    [poor, 'borrow', rich],
    [rich, 'lend', poor],
  ] as const) {
    const before = [cash(poor), cash(rich)];
    propose(proposer, { template, to_person: other, ...loan });
    accept(other);
    expect([cash(poor) - before[0]!, cash(rich) - before[1]!]).toEqual([150_000, -150_000]);
    expect(obligations(last().id)).toMatchObject([
      { debtorId: poor, creditorId: rich, content: { amountCents: 150_000 } },
    ]);
  }
  // Asking to be paid is not a promise to pay.
  propose(poor, { template: 'charge', to_person: rich, amount_yuan: 70, due_time: '2 天后' });
  accept(rich);
  expect(obligations(last().id)).toMatchObject([{ debtorId: rich, creditorId: poor }]);
});

test('work paid for before it is confirmed is not paid for again', () => {
  const [mother, teacher] = people(2) as [string, string];
  propose(teacher, { template: 'do_task', to_person: mother, amount_yuan: 35, text: '上一节课' });
  accept(mother);
  const before = [cash(mother), cash(teacher)];
  const { id } = obligations(last().id)[0]!;
  const fee = { to_account: teacher, amount_yuan: 35, purpose: '课费' };
  // As large as the price, and maybe a gift: whoever pays says which.
  expect(refused(mother, 'transfer_pay', fee)).toMatchObject({ error: 'say-what-it-is-for' });
  done(mother, 'transfer_pay', { ...fee, for_id: id });
  done(mother, 'respond_agreement', { ref_id: id, answer: 'confirm' });
  expect(town.state.agreements!.obligations[id]!.status).toBe('fulfilled');
  expect([cash(mother) - before[0]!, cash(teacher) - before[1]!]).toEqual([-3_500, 3_500]);
});

test('land sold between two people passes between them, not between the firms they work at', () => {
  const [seller, buyer] = people(2) as [string, string];
  const { records } = propertyRegistryOf(town.state.world);
  const parcel = Object.values(records).find(({ shares }) => shares === undefined)!;
  Object.assign(parcel, { holderId: seller, liens: [] });
  const before = [cash(seller), cash(buyer)];
  // The buyer may ask for it as well as the seller may offer it.
  propose(buyer, {
    template: 'buy',
    to_person: seller,
    commodity: parcel.propertyId,
    amount_yuan: 8_800,
  });
  const [leg] = last().legs;
  expect(leg).toMatchObject({ kind: 'act', operation: 'property.sell' });
  accept(seller);
  expect(propertyRegistryOf(town.state.world).records[parcel.propertyId]!.holderId).toBe(buyer);
  expect(cash(buyer) - before[1]!).toBe(-880_000);
  const fee = town.manifest.townDefinition!.w3!.property!.transferFeeBps;
  expect(cash(seller) - before[0]!).toBe(880_000 - Math.round((880_000 * fee) / 10_000));
  expect(obligations(last().id)).toEqual([]);
});

test('what a buyer gave before a house was signed for comes off its price, and not off the fee', () => {
  const [seller, buyer] = people(2) as [string, string];
  const parcel = Object.values(propertyRegistryOf(town.state.world).records).find(
    ({ shares }) => shares === undefined,
  )!;
  Object.assign(parcel, { holderId: seller, liens: [] });
  const before = [cash(seller), cash(buyer)];
  const gives = { to_account: seller, amount_yuan: 1_000, purpose: '买地的定钱' };
  expect(done(buyer, 'transfer_pay', gives)).toContain('already_paid=["T1"]');
  const offer = {
    template: 'buy',
    to_person: seller,
    commodity: parcel.propertyId,
    amount_yuan: 8_800,
    text: '照这样办。',
  };
  const asked = refused(buyer, 'propose_agreement', offer);
  expect(asked).toMatchObject({ error: 'agreement:paid-before' });
  expect(asked.message).toContain('买地的定钱');
  done(buyer, 'propose_agreement', { ...offer, already_paid: ['T1'] });
  accept(seller);
  expect(propertyRegistryOf(town.state.world).records[parcel.propertyId]!.holderId).toBe(buyer);
  expect(cash(buyer) - before[1]!).toBe(-880_000);
  const fee = town.manifest.townDefinition!.w3!.property!.transferFeeBps;
  expect(cash(seller) - before[0]!).toBe(880_000 - Math.round((880_000 * fee) / 10_000));
});

test('rent given before the lease, and what a firm gave, are part of what is signed after', () => {
  const [mayor, tenant, supplier] = people(3) as [string, string, string];
  mayorIs(mayor);
  const before = cash(tenant);
  const town_ = { to_account: 'public', amount_yuan: 150, purpose: '先交铺面的租金' };
  done(tenant, 'transfer_pay', town_);
  const lease = { template: 'rent', place_id: emptyShop(), amount_yuan: 120, every_days: 30 };
  propose(tenant, { ...lease, times: 3, already_paid: ['T1'] });
  accept(mayor);
  // The first month whole, and a quarter of the second.
  expect(before - cash(tenant)).toBe(15_000);
  expect(obligations(last().id)[0]).toMatchObject({
    content: { amountCents: 9_000 },
    paidCents: 3_000,
  });

  const { enterprises } = town.state.world;
  const firm = Object.values(enterprises).find(
    ({ status, ownerAgentId, balance }) =>
      status === 'active' &&
      balance > 50_000 &&
      legalCapacityOf(town.state, String(ownerAgentId)) === 'full',
  )!;
  const owner = String(firm.ownerAgentId);
  set(owner, { locationId: 'county-market' });
  const forFirm = { as_enterprise_id: firm.enterpriseId, amount_yuan: 80 };
  const inHand = cash(supplier);
  done(owner, 'transfer_pay', { to_account: supplier, ...forFirm, purpose: '料钱' });
  // What the firm gave is the firm's: it pays nothing its owner owes.
  const own = { template: 'pay', to_person: supplier, amount_yuan: 80, text: '照这样办。' };
  expect(refused(owner, 'propose_agreement', { ...own, already_paid: ['T2'] })).toMatchObject({
    error: 'agreement:payment-not-for-this',
  });
  propose(owner, { ...own, ...forFirm, already_paid: ['T2'] });
  accept(supplier);
  expect(cash(supplier) - inHand).toBe(8_000);
});

test('three months are paid for three times, and a place taken says by whom and until when', () => {
  const [mayor, tenant, late] = people(3) as [string, string, string];
  mayorIs(mayor);
  const placeId = emptyShop();
  const lease = { template: 'rent', place_id: placeId, amount_yuan: 120, every_days: 30, times: 3 };
  // Nobody has to know whom to ask: a place says who lets it.
  const said = propose(tenant, lease);
  for (const word of ['付 3 次', '共 360 元']) expect(said).toContain(word);
  const signedAt = now();
  const { id } = last();
  expect(last().counterpartyIds).toEqual([mayor]);
  const had = cash(tenant);
  accept(mayor);
  expect(had - cash(tenant)).toBe(12_000);
  expect(rights().find(({ agreementId }) => agreementId === id)).toMatchObject({
    customerId: tenant,
    providerId: 'public',
    from: signedAt,
    to: signedAt + 90 * DAY,
  });
  const times = town.state.agreements!.agreements[id]!.legs.map((leg) =>
    leg.kind === 'pay' ? (leg.repeat?.count ?? 1) : 0,
  );
  expect(times.reduce((sum, one) => sum + one, 0)).toBe(3);
  // Whoever is asked, the reason is the same true one.
  for (const to_person of [undefined, 'public', mayor]) {
    const { error, message } = refused(late, 'propose_agreement', {
      ...lease,
      text: '我也想租。',
      ...(to_person === undefined ? {} : { to_person }),
    });
    expect(error).toBe('service:already-let');
    expect(message).toContain(tenant);
    expect(message).toContain('第 91 天');
  }
  // Rent for a time that begins later is paid when it begins.
  const other = emptyShopBut(placeId);
  propose(late, { ...lease, place_id: other, due_time: '3 天后' });
  const lateHad = cash(late);
  accept(mayor);
  expect(cash(late)).toBe(lateHad);
  expect(obligations(last().id)).toMatchObject([
    { debtorId: late, creditorId: 'public', content: { amountCents: 12_000 } },
    {},
  ]);
});
const emptyShopBut = (placeId: string) =>
  town.manifest.townDefinition!.w1!.land.shopfronts!.find(
    (one) =>
      one.placeId !== placeId &&
      Object.values(town.state.world.enterprises).every((firm) => firm.placeId !== one.placeId),
  )!.placeId;
