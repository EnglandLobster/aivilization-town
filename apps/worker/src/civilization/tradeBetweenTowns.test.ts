/**
 * What passes between two real towns: an order's money, goods and road time, posts, a made good. Every
 * town's own books must close at the end, each cent under its name.
 */
import { comingTo, firmBookOf, publicInfraTierOf, readPublicInfraState } from '@aivilization/world';
import { afterEach, describe, expect, test } from 'vitest';
import { resultsToTell } from '../openSociety/toldResults';
import {
  HOUR,
  SELLER,
  BUYER,
  BRICKS,
  PRICE_CENTS,
  boss,
  buys,
  ordersOf,
  audits,
  County,
  bricksOnTheCounter,
  definition,
  towns,
  closeCounties,
} from './countyFixture';

afterEach(closeCounties);

const THIRD = Object.keys(towns).find((id) => id !== SELLER && id !== BUYER)!;

describe('an order at a counter in another town', () => {
  test('pays price and freight once, is a sale like any other there, and takes the road its time', async () => {
    const { county, counterId } = await bricksOnTheCounter([SELLER, BUYER]);
    buys(county, BUYER, counterId, BRICKS);
    const route = definition.routes.find(({ towns: ends }) =>
      [SELLER, BUYER].every((town) => ends.includes(town)),
    )!;
    const [order] = ordersOf(county, BUYER);
    const kg = towns[SELLER]!.w1!.port.goods.find((good) => good.commodity === '砖')!.unitWeightKg;
    expect(order).toMatchObject({
      goodsCents: PRICE_CENTS,
      freightCents: Math.round(BRICKS * kg * route.distanceKm * route.freight.feePerKgKm),
    });
    // Ordered at 12, heard of at 13, on the lorry of 14:00, there at the road's own speed.
    const drive = (route.distanceKm / route.freight.speedKmPerHour) * HOUR;
    const bricks = () =>
      county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    const before = county.town(SELLER).state.world.enterprises['brickworks']!.balance;
    await county.until(14);
    expect(
      county.town(SELLER).state.world.enterprises['brickworks']!.balance - before,
    ).toBeGreaterThanOrEqual(PRICE_CENTS);
    await county.until(Math.floor((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(0);
    // At the freight station; a lorry of the hour takes them on through town.
    await county.until(Math.ceil((14 * HOUR + drive) / HOUR));
    expect(bricks()).toBe(0);
    const buyer = county.town(BUYER);
    expect(comingTo(buyer.state.world, 'grocery')).toMatchObject({ 砖: BRICKS });
    await county.until(Math.ceil((14 * HOUR + drive) / HOUR) + 2);
    expect(bricks()).toBe(BRICKS);
    // Both hear of it, once each.
    const told = (town: string, firm: string) =>
      resultsToTell(county.town(town).state, boss(county.town(town), firm)).filter(
        ({ kind }) => kind === 'with-town',
      );
    expect(told(BUYER, 'grocery')).toMatchObject([{ came: 'goods', quantity: BRICKS }]);
    expect(told(SELLER, 'brickworks')).toMatchObject([{ came: 'money', cents: PRICE_CENTS }]);
    // Its books have it beside what it sold at home.
    const books = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'query_table', {
      topic: 'business',
      filter: 'brickworks',
    });
    const [, sold] = /"sold_today_yuan":([\d.]+)/u.exec(JSON.stringify(books))!;
    expect(Number(sold) * 100).toBeGreaterThanOrEqual(PRICE_CENTS);
    expect(audits(county)).toEqual([]);
  });

  test('is kept what there is until the lorry leaves, at the price it was told, and paid back the rest', async () => {
    const { county, counterId } = await bricksOnTheCounter();
    // The ID says where it is sold, whatever way they say they order it.
    for (const town of [BUYER, THIRD]) buys(county, town, counterId, BRICKS, { online: true });
    // Fewer on the counter and dearer, while both orders are on their way there.
    const HAS = BRICKS + 1;
    const changed = county.call(
      SELLER,
      boss(county.town(SELLER), 'brickworks'),
      'set_shop_policy',
      {
        firm_id: 'brickworks',
        auto_restock: false,
        skus: [{ commodity: '砖', retail_price_yuan: 900, target_shelf: HAS }],
      },
    );
    expect(changed, JSON.stringify(changed)).toMatchObject({ ok: true });
    const bricks = (town: string) => ordersOf(county, town).find((one) => one.commodity === '砖')!;
    await county.until(16);
    const orders = [BUYER, THIRD].map(bricks);
    // One came first and has all of it; the other has the one that was left.
    expect(orders.map(({ quantity }) => quantity).sort()).toEqual([1, BRICKS]);
    const short = orders.find(({ quantity }) => quantity === 1)!;
    expect(short).toMatchObject({
      goodsCents: 1_000,
      paidBack: { quantity: BRICKS - 1, why: 'trade:counter-short' },
    });
    // They read there what became of it.
    const table = county.call(
      short.buyerTown,
      boss(county.town(short.buyerTown), 'grocery'),
      'query_table',
      { topic: 'online', scope: 'mine' },
    );
    expect(JSON.stringify(table)).toContain(`${BRICKS - 1} 份没有发货`);
    await county.untilSo(() => [BUYER, THIRD].every((id) => bricks(id).status === 'arrived'), 40);
    expect(bricks(short.buyerTown)).toMatchObject({ status: 'arrived', quantity: 1 });
    expect(audits(county)).toEqual([]);
  });

  test('sells out to whoever asked first, and fills up there by itself when that is cheaper', async () => {
    const { county } = await bricksOnTheCounter();
    const heard = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).find(
      (one) => one.commodity === '五金件',
    )!;
    const counterId = `${SELLER}/${heard.offerId}`;
    const most = heard.left;
    const purse = () => county.town(THIRD).state.world.enterprises['grocery']!.balance;
    // Both want all of them before either town can hear of the other. Who comes second waits there,
    // has what comes onto the counter until the lorry leaves at 14, and the rest is paid back.
    buys(county, BUYER, counterId, most);
    const had = purse();
    buys(county, THIRD, counterId, most);
    const paid = had - purse();
    expect(paid).toBeGreaterThan(0);

    const HAS = 8;
    const keep = (units: number) =>
      county.call(BUYER, boss(county.town(BUYER), 'grocery'), 'set_shop_policy', {
        firm_id: 'grocery',
        auto_restock: true,
        buy_from: 'cheapest',
        skus: [{ commodity: '砖', retail_price_yuan: 900, target_shelf: 0, target_stock: units }],
      });
    const orders = () => ordersOf(county, BUYER).filter((one) => one.commodity === '砖');
    const stock = () => county.town(BUYER).state.world.enterprises['grocery']!.inventory['砖'] ?? 0;
    // An empty shelf is filled where goods are nearest: ordered at 18, here within some hours.
    expect(keep(HAS)).toMatchObject({ ok: true });
    await county.until(16);
    const [first, second] = [BUYER, THIRD].map(
      (town) => ordersOf(county, town).find((one) => one.commodity === '五金件')!,
    );
    expect(first).toMatchObject({ quantity: most });
    expect(first!.paidBack).toBeUndefined();
    const { quantity: back = 0, cents = 0 } = second!.paidBack ?? {};
    expect((second!.status === 'refunded' ? 0 : second!.quantity) + back).toBe(most);
    expect(cents).toBeLessThanOrEqual(paid);
    await county.until(22);
    expect([stock(), orders()]).toEqual([HAS, []]);
    // What it is short of later can wait for the lorry; once ordered it is not ordered again.
    expect(keep(HAS + BRICKS)).toMatchObject({ ok: true });
    await county.untilSo(() => stock() === HAS + BRICKS, 48);
    // Past the next time the shop looks what it is short of.
    await county.until(county.state.epoch + 7);
    expect(orders().map((one) => one.quantity)).toEqual([BRICKS]);
    expect(stock()).toBe(HAS + BRICKS);
    expect(audits(county)).toEqual([]);
  });
});

test("a town's own works buy next door what lands cheaper than at the port, or do without it", async () => {
  const { county } = await bricksOnTheCounter();
  const starts = (town: string) => {
    const { world } = county.town(town).state;
    const mayorId = world.publicGovernance!.authority.offices!.seats['mayor']!.holder!.residentId;
    const spent = county.call(town, mayorId, 'civic_governance', {
      action: 'public_spend',
      to_account: 'infra:clinic',
      amount_yuan: 4_400,
    });
    expect(spent, JSON.stringify(spent)).toMatchObject({ ok: true });
    return world.treasury! - county.town(town).state.world.treasury!;
  };
  const isBuilt = (town: string) =>
    publicInfraTierOf(county.town(town).state.world, 'clinic') === 1;
  const forWorks = (town: string) =>
    ordersOf(county, town).filter((one) => one.buyerWorksId === 'clinic');

  const paid = starts(BUYER);
  const bricks = forWorks(BUYER).find((one) => one.commodity === '砖')!;
  expect(bricks).toMatchObject({ quantity: 2, status: 'ordered', unitPriceCents: 1_000 });
  expect(paid).toBeGreaterThan(bricks.goodsCents + bricks.freightCents);
  expect(isBuilt(BUYER)).toBe(false);

  // For the third town the counter is closed before its order gets there.
  await county.until(14);
  starts(THIRD);
  const closed = county.call(SELLER, boss(county.town(SELLER), 'brickworks'), 'market_sell', {
    action: 'withdraw',
    offer_id: bricks.offerId,
  });
  expect(closed, JSON.stringify(closed)).toMatchObject({ ok: true });
  await county.until(18);
  expect(forWorks(THIRD).find((one) => one.commodity === '砖')).toMatchObject({
    status: 'refunded',
  });
  expect(isBuilt(THIRD)).toBe(false);

  await county.untilSo(() => isBuilt(BUYER) && isBuilt(THIRD), 46);
  expect(forWorks(BUYER).every((one) => one.status === 'arrived')).toBe(true);
  for (const town of [BUYER, THIRD]) {
    expect(isBuilt(town), town).toBe(true);
    expect(readPublicInfraState(county.town(town).state.world)!.works).toEqual({});
  }
  expect(audits(county)).toEqual([]);
});

test('a post is read next door, a notice on a wall is not; a good somebody made is known there by its name', async () => {
  const county = new County([SELLER, BUYER]);
  await county.until(9);
  const writer = boss(county.town(SELLER), 'brickworks');
  for (const args of [
    { action: 'post', board_id: 'app-shops', title: '卖砖', text: '网上说的砖' },
    { action: 'notice', text: '墙上贴的砖' },
  ])
    expect(county.call(SELLER, writer, 'post_public', args)).toMatchObject({ ok: true });
  const cook = boss(county.town(SELLER), 'noodle-shop');
  const does = (town: string, who: string, name: string, args: Record<string, unknown>) => {
    const answer = county.call(town, who, name, args);
    expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true });
    return JSON.stringify(answer);
  };
  const { placeId } = county.town(SELLER).state.world.enterprises['noodle-shop']!;
  if (county.town(SELLER).state.world.agents[cook]!.locationId !== placeId)
    does(SELLER, cook, 'go_to', { destination: placeId });
  await county.until(10);
  does(SELLER, cook, 'cook_or_craft', {
    action: 'try',
    recipe_name: '肉酱',
    method: 'heat',
    materials: [
      { commodity: '猪肉', quantity: 4 },
      { commodity: '蔬菜', quantity: 2 },
    ],
    firm_id: 'noodle-shop',
  });
  await county.until(12);
  const read = does(BUYER, boss(county.town(BUYER), 'grocery'), 'query_table', { topic: 'board' });
  expect(read).toContain('网上说的砖');
  expect(read).not.toContain('墙上贴的砖');
  // The visitors of the afternoon, who eat what a town makes, have been and gone.
  await county.until(16);
  // The shop's book has it as made, not as there before.
  const page = firmBookOf(county.town(SELLER).state.world, 'noodle-shop')!.today;
  const [sauce] = Object.keys(page.made).filter((one) => one.startsWith('肉酱'));
  expect(page.opened[sauce!] ?? 0).toBe(0);
  does(SELLER, cook, 'set_shop_policy', {
    firm_id: 'noodle-shop',
    skus: [{ commodity: '肉酱', retail_price_yuan: 20, target_shelf: 2 }],
  });
  await county.until(18);
  const buyer = boss(county.town(BUYER), 'grocery');
  const heard = Object.values(county.trade(BUYER).elsewhere[SELLER]!.counters).find((one) =>
    one.commodity.startsWith('肉酱'),
  )!;
  does(BUYER, buyer, 'market_buy', {
    item_or_offer_id: `${SELLER}/${heard.offerId}`,
    quantity: 2,
    as_enterprise_id: 'grocery',
  });
  await county.until(30);
  const { inventory } = county.town(BUYER).state.world.enterprises['grocery']!;
  const [good] = Object.keys(inventory).filter((one) => one.startsWith('肉酱'));
  expect(inventory[good!]).toBe(2);
  // It is sold on by the name people call it, and what it was made of is told with it.
  does(BUYER, buyer, 'market_sell', {
    action: 'list',
    commodity: '肉酱',
    quantity: 2,
    unit_price_yuan: 30,
    as_enterprise_id: 'grocery',
  });
  expect(does(BUYER, buyer, 'query_table', { topic: 'market', filter: '肉酱' })).toContain(
    '猪肉、蔬菜',
  );
  expect(audits(county)).toEqual([]);
});
