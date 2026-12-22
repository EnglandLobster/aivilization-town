import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createTownManifest, townLifeFeatures } from '../runProfile';
import { OpenSocietyRuntime } from '../runtime';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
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
    createTownManifest({ profile: 'county-g2', count, seed: 's0', ...townLifeFeatures(1) }),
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
    expect(runtime.state.residents[actor]?.wakeReason).toBe('body-completed:go');
    const finished = runtime.finishTurn(actor, { summary: 'finished later' });
    expect(finished.nextWakeAt).toBe(owed);
    expect(runtime.state.residents[actor]?.wakeReason).toBe('body-completed:go');
    expect(runtime.state.residents[actor]?.nextWakeAt).toBe(owed);
  }, 60_000);
});
