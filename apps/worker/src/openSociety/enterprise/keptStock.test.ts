/** The owner's number is what gets made, however many are at work, and the day's books add up. */
import {
  activeFactorySessions,
  factoryStateOf,
  firmBookOf,
  firmStockOf,
  goneToSomebody,
  lastClosedDay,
} from '@aivilization/world';
import { afterEach, expect, test } from 'vitest';
import type { OpenSocietyRuntime } from '../runtime';
import {
  bootTown,
  callTool,
  closeTowns,
  giveFirmGoods,
  moveTo,
} from '../testFixtures/townForTools';

afterEach(closeTowns);

const NOODLES = '一碗面';
const HOUR = 3_600_000;
const shop = (runtime: OpenSocietyRuntime) => runtime.state.world.enterprises['noodle-shop']!;
const had = (runtime: OpenSocietyRuntime) => {
  const { warehouse, counter, underWay } = firmStockOf(runtime.state.world, shop(runtime), NOODLES);
  return { there: warehouse + counter, underWay };
};

function openShop(target: number) {
  const { runtime } = bootTown({ count: 40, withLife: true });
  const firm = shop(runtime);
  const owner = String(firm.ownerAgentId);
  const cook = String(firm.employeeAgentIds[0]);
  for (const id of [owner, cook]) moveTo(runtime, id, firm.placeId!);
  for (const good of ['挂面', '猪肉', '蔬菜', '运输服务', '食用油', '包装耗材', '电'])
    giveFirmGoods(runtime, firm.enterpriseId, good, 1_000);
  const set = callTool(runtime, owner, 'set_shop_policy', {
    skus: [{ commodity: NOODLES, target_stock: target, target_shelf: 10 }],
  });
  expect(set.ok, JSON.stringify(set)).toBe(true);
  const work = (id: string) => {
    const at = callTool(runtime, id, 'work_shift', { action: 'start', hours: 6 });
    expect(at.ok, JSON.stringify(at)).toBe(true);
    runtime.finishTurn(id, { summary: '上工' });
    return at;
  };
  // As a town goes: a little at a time, so that what is sold is made again.
  const wait = (ms: number, label: string) => {
    const until = runtime.state.world.clock.now + ms;
    for (let step = 0; runtime.state.world.clock.now < until; step += 1) {
      const left = until - runtime.state.world.clock.now;
      const passed = runtime.advanceTime(Math.min(HOUR / 3, left), `${label}-${step}`);
      expect(passed.ok, passed.error).toBe(true);
    }
  };
  return { runtime, owner, cook, work, wait };
}

test('two at the stove share one number, stop at it, go on when some is gone, and are paid', () => {
  const { runtime, owner, cook, work, wait } = openShop(50);
  const before = had(runtime).there;
  work(cook);
  // The second one makes only what the first one is not making already.
  work(owner);
  const now = had(runtime);
  expect(now.there + now.underWay).toBe(50);
  wait(4 * HOUR, 'made');
  expect(had(runtime)).toEqual({ there: 50, underWay: 0 });
  expect(before).toBeLessThan(50);
  // Still at work, and nobody makes more.
  expect(activeFactorySessions(factoryStateOf(runtime.state.world))).not.toContainEqual(
    expect.objectContaining({ enterpriseId: 'noodle-shop' }),
  );
  giveFirmGoods(runtime, 'noodle-shop', NOODLES, -8);
  wait(HOUR - 600_000, 'again');
  expect(had(runtime)).toEqual({ there: 50, underWay: 0 });
  wait(2 * HOUR, 'over');
  const claim = Object.values(shop(runtime).earnedPayroll?.claims ?? {}).find(
    (one) => one.actorId === cook,
  );
  expect(claim?.earnedCents ?? 0).toBeGreaterThan(0);

  // Hours at work are written down as they end and not by the minute, idle or not.
  const written = runtime.journal.commits.flatMap(({ worldEvents }) =>
    (worldEvents ?? []).filter(({ type }) => type === 'ResidentLaborCommitted'),
  );
  expect(written.length).toBeLessThan(20);

  // The day closed at midnight: had + made = went + spoiled + left.
  wait(24 * HOUR - (runtime.state.world.clock.now % (24 * HOUR)) + 60_000, 'midnight');
  const day = lastClosedDay(firmBookOf(runtime.state.world, 'noodle-shop'))!;
  // What the shop sold at noon was made again as well.
  expect(day.made[NOODLES]).toBeGreaterThanOrEqual(50 - before + 8);
  expect(day.opened[NOODLES]).toBe(before);
  expect(day.opened[NOODLES]! + day.made[NOODLES]!).toBeCloseTo(
    goneToSomebody(day, NOODLES) + (day.spoiled[NOODLES] ?? 0) + (day.left[NOODLES] ?? 0),
    5,
  );
  const mine = JSON.stringify(
    callTool(runtime, owner, 'query_table', { topic: 'business', scope: 'mine' }),
  );
  for (const said of ['how_it_went', 'made_yesterday', 'spoiled_yesterday'])
    expect(mine).toContain(said);
});

test('an owner who keeps none has none made, and one who keeps many has them made at a loss', () => {
  const { runtime, cook, work, wait } = openShop(0);
  const before = had(runtime).there;
  work(cook);
  wait(3 * HOUR, 'idle');
  expect(had(runtime)).toEqual({ there: before, underWay: 0 });
  closeTowns();
  const many = openShop(500);
  many.work(many.cook);
  expect(had(many.runtime).underWay).toBeGreaterThan(50);
});
