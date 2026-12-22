/**
 * What a resident of the town `residents init` founds is told, call by call: the first real-model
 * slice (item 158) read each of these answers wrong because the town had said it wrong.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { dueResidents, OpenSocietyRuntime } from '@aivilization/worker';
import { foundingManifest } from './operator/founding';
import { executeResidentAgentTool } from './residentAgentTools';

const MINUTE = 60_000;
let root: string;
let runtime: OpenSocietyRuntime;
let calls = 0;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'whole-town-'));
  runtime = new OpenSocietyRuntime(
    join(root, 'town'),
    foundingManifest({ count: '40', seed: 's' }),
  );
});
afterAll(() => {
  runtime.close();
  rmSync(root, { recursive: true, force: true });
});

const say = async (actorId: string, name: string, args: Record<string, unknown>) =>
  (
    await executeResidentAgentTool(
      { name, arguments: JSON.stringify(args) },
      { endpoint: 'http://in-process.test', token: 't' },
      (request) =>
        Promise.resolve(runtime.invoke(actorId, { ...request, requestId: `whole-${++calls}` })),
    )
  ).content;
const adultsAt = (test: (id: string) => boolean) =>
  Object.keys(runtime.state.world.agents)
    .sort()
    .filter((id) => runtime.state.world.agents[id]!.lifeStage !== 'child' && test(id));

test('a town founded without a profile has the whole life layer', () => {
  const { policy } = runtime.manifest;
  for (const layer of ['nearby', 'body', 'routines', 'interrupts', 'mood', 'socialNeed'] as const)
    expect(policy[layer], layer).toBeDefined();
});

test('the calendar and the jobs table hold what other answers send a resident to find', async () => {
  const [anyone] = adultsAt(() => true) as [string];
  runtime.beginTurn(anyone);
  const calendar = await say(anyone, 'query_table', { topic: 'calendar' });
  expect(calendar).toMatch(/today=第 1 天，2025-01-01，农历腊月初二/u);
  expect(calendar).toMatch(/is_market_day=false \| next_market_day=第 3 天（农历腊月初四）/u);
  expect(calendar).toContain('county-market');
  const jobs = await say(anyone, 'query_table', { topic: 'jobs', scope: 'open' });
  expect(jobs).toMatch(/public_post\t.*\n护士\t142\.8\t8\t1\t1\t/u);
  runtime.finishTurn(anyone, { summary: '' });
});

test('sleep says when it ends, and a refusal meanwhile says it in town time', async () => {
  const [sleeper] = adultsAt((id) => runtime.state.world.transitByAgent?.[id] === undefined) as [
    string,
  ];
  runtime.beginTurn(sleeper);
  expect(await say(sleeper, 'sleep_or_rest', { action: 'sleep', hours: 7 })).toContain(
    '第 1 天 07:00 结束',
  );
  const refused = await say(sleeper, 'sleep_or_rest', { action: 'sleep', hours: 1 });
  expect(refused).toContain('第 1 天 07:00');
  expect(refused).not.toMatch(/simulation time|\d{6,}/u);
  expect(await say(sleeper, 'wait_until', { summary: '睡了', until_time: '明天 08:00' })).toContain(
    '第 1 天 07:00 结束就叫醒你',
  );
  runtime.finishTurn(sleeper, { summary: '' });
});

test('nobody is woken on the way by a time they set themselves, and arrival wakes them', async () => {
  const [walker] = adultsAt(
    (id) =>
      runtime.state.world.agents[id]!.locationId === 'county-home-3' &&
      runtime.state.world.activityTimeByAgent[id] === undefined,
  ) as [string];
  const { wakeGrid } = runtime.manifest.policy;
  runtime.beginTurn(walker);
  expect(await say(walker, 'go_to', { destination: 'county-clinic' })).toMatch(
    /路上约 13 分钟，约 第 1 天 00:13 到/u,
  );
  expect(await say(walker, 'wait_until', { summary: '路上', until_time: '5 分钟后' })).toMatch(
    /到了就叫醒你。交接：路上$/u,
  );
  runtime.finishTurn(walker, { summary: '' });
  const due = () => dueResidents(runtime.state, runtime.manifest.policy).includes(walker);
  runtime.advanceTime(5 * MINUTE, 'walk-1');
  expect(runtime.state.world.clock.now % wakeGrid!.quantumMs).toBe(0);
  expect(due()).toBe(false);
  runtime.advanceTime(10 * MINUTE, 'walk-2');
  expect(runtime.state.world.agents[walker]!.locationId).toBe('county-clinic');
  expect(due()).toBe(true);
});

test('a good nobody sells is not offered from the port', async () => {
  const [anyone] = adultsAt(() => true) as [string];
  runtime.beginTurn(anyone);
  const answer = await say(anyone, 'market_buy', { item_or_offer_id: '一碗面' });
  expect(answer).toContain('没有叫「一碗面」的商品');
  expect(answer).not.toContain('port_or_intertown_trade');
  runtime.finishTurn(anyone, { summary: '' });
});

const pass = (ms: number) => {
  const until = runtime.state.world.clock.now + ms;
  while (runtime.state.world.clock.now < until)
    runtime.advanceTime(until - runtime.state.world.clock.now, `pass-${++calls}`);
};

test('a time that came while the resident was thinking wakes them now', async () => {
  const owner = 'g2-r05';
  runtime.beginTurn(owner);
  pass(10 * MINUTE);
  const told = await say(owner, 'wait_until', { summary: '等等', until_time: '第 1 天 00:05' });
  expect(told).toMatch(/第 1 天 00:05 已经过了（现在 第 1 天 \d\d:\d\d），马上叫醒你/u);
  runtime.finishTurn(owner, { summary: '' });
  expect(runtime.state.residents[owner]!.nextWakeAt).toBe(runtime.state.world.clock.now);
  expect(dueResidents(runtime.state, runtime.manifest.policy)).toContain(owner);
});

test('a bare clock time in a wait is the first one since the resident woke', async () => {
  const owner = 'g2-r05';
  runtime.beginTurn(owner);
  const woke = runtime.state.world.clock.now;
  pass(10 * MINUTE);
  const minute = Math.round((woke + 5 * MINUTE) / MINUTE);
  const clock = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  expect(await say(owner, 'wait_until', { summary: '等等', until_time: clock })).toContain(
    `第 1 天 ${clock} 已经过了`,
  );
  runtime.finishTurn(owner, { summary: '' });
});

const shop = () => runtime.state.world.enterprises.supermarket!;
const goTo = async (actorId: string, destination: string) => {
  runtime.beginTurn(actorId);
  await say(actorId, 'go_to', { destination });
  runtime.finishTurn(actorId, { summary: '' });
  while (runtime.state.world.agents[actorId]!.locationId !== destination) pass(5 * MINUTE);
};
const flourOnShelf = () =>
  Object.values(runtime.state.world.residentCommerce!.offers)
    .filter((o) => o.sellerAccount?.id === 'supermarket' && o.commodity === '面粉' && o.active)
    .reduce((sum, o) => sum + (o.shelf ?? 0), 0);

test('a shop owner takes goods from their own shop and pays the shop for them', async () => {
  const world = () => runtime.state.world;
  const owner = String(shop().ownerAgentId);
  const buy = (quantity: number) =>
    say(owner, 'market_buy', { item_or_offer_id: '面粉', quantity });
  await goTo(owner, 'county-supermarket');
  runtime.beginTurn(owner);
  expect(await say(owner, 'eat_or_use', { item: '面粉' })).toMatch(
    /你自家的「惠民超市」有 60 份.*market_buy/u,
  );
  expect(await buy(2)).toMatch(/还没定价[^]*set_shop_policy/u);
  await say(owner, 'set_shop_policy', {
    firm_id: 'supermarket',
    skus: [{ commodity: '面粉', retail_price_yuan: 5, target_shelf: 0 }],
  });
  // Nothing is on the counter: it is all in the back.
  expect(flourOnShelf()).toBe(0);
  const mine = world().agents[owner]!.balance;
  const till = shop().balance;
  const orders = Object.keys(world().residentCommerce!.orders).length;
  expect(await buy(2)).toContain('从自家「惠民超市」拿了 面粉 ×2，按标价 5 元/份付给店里 10 元');
  expect(mine - world().agents[owner]!.balance).toBe(1000);
  expect(shop().balance - till).toBe(1000);
  expect(shop().inventory['面粉']).toBe(58);
  expect(world().agents[owner]!.inventory['面粉']).toBe(2);
  // Not a sale: an owner cannot make up custom for their own shop.
  expect(Object.keys(world().residentCommerce!.orders)).toHaveLength(orders);
  expect(await buy(99)).toMatch(/里只有 58 份面粉/u);
  await say(owner, 'set_shop_policy', {
    firm_id: 'supermarket',
    skus: [{ commodity: '面粉', target_shelf: 58 }],
  });
  expect([flourOnShelf(), shop().inventory['面粉'] ?? 0]).toEqual([58, 0]);
  expect(await buy(1)).toContain('从自家「惠民超市」拿了 面粉 ×1');
  expect(flourOnShelf()).toBe(57);
  runtime.finishTurn(owner, { summary: '' });
});

test('who would go hungry in their sleep eats first, and an eating habit wakes nobody', async () => {
  const [clerk] = shop().employeeAgentIds.map(String) as [string];
  await goTo(clerk, 'county-supermarket');
  runtime.beginTurn(clerk);
  expect(await say(clerk, 'market_buy', { item_or_offer_id: '面粉', quantity: 5 })).toContain(
    '购买 面粉 ×5',
  );
  const { satiety } = runtime.state.world.agents[clerk]!.physiology;
  // Not hungry at bedtime, hungry some hours later.
  await say(clerk, 'manage_habit', {
    action: 'set',
    kind: 'eat',
    item: '面粉',
    below_threshold: Math.floor(satiety) - 4,
  });
  expect(await say(clerk, 'sleep_or_rest', { action: 'sleep', hours: 7 })).toMatch(
    /睡前先吃了 面粉 ×\d；休息 7 小时，第 \d 天/u,
  );
  await say(clerk, 'wait_until', { summary: '睡了' });
  runtime.finishTurn(clerk, { summary: '' });
  const wakes = new Set<string>();
  const wakesAt = runtime.state.world.activityTimeByAgent[clerk]!.availableAt;
  while (runtime.state.world.clock.now < wakesAt) {
    wakes.add(runtime.state.residents[clerk]!.wakeReason);
    pass(5 * MINUTE);
  }
  expect([...wakes]).toEqual(['free-activity']);
  expect(runtime.state.residents[clerk]!.wakeReason).toBe('activity-completed:sleep');
});
