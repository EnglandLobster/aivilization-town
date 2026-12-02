import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { OpenAgentDriver } from '@aivilization/agent-runtime';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  planResidentRound,
  postRoundAdvanceMs,
} from '@aivilization/worker';
import {
  runResidentOpportunities,
  type OpportunityEvent,
  type OpportunityRunnerOptions,
  type ResidentDriverFactory,
} from './opportunityRunner';

const MIN = 60_000;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0).reverse()) f();
});
function town(options: Parameters<typeof createOpenSocietyManifest>[0]) {
  const root = mkdtempSync(join(tmpdir(), 'opportunity-runner-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(
    root,
    createOpenSocietyManifest({ continuity: true, ...options }),
  );
  cleanup.push(() => runtime.close());
  const ids = runtime.manifest.residents.map((r) => r.id).sort((a, b) => a.localeCompare(b));
  return { runtime, ids };
}

type Calls = readonly (readonly [string, Record<string, unknown>])[];
type Wake = {
  /** Wall-clock milliseconds the wake takes after its calls. */
  readonly delayMs?: number;
  readonly calls?: Calls;
  /** Fail as a provider would, before or after making the calls. */
  readonly fail?: 'before-calls' | 'after-calls';
};
/**
 * A scripted driver that records what the runner did: when each wake started and ended, at
 * which simulated time, and how many wakes were running.
 */
function scripted(runtime: OpenSocietyRuntime, script: (actorId: string, nth: number) => Wake) {
  const log: (readonly [string, string, number])[] = [];
  const counts = new Map<string, number>();
  let running = 0;
  let maxRunning = 0;
  const factory: ResidentDriverFactory = ({ actorId }): OpenAgentDriver => ({
    id: 'scripted',
    run: async ({ turnId, invoke, signal }) => {
      const nth = counts.get(actorId) ?? 0;
      counts.set(actorId, nth + 1);
      const wake = script(actorId, nth);
      running++;
      maxRunning = Math.max(maxRunning, running);
      log.push(['start', actorId, runtime.state.world.clock.now]);
      const delay = () =>
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, wake.delayMs);
          signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), {
            once: true,
          });
        });
      try {
        if (wake.fail === 'before-calls') {
          if (wake.delayMs) await delay();
          throw Error('fetch failed');
        }
        let i = 0;
        for (const [name, args] of wake.calls ?? []) {
          const result = await invoke({ name, arguments: args, requestId: `${turnId}-${i++}` });
          expect(result.ok, `${name}: ${result.error}`).toBe(true);
        }
        if (wake.delayMs) await delay();
        if (signal.aborted) return { status: 'provider-error', summary: 'aborted' };
        if (wake.fail === 'after-calls') return { status: 'provider-error', summary: 'cut off' };
        return { status: 'completed', summary: `${actorId} wake ${nth}` };
      } finally {
        running--;
        log.push(['end', actorId, runtime.state.world.clock.now]);
      }
    },
  });
  return {
    factory,
    log,
    get running() {
      return running;
    },
    get maxRunning() {
      return maxRunning;
    },
  };
}
function run(
  runtime: OpenSocietyRuntime,
  createDriver: ResidentDriverFactory,
  options: Partial<OpportunityRunnerOptions> = {},
) {
  const events: OpportunityEvent[] = [];
  const done = runResidentOpportunities({
    runtime,
    endpoint: 'http://127.0.0.1:1',
    token: () => 'unused',
    directory: () => 'unused',
    createDriver,
    concurrency: 1,
    timeoutMs: 60_000,
    failure: {
      kind: 'hand-back',
      outage: { backoffBaseMs: 1, maxBackoffMs: 4, maxOutageMs: 60_000 },
    },
    sleep: () => Promise.resolve(),
    onEvent: (event) => events.push(event),
    ...options,
  });
  return { done, events };
}
const turns = (runtime: OpenSocietyRuntime) =>
  runtime.turnHistory().map((t) => [t.actorId, t.startedAt, t.status, t.requeued ?? false]);

/** What the residents do on their nth wake: messages, an activity, a wait, a reminder, a look. */
function life(ids: readonly string[]) {
  return (actorId: string, nth: number): Wake => {
    const i = ids.indexOf(actorId);
    const other = ids[(i + 1) % ids.length]!;
    const choices: Calls[] = [
      [['messages.send', { recipientId: other, content: `hello ${nth}` }]],
      [['world.sleep', { durationSeconds: 1234 + i }]],
      [['schedule.wait', { until: 'later', summary: 'later' }]],
      [['schedule.remind', { id: `r-${actorId}-${nth}`, at: 'soon', text: 'look' }]],
      [['world.observe', { view: 'self' }]],
    ];
    return { calls: choices[(i + nth) % choices.length]! };
  };
}
/** `life` with times resolved at the moment of the call. */
function resolveTimes(runtime: OpenSocietyRuntime, wake: Wake): Wake {
  const now = runtime.state.world.clock.now;
  return {
    ...wake,
    calls: (wake.calls ?? []).map(([name, args]) => [
      name,
      {
        ...args,
        ...(args.until === 'later' ? { until: now + 7 * MIN + 1 } : {}),
        ...(args.at === 'soon' ? { at: now + 3 * MIN + 7 } : {}),
      },
    ]),
  };
}

/** The loop every runner had before: plan one, run it to the end, charge the round's cadence. */
async function roundLoop(
  runtime: OpenSocietyRuntime,
  factory: ResidentDriverFactory,
  limit: number,
) {
  for (let started = 0; started < limit; ) {
    const plan = planResidentRound(runtime.state, runtime.manifest.policy, 1);
    if (plan.kind === 'idle') return;
    if (plan.kind === 'advance') {
      expect(runtime.advanceTime(plan.deltaMs, randomUUID()).ok).toBe(true);
      continue;
    }
    if (plan.kind !== 'round') throw Error('unexpected-plan');
    const actorId = plan.actorIds[0]!;
    started++;
    const turn = runtime.beginTurn(actorId);
    const result = await factory({
      actorId,
      connection: { endpoint: 'http://127.0.0.1:1', token: 'unused' },
      directory: 'unused',
    }).run({
      actorId,
      turnId: turn.id,
      context: runtime.context(actorId),
      signal: AbortSignal.timeout(60_000),
      invoke: (request) => Promise.resolve(runtime.invoke(actorId, request)),
    });
    runtime.finishTurn(actorId, {
      ...result,
      ...(result.status === 'provider-error' ? { requeue: true as const } : {}),
    });
    const cadence = postRoundAdvanceMs(runtime.manifest.policy);
    if (cadence !== undefined) expect(runtime.advanceTime(cadence, randomUUID()).ok).toBe(true);
  }
}

test.each([
  ['on the wake grid', { wakeGrid: true }],
  ['without the grid (historical rounds)', {}],
] as const)(
  'with concurrency 1 the opportunities come in exactly the order of the round loop, %s',
  async (_name, shape) => {
    const reference = town({ count: 4, ...shape });
    const runner = town({ count: 4, ...shape });
    expect(runner.ids).toEqual(reference.ids);
    const before = scripted(reference.runtime, (id, nth) =>
      resolveTimes(reference.runtime, life(reference.ids)(id, nth)),
    );
    await roundLoop(reference.runtime, before.factory, 30);
    const after = scripted(runner.runtime, (id, nth) =>
      resolveTimes(runner.runtime, life(runner.ids)(id, nth)),
    );
    const { done } = run(runner.runtime, after.factory, { limit: { turns: 30 } });
    expect(await done).toMatchObject({ status: 'limit-reached', started: 30, acted: 30 });
    expect(turns(runner.runtime)).toEqual(turns(reference.runtime));
    expect(runner.runtime.state.world.clock.now).toBe(reference.runtime.state.world.clock.now);
    expect(after.log).toEqual(before.log);
    // The schedule moved through time, with several residents due at some instants.
    expect(new Set(turns(runner.runtime).map((t) => t[1])).size).toBeGreaterThan(4);
  },
);

test('hand-back: with one wake at a time a failure before any call waits, then retries the same opportunity', async () => {
  const t = town({ count: 1, wakeGrid: true });
  const [a] = t.ids as [string];
  // Two failures before any call, one after a call reached the town, one more before any call.
  const fails = ['before-calls', 'before-calls', 'after-calls', undefined, 'before-calls'] as const;
  const driver = scripted(t.runtime, (_id, nth) => ({
    calls: [['world.observe', { view: 'self' }]],
    ...(fails[nth] === undefined ? {} : { fail: fails[nth] }),
  }));
  const { done, events } = run(t.runtime, driver.factory, { limit: { acted: 3 } });
  expect(await done).toMatchObject({ status: 'limit-reached', acted: 3, started: 6 });
  expect(
    events.flatMap((e): unknown[][] =>
      e.kind === 'finished'
        ? [[e.status, e.requeued, e.calls]]
        : e.kind === 'provider-unavailable'
          ? [['wait', e.retryInMs, e.failedRounds]]
          : [],
    ),
  ).toEqual([
    ['provider-error', true, 0],
    ['wait', 1, 1],
    ['provider-error', true, 0],
    // The wait doubles while the provider keeps failing.
    ['wait', 2, 2],
    // A failure after a call reached the town finishes the turn and resets the outage.
    ['provider-error', false, 1],
    ['completed', false, 1],
    ['provider-error', true, 0],
    ['wait', 1, 1],
    ['completed', false, 1],
  ]);
  // A handed-back opportunity is retried at the same instant; one that acted is not repeated.
  expect(turns(t.runtime).map((turn) => [turn[1], turn[3]])).toEqual([
    [0, true],
    [0, true],
    [0, false],
    [15 * MIN, false],
    [30 * MIN, true],
    [30 * MIN, false],
  ]);
  expect(turns(t.runtime).every((turn) => turn[0] === a)).toBe(true);
});

test('hand-back: a provider that never answers consumes nothing and the run gives up after the outage limit', async () => {
  const t = town({ count: 2 });
  const driver = scripted(t.runtime, () => ({ fail: 'before-calls' }));
  let clock = 0;
  const { done, events } = run(t.runtime, driver.factory, {
    concurrency: 2,
    limit: { acted: 2 },
    now: () => clock,
    sleep: (ms) => {
      clock += ms;
      return Promise.resolve();
    },
    failure: {
      kind: 'hand-back',
      outage: { backoffBaseMs: 1000, maxBackoffMs: 4000, maxOutageMs: 10_000 },
    },
  });
  expect(await done).toMatchObject({ status: 'provider-outage', acted: 0 });
  expect(t.runtime.state.actedOpportunities).toBe(0);
  expect(events.filter((e) => e.kind === 'provider-unavailable').map((e) => e.retryInMs)).toEqual([
    1000, 2000, 4000, 4000,
  ]);
  expect(events.at(-1)).toEqual({ kind: 'provider-outage', since: new Date(0).toISOString() });
  expect(t.runtime.turnHistory().every((turn) => turn.requeued)).toBe(true);
});

test('stop policy: the first provider failure finishes its turn and ends the run once running wakes end', async () => {
  const t = town({ count: 3 });
  const [a] = t.ids as [string];
  const driver = scripted(t.runtime, (id) => (id === a ? { fail: 'before-calls' } : {}));
  const { done } = run(t.runtime, driver.factory, { failure: { kind: 'stop' } });
  expect(await done).toMatchObject({ status: 'provider-error', started: 1, acted: 1 });
  expect(turns(t.runtime)).toEqual([[a, 0, 'provider-error', false]]);
  // No hidden retry and no cadence charged after the failure.
  expect(t.runtime.state.world.clock.now).toBe(0);
});

test('a stop aborts running wakes, finishes or hands back their turns, and the next start resumes', async () => {
  const t = town({ count: 3, wakeGrid: true });
  const driver = scripted(t.runtime, () => ({
    calls: [['world.observe', { view: 'self' }]],
    delayMs: 10_000,
  }));
  const controller = new AbortController();
  let started = 0;
  const { done } = run(t.runtime, driver.factory, {
    concurrency: 3,
    signal: controller.signal,
    onEvent: (event) => {
      if (event.kind === 'started' && ++started === 3) setTimeout(() => controller.abort(), 5);
    },
  });
  expect(await done).toMatchObject({ status: 'stopped', started: 3 });
  expect(driver.running).toBe(0);
  // Nothing is left running: the next start does not have to resume anything.
  expect(t.runtime.turnHistory().every((turn) => turn.status !== 'running')).toBe(true);
  expect(t.runtime.state.world.clock.now).toBe(0);
});

test('a stop before any call hands the opportunity back to the next start', async () => {
  const t = town({ count: 1, wakeGrid: true });
  const [a] = t.ids as [string];
  const controller = new AbortController();
  const first = scripted(t.runtime, () => ({ delayMs: 10_000 }));
  const { done } = run(t.runtime, first.factory, {
    signal: controller.signal,
    onEvent: (event) => {
      if (event.kind === 'started') setTimeout(() => controller.abort(), 5);
    },
  });
  expect(await done).toMatchObject({ status: 'stopped', started: 1, acted: 0 });
  const second = scripted(t.runtime, () => ({}));
  expect(await run(t.runtime, second.factory, { limit: { acted: 1 } }).done).toMatchObject({
    status: 'limit-reached',
    acted: 1,
  });
  expect(turns(t.runtime)).toEqual([
    [a, 0, 'provider-error', true],
    [a, 0, 'completed', false],
  ]);
});
