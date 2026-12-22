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
