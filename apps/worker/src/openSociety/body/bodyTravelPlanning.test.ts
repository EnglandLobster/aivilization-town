import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, beforeAll, afterAll } from 'vitest';

// Legacy gen2 affordance-menu compatibility test; new towns default to toolSet: 'ai-native'.
let __prevToolSet: string | undefined;
beforeAll(() => {
  __prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
});
afterAll(() => {
  if (__prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
  else process.env.AIVILIZATION_RESIDENT_TOOL_SET = __prevToolSet;
});

import { createTownManifest, townV2LifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourseV2/legalCapacity';
import { walkMsBetween } from './bodyRoute';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
let seq = 0;
const requestId = (prefix: string) => `${prefix.replace(/[^a-zA-Z0-9_-]/gu, '_')}-${++seq}`;
const HOUR = 3_600_000;

function makeRuntime(count: 40 | 150 = 40): OpenSocietyRuntime {
  const root = mkdtempSync(join(tmpdir(), 'body-travel-planning-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count, seed: 's0', ...townV2LifeFeatures(1) }),
  );
  runtimes.push(runtime);
  return runtime;
}

function withTurn<T>(runtime: OpenSocietyRuntime, actor: string, run: () => T): T {
  runtime.beginTurn(actor);
  try {
    return run();
  } finally {
    runtime.finishTurn(actor, { summary: 'test' });
  }
}

function invoke(
  runtime: OpenSocietyRuntime,
  actor: string,
  name: string,
  args: Readonly<Record<string, unknown>>,
) {
  return withTurn(runtime, actor, () =>
    runtime.invoke(actor, { name, arguments: args, requestId: requestId(name) }),
  );
}

function adultAtPlace(runtime: OpenSocietyRuntime) {
  return Object.keys(runtime.state.residents)
    .sort()
    .find(
      (id) =>
        legalCapacityOf(runtime.state, id) === 'full' &&
        runtime.state.residents[id]?.deceased === undefined &&
        runtime.state.world.agents[id]?.locationId !== null &&
        runtime.state.world.agents[id]?.locationId !== undefined,
    )!;
}

function twoReachablePlaces(runtime: OpenSocietyRuntime, from: string) {
  const world = runtime.state.world;
  const places = Object.values(world.locations)
    .map((location) => String(location.locationId))
    .filter((id) => id !== from && walkMsBetween(world, from, id) !== undefined)
    .sort((a, b) => (walkMsBetween(world, from, a) ?? 0) - (walkMsBetween(world, from, b) ?? 0));
  const first = places[0]!;
  const second = places.find((id) => id !== first && (walkMsBetween(world, first, id) ?? 0) > 0)!;
  return [first, second] as const;
}

function bodyPlan(runtime: OpenSocietyRuntime, actor: string, to: string) {
  const now = runtime.state.world.clock.now;
  return invoke(runtime, actor, 'body.plan', {
    note: `go to ${to}`,
    validUntil: now + 6 * HOUR,
    legs: [{ kind: 'go', to, travel: { mode: 'walk' } }],
    replace: true,
  });
}

function advanceUntil(runtime: OpenSocietyRuntime, done: () => boolean, max = 80) {
  for (let step = 0; step < max && !done(); step += 1) {
    const advanced = runtime.advanceTime(5 * 60_000, requestId('advance'));
    expect(advanced.ok, advanced.error).toBe(true);
  }
}

describe('body travel planning facts', () => {
  test('a go intent written while travelling starts from the arriving place, not the place left', () => {
    const runtime = makeRuntime();
    const actor = adultAtPlace(runtime);
    const from = runtime.state.world.agents[actor]!.locationId!;
    const [first, second] = twoReachablePlaces(runtime, from);

    runtime.beginTurn(actor);
    runtime.invoke(actor, {
      name: 'world.move',
      arguments: { targetLocationId: first },
      requestId: requestId('move-first'),
    });
    expect(runtime.state.world.transitByAgent?.[actor]?.toLocationId).toBe(first);
    const planned = runtime.invoke(actor, {
      name: 'body.plan',
      arguments: {
        note: `go to ${second}`,
        validUntil: runtime.state.world.clock.now + 6 * HOUR,
        legs: [{ kind: 'go', to: second, travel: { mode: 'walk' } }],
        replace: true,
      },
      requestId: requestId('plan-second'),
    });
    runtime.finishTurn(actor, { summary: 'plan while travelling' });
    expect(planned.ok, planned.error).toBe(true);
    const intent = runtime.state.residents[actor]?.body?.intent;
    expect(intent?.legs[0]).toMatchObject({ kind: 'go', to: second });
    expect(intent?.bound[0]?.exact.origin).toBe(first);

    advanceUntil(
      runtime,
      () =>
        runtime.state.world.agents[actor]?.locationId === second &&
        runtime.state.world.transitByAgent?.[actor] === undefined &&
        runtime.state.residents[actor]?.body?.intent?.status === 'completed',
    );
    expect(runtime.state.residents[actor]?.body?.intent?.status).toBe('completed');
    expect(runtime.state.residents[actor]?.body?.intent?.stop).toBeUndefined();
    expect(runtime.state.world.agents[actor]?.locationId).toBe(second);
  }, 60_000);

  test('going to a person already on the road resolves to where they are going', () => {
    const runtime = makeRuntime();
    const actor = adultAtPlace(runtime);
    const target = Object.keys(runtime.state.residents)
      .sort()
      .find((id) => id !== actor && legalCapacityOf(runtime.state, id) === 'full')!;
    const targetFrom = runtime.state.world.agents[target]!.locationId!;
    const [dest] = twoReachablePlaces(runtime, targetFrom);
    expect(invoke(runtime, target, 'world.move', { targetLocationId: dest }).ok).toBe(true);
    expect(runtime.state.world.transitByAgent?.[target]?.toLocationId).toBe(dest);
    const planned = bodyPlan(runtime, actor, target);
    expect(planned.ok, planned.error).toBe(true);
    expect(runtime.state.residents[actor]?.body?.intent?.legs[0]).toMatchObject({
      kind: 'go',
      to: dest,
    });
  }, 60_000);

  test('a travelling resident sees no stale place menu from the place left', () => {
    const runtime = makeRuntime();
    const actor = adultAtPlace(runtime);
    const from = runtime.state.world.agents[actor]!.locationId!;
    const [dest] = twoReachablePlaces(runtime, from);
    expect(invoke(runtime, actor, 'world.move', { targetLocationId: dest }).ok).toBe(true);
    expect(runtime.state.world.transitByAgent?.[actor]?.toLocationId).toBe(dest);
    const looked = invoke(runtime, actor, 'affordances.look', {});
    expect(looked.ok, looked.error).toBe(true);
    const data = looked.data as {
      readonly menu?: readonly string[];
      readonly shown?: number;
      readonly now?: readonly string[];
    };
    expect(data.shown).toBe(0);
    expect(data.menu).toEqual([]);
    expect((data.now ?? []).join('\n')).toContain('你正在去');
  }, 60_000);

  test('a menu travel handle creates a body go intent (walking)', () => {
    const runtime = makeRuntime(150);
    const actor = adultAtPlace(runtime);
    const looked = invoke(runtime, actor, 'affordances.look', { app: '市集', more: true });
    expect(looked.ok, looked.error).toBe(true);
    const menu = (looked.data as { readonly menu?: readonly string[] }).menu ?? [];
    const line = menu.find((entry) => entry.includes('选它就走过去'));
    expect(line, 'a market counter-away line').toBeDefined();
    const handle = /\[(h[0-9a-z]{6,})\]/u.exec(line!)?.[1];
    expect(handle).toBeDefined();
    const done = invoke(runtime, actor, 'affordances.do', { handle, app: '市集' });
    expect(done.ok, done.error).toBe(true);
    const intent = runtime.state.residents[actor]?.body?.intent;
    expect(intent?.legs[0]?.kind).toBe('go');
    expect(intent?.origin?.kind).toBe('resident');
    expect(intent?.status).toBe('active');
  }, 60_000);

  test('a body wake that falls due during an active turn is not swallowed by finishing it', () => {
    const runtime = makeRuntime();
    const actor = adultAtPlace(runtime);
    const from = runtime.state.world.agents[actor]!.locationId!;
    const [dest] = twoReachablePlaces(runtime, from);
    const planned = bodyPlan(runtime, actor, dest);
    expect(planned.ok, planned.error).toBe(true);

    runtime.beginTurn(actor, 'interrupt:test:still-thinking');
    const waited = runtime.invoke(actor, {
      name: 'schedule.wait',
      arguments: { until: runtime.state.world.clock.now + 2 * HOUR, summary: 'wait for later' },
      requestId: requestId('wait'),
    });
    expect(waited.ok, waited.error).toBe(true);
    advanceUntil(
      runtime,
      () =>
        runtime.state.residents[actor]?.body?.intent?.status === 'completed' &&
        runtime.state.world.transitByAgent?.[actor] === undefined,
    );
    const owed = runtime.state.residents[actor]!.nextWakeAt;
    expect(runtime.state.residents[actor]?.wakeReason).toBe('body-completed');
    const finished = runtime.finishTurn(actor, { summary: 'finished later' });
    expect(finished.nextWakeAt).toBe(owed);
    expect(runtime.state.residents[actor]?.wakeReason).toBe('body-completed');
    expect(runtime.state.residents[actor]?.nextWakeAt).toBe(owed);
  }, 60_000);

  test('menus state clinic staffing and whether the market square has counters before walking', () => {
    const runtime = makeRuntime(150);
    const actor = adultAtPlace(runtime);
    const here = invoke(runtime, actor, 'affordances.look', {});
    expect(here.ok, here.error).toBe(true);
    const now = ((here.data as { readonly now?: readonly string[] }).now ?? []).join('\n');
    expect(now).toMatch(/镇卫生院（county-clinic）眼下(在班：.+|没有医生护士在班)/u);
    const market = invoke(runtime, actor, 'affordances.look', { app: '市集', more: true });
    expect(market.ok, market.error).toBe(true);
    const marketNow = ((market.data as { readonly now?: readonly string[] }).now ?? []).join('\n');
    expect(marketNow).toContain('县城菜市场（county-market）眼下没有摆出的柜台');
  }, 60_000);

  test('menu travel lines state whether anyone is there now', () => {
    const runtime = makeRuntime(150);
    const actor = adultAtPlace(runtime);
    const looked = invoke(runtime, actor, 'affordances.look', { app: '市集', more: true });
    expect(looked.ok, looked.error).toBe(true);
    const menu = (looked.data as { readonly menu?: readonly string[] }).menu ?? [];
    const line = menu.find((entry) => entry.includes('选它就走过去'));
    expect(line).toBeDefined();
    expect(line).toMatch(/此刻那里(没有人|有 \d+(?:\/\d+)? 人)/u);
  }, 60_000);
});
