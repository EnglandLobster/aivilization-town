/** Four shops held back by four things: each owner reads which it was, and the money adds up. */
import {
  goShopping,
  landPricesOf,
  spotOfPlace,
  withFirmBooksOpened,
  writeLandPrices,
  type WorldProjection,
} from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import type { OpenSocietyRuntime } from '../runtime';
import {
  bootTown,
  callTool,
  closeTowns,
  giveFirmGoods,
  moveTo,
  setState,
} from '../testFixtures/townForTools';
import { firmWhy } from './firmWhy';

afterEach(closeTowns);

const NOODLES = '一碗面';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const LASTING = ['挂面', '运输服务', '食用油', '包装耗材', '电'];
const FRESH = ['猪肉', '蔬菜'];

type Case = {
  readonly each?: number;
  readonly works?: boolean;
  readonly target?: number;
  readonly hours?: number;
};
/** The noodle shop with the restaurant beside it selling the same bowl, over two nights. */
function lived(
  { each = 200, works = true, target = 25, hours = 6 }: Case,
  change?: (r: OpenSocietyRuntime) => void,
) {
  const { runtime } = bootTown({ count: 40, withLife: true });
  const { world } = runtime.state;
  const firm = world.enterprises['noodle-shop']!;
  const other = world.enterprises['restaurant']!;
  const [owner, cook] = [String(firm.ownerAgentId), String(firm.employeeAgentIds[0])];
  moveTo(runtime, cook, firm.placeId!);
  const stockUp = (goods: readonly string[], to: number) => {
    const { inventory } = runtime.state.world.enterprises['noodle-shop']!;
    for (const good of goods)
      giveFirmGoods(runtime, 'noodle-shop', good, to - (inventory[good] ?? 0));
  };
  stockUp(LASTING, each);
  stockUp(FRESH, each / 10);
  const price = (id: string, by: string, yuan: number, stock: number, shelf: number) => {
    const set = callTool(runtime, by, 'set_shop_policy', {
      firm_id: id,
      auto_restock: false,
      skus: [
        { commodity: NOODLES, retail_price_yuan: yuan, target_stock: stock, target_shelf: shelf },
      ],
    });
    expect(set.ok, JSON.stringify(set)).toBe(true);
  };
  const nextDoor = () => {
    giveFirmGoods(runtime, other.enterpriseId, NOODLES, 500);
    price(other.enterpriseId, String(other.ownerAgentId), 12, 500, 200);
  };
  nextDoor();
  price(firm.enterpriseId, owner, 12, target, 20);
  change?.(runtime);
  // What was handed to them for the trial was there from the start.
  const { firmBooks: _before, ...rest } = runtime.state.world as WorldProjection & {
    readonly firmBooks?: unknown;
  };
  void _before;
  setState(runtime, { ...runtime.state, world: withFirmBooksOpened(rest as WorldProjection) });
  const until = 2 * DAY + HOUR;
  for (let step = 0; runtime.state.world.clock.now < until; step += 1) {
    const { now } = runtime.state.world.clock;
    // A bowl does not keep: next door cooks every morning.
    if (now % DAY >= 8 * HOUR && now % DAY < 9 * HOUR) nextDoor();
    if (works && now % DAY >= 8 * HOUR && now % DAY < 9 * HOUR) {
      moveTo(runtime, cook, firm.placeId!);
      stockUp(FRESH, each / 10);
      callTool(runtime, cook, 'work_shift', { action: 'start', hours });
      runtime.finishTurn(cook, { summary: '上工' });
    }
    expect(runtime.advanceTime(HOUR, `hour-${step}`).ok).toBe(true);
  }
  const why = firmWhy(runtime, runtime.state.world.enterprises['noodle-shop']!)!;
  const { results } = why;
  expect(results.profitCents).toBeCloseTo(
    results.soldCents -
      results.boughtCents -
      results.wagesCents -
      results.wearCents +
      results.otherCents +
      results.stockCents,
    -1,
  );
  // Fresh food goes bad in every shop: what sets this one apart is the next thing.
  return { runtime, why, first: results.causes.find(({ kind }) => kind !== 'spoiled')?.kind };
}

test('nobody at work: hands', () => {
  const { why, first } = lived({ works: false, target: 120 });
  expect(first, why.text).toBe('hands');
  expect(why.text).toContain('没人上工');
});

test('materials gone: materials, by name', () => {
  const { why, first } = lived({ each: 10, target: 120 });
  expect(first, why.text).toBe('materials');
  expect(why.text).toContain('缺料');
});

test('dearer than next door: price', () => {
  const { why, first } = lived({ hours: 2 }, (runtime) => {
    const { ownerAgentId, enterpriseId } = runtime.state.world.enterprises['noodle-shop']!;
    const set = callTool(runtime, String(ownerAgentId), 'set_shop_policy', {
      firm_id: enterpriseId,
      skus: [{ commodity: NOODLES, retail_price_yuan: 15 }],
    });
    expect(set.ok, JSON.stringify(set)).toBe(true);
  });
  expect(first, why.text).toBe('price');
  expect(why.text).toMatch(/一碗面比别家贵[一二三四五]成/u);
});

test('a street nobody passes: the spot', () => {
  const { why, first } = lived({ hours: 2 }, (runtime) => {
    const { state } = runtime;
    const prices = landPricesOf(state.world)!;
    const spot = spotOfPlace(state.world, state.world.enterprises['noodle-shop']!.placeId!)!;
    const spots = Object.fromEntries(
      Object.entries(prices.spots).map(([id, one]) => [
        id,
        one === spot ? { ...one, passers: 10 } : one,
      ]),
    );
    setState(runtime, { ...state, world: writeLandPrices(state.world, { ...prices, spots }) });
  });
  expect(first, why.text).toBe('spot');
  expect(why.text).toContain('门口路过的人少');
});

test('whoever picks a shop goes by the price, and what is missed is what a usual price would sell', () => {
  const counter = (id: string, unitPrice: number) => ({
    id,
    sellerId: id,
    kind: 'goods',
    commodity: NOODLES,
    unitPrice,
    placeId: id,
    counter: true,
    shelf: 10_000,
    maxQuantity: 10_000,
    active: true,
  });
  const world = {
    agents: {},
    enterprises: {},
    residentCommerce: { offers: { a: counter('a', 1_000), b: counter('b', 2_000) } },
  } as unknown as WorldProjection;
  let n = 0;
  const { bought, pulls } = goShopping({
    world,
    errands: Array.from({ length: 1_000 }, () => ({ cents: 5_000, units: 1, wants: () => true })),
    most: () => Infinity,
    random: { nextFloat: () => ((n = (n + 0.618_034) % 1), n) },
  });
  const sold = bought.get('b')!;
  const { missed } = pulls.find(({ offerId }) => offerId === 'b')!;
  // Against a cheap shop that draws four times as many: one in five would come; now one in seventeen.
  expect(sold / 1_000).toBeCloseTo(0.25 / 4.25, 1);
  expect(missed.price! / 1_000).toBeCloseTo(1 / 5 - 0.25 / 4.25, 2);
});

test('what is put in or taken out by hand is no profit and no bill', () => {
  const { runtime } = bootTown({ count: 40, withLife: true });
  const firm = () => runtime.state.world.enterprises['noodle-shop']!;
  const owner = String(firm().ownerAgentId);
  const helper = Object.keys(runtime.state.world.agents).find((id) => id !== owner)!;
  const { agents } = runtime.state.world;
  const has = { ...agents[owner]!, inventory: { ...agents[owner]!.inventory, 板材: 20 } };
  setState(runtime, {
    ...runtime.state,
    world: withFirmBooksOpened({ ...runtime.state.world, agents: { ...agents, [owner]: has } }),
  });
  moveTo(runtime, owner, firm().placeId!);
  const call = (args: Record<string, unknown>) => {
    const done = callTool(runtime, owner, 'transfer_pay', args);
    expect(done.ok, JSON.stringify(done)).toBe(true);
  };
  call({ to_account: 'enterprise:noodle-shop', commodity: '板材', quantity: 20 });
  call({ to_account: helper, amount_yuan: 500, as_enterprise_id: 'noodle-shop' });
  runtime.finishTurn(owner, { summary: '放货' });
  for (let step = 0; runtime.state.world.clock.now < DAY + HOUR; step += 1)
    expect(runtime.advanceTime(HOUR, `hour-${step}`).ok).toBe(true);
  const why = firmWhy(runtime, firm())!;
  // Boards worth thousands came in and five hundred went out: neither is in how the shop did.
  expect(why.results.handedCents).toBeGreaterThan(1_000_000);
  expect(why.results.profitCents).toBeLessThan(200_000);
  expect(why.results.causes.find(({ kind }) => kind === 'bills')?.cents ?? 0).toBeLessThan(50_000);
  expect(why.text).toContain('另有经手放进店里');
}, 60_000);
