/**
 * What two people who live in different towns agree on: each reads the other's offer at home and
 * answers it from there, the goods go by the lorry when they are due, are paid for once, and what
 * both let go of is gone in both towns. Every town's books close at the end.
 */
import { isResidentPresent } from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import { affairsElsewhereLines } from '../openSociety/migration/affairsElsewhere';
import {
  audits,
  boss,
  BUYER,
  closeCounties,
  County,
  HOUR,
  ordersOf,
  SELLER,
} from './countyFixture';

afterEach(closeCounties);

test('a deal between towns is offered, signed, delivered, changed and called off from home', async () => {
  const county = new County([SELLER, BUYER]);
  await county.until(9);
  const buyer = boss(county.town(BUYER), 'grocery');
  const seller = boss(county.town(SELLER), 'brickworks');
  const does = (town: string, who: string, name: string, args: Record<string, unknown>) => {
    const answer = county.call(town, who, name, args);
    expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true });
    return JSON.stringify(answer);
  };
  const reads = (town: string, who: string) =>
    affairsElsewhereLines(county.town(town).state, who, 24 * HOUR).join('\n');
  const last = (town: string) =>
    Object.values(county.town(town).state.agreements!.agreements).at(-1)!;
  const bricks = () => county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;

  // They meet once, so that each is known where the other lives.
  const isIn = (town: string) =>
    county.town(town).state.world.agents[buyer] !== undefined &&
    isResidentPresent(county.town(town).state.world, buyer);
  const arrives = async (town: string) => {
    for (let hours = 0; hours < 16 && !isIn(town); hours += 1)
      await county.until(county.state.epoch + 1);
    expect(isIn(town)).toBe(true);
  };
  does(BUYER, buyer, 'go_to', { destination: SELLER });
  await arrives(SELLER);
  does(SELLER, buyer, 'go_to', { destination: seller });
  await county.until(county.state.epoch + 1);
  does(SELLER, buyer, 'talk', { to_person: seller, text: '认识一下。', swap_contacts: true });
  // The last bus is gone: home with the first one of the morning.
  await county.until(30);
  does(SELLER, buyer, 'go_to', { destination: BUYER });
  await arrives(BUYER);

  // Offered from the seller's town, read and signed in the buyer's.
  does(SELLER, seller, 'propose_agreement', {
    template: 'sell',
    as_enterprise_id: 'brickworks',
    to_person: buyer,
    text: '每天给你发四块砖。',
    commodity: '砖',
    quantity: 4,
    amount_yuan: 40,
    due_time: '第 3 天 08:00',
    every_days: 1,
    times: 5,
  });
  const deal = last(SELLER);
  await county.until(county.state.epoch + 2);
  expect(reads(BUYER, buyer)).toContain(`[${SELLER}/${deal.id}]`);
  expect(reads(BUYER, buyer)).toContain('运费');
  does(BUYER, buyer, 'respond_agreement', { ref_id: `${SELLER}/${deal.id}`, answer: 'accept' });
  expect(
    county.call(BUYER, buyer, 'respond_agreement', {
      ref_id: deal.id,
      answer: 'accept',
    }),
    // By the number alone it is still that deal, not whatever has the number here.
  ).toMatchObject({ ok: false, error: 'affair:answered' });
  await county.until(county.state.epoch + 2);
  expect(last(SELLER)).toMatchObject({ id: deal.id, status: 'accepted' });

  // Due at eight: paid from there, on the lorry, in the buyer's shop some hours later.
  const had = bricks();
  await county.untilSo(() => ordersOf(county, BUYER)[0]?.status === 'arrived', 48 + 20);
  await county.until(county.state.epoch + 2);
  const [order] = ordersOf(county, BUYER);
  expect(order).toMatchObject({ status: 'arrived', goodsCents: 4_000, deal: { townId: SELLER } });
  expect(bricks()).toBe(had + 4);
  expect(county.trade(SELLER).flows[BUYER]).toMatchObject({
    dispatched: { 砖: 4 },
    settlementsCents: 4_000,
  });
  expect(county.town(SELLER).state.agreements!.obligations[`${deal.id}.1.1`]!.status).toBe(
    'fulfilled',
  );

  // Two a day will do: the buyer says so from home, in a deal that stands in their own town.
  does(BUYER, buyer, 'propose_agreement', {
    template: 'buy',
    as_enterprise_id: 'grocery',
    to_person: seller,
    text: '往后每天两块。',
    commodity: '砖',
    quantity: 2,
    amount_yuan: 20,
    due_time: '第 4 天 08:00',
  });
  const less = last(BUYER);
  // And the old one is over when both say so.
  does(SELLER, seller, 'propose_agreement', {
    template: 'end',
    to_person: buyer,
    text: '四块的那份不做了。',
    ref_id: deal.id,
  });
  const end = last(SELLER);
  await county.until(county.state.epoch + 2);
  does(SELLER, seller, 'respond_agreement', { ref_id: `${BUYER}/${less.id}`, answer: 'accept' });
  does(BUYER, buyer, 'respond_agreement', { ref_id: `${SELLER}/${end.id}`, answer: 'accept' });
  const before = bricks();
  await county.untilSo(() => ordersOf(county, BUYER)[1]?.status === 'arrived', 72 + 20);
  await county.until(county.state.epoch + 2);
  expect(county.town(SELLER).state.agreements!.agreements[deal.id]).toMatchObject({
    status: 'ended',
  });
  expect(ordersOf(county, BUYER).map(({ quantity, status }) => [quantity, status])).toEqual([
    [4, 'arrived'],
    [2, 'arrived'],
  ]);
  expect(bricks()).toBe(before + 2);
  expect(county.town(BUYER).state.agreements!.obligations[`${less.id}.1`]!.status).toBe(
    'fulfilled',
  );
  expect(reads(BUYER, buyer)).toBe('');
  expect(audits(county)).toEqual([]);
}, 240_000);
