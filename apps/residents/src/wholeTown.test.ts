/**
 * Arrangements of the whole town (`residents init`) that the rehearsal does not reach by itself in
 * a day or two (`rehearsal/rehearsal.ts` checks what residents are told in general).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { OpenSocietyRuntime } from '@aivilization/worker';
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

test('a town founded without a profile has the whole life layer', () => {
  const { policy } = runtime.manifest;
  for (const layer of ['nearby', 'body', 'routines', 'interrupts', 'mood', 'socialNeed'] as const)
    expect(policy[layer], layer).toBeDefined();
});

const pass = (ms: number) => {
  const until = runtime.state.world.clock.now + ms;
  while (runtime.state.world.clock.now < until)
    runtime.advanceTime(until - runtime.state.world.clock.now, `pass-${++calls}`);
};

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
    /你自家的「惠民超市」有 60 份，但还没定价：用 set_shop_policy/u,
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
  // A whole night in small steps: 2 to 3 seconds on a remote runner, more on a busy one.
}, 20_000);
