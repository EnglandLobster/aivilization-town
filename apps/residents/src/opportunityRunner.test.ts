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
import { startResidentSocietyDaemon } from './daemon';
import { MAX_RUN_CONCURRENCY } from './experiment';
import {
  MAX_RESIDENT_CONCURRENCY,
  RESIDENT_WAKE_SOFT_DEADLINE_SHARE,
  runResidentOpportunities,
  runResidentWake,
  type OpportunityEvent,
  type OpportunityRunnerOptions,
  type ResidentDriverFactory,
  type ResidentWakeResult,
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

test('a request the provider refused ends the run at once: the turn is handed back and nothing waits', async () => {
  const t = town({ count: 2 });
  const refusal = 'chat completion failed with HTTP 401: the key does not exist';
  let wakes = 0;
  const factory: ResidentDriverFactory = () => ({
    id: 'refused',
    run: () => {
      wakes++;
      return Promise.resolve({
        status: 'provider-error',
        summary: 'no handoff',
        rejected: refusal,
      });
    },
  });
  let slept = 0;
  const { done, events } = run(t.runtime, factory, {
    limit: { acted: 4 },
    sleep: () => {
      slept++;
      return Promise.resolve();
    },
  });
  expect(await done).toMatchObject({ status: 'provider-rejected', started: 1, acted: 0 });
  expect(wakes).toBe(1);
  expect(slept).toBe(0);
  expect(events.at(-1)).toEqual({ kind: 'provider-rejected', error: refusal });
  expect(events.some((event) => event.kind === 'provider-unavailable')).toBe(false);
  // The opportunity was not used up: the same resident is due again at the same time.
  expect(t.runtime.turnHistory().map((turn) => turn.requeued)).toEqual([true]);
  expect(t.runtime.state.actedOpportunities).toBe(0);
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

test('a rolling pool starts the next due resident when one finishes, without waiting for the slowest', async () => {
  const t = town({ count: 5, wakeGrid: true });
  const [a, b, c, d, e] = t.ids as [string, string, string, string, string];
  const driver = scripted(t.runtime, (id) => ({
    calls: [['world.observe', { view: 'self' }]],
    delayMs: id === a ? 300 : 20,
  }));
  const { done } = run(t.runtime, driver.factory, { concurrency: 2, limit: { turns: 5 } });
  expect(await done).toMatchObject({ status: 'limit-reached', started: 5, acted: 5 });
  expect(driver.maxRunning).toBe(2);
  // Everyone else came and went while a was still running, all at the same instant.
  expect(driver.log.map(([event, id]) => `${event} ${id}`)).toEqual([
    `start ${a}`,
    `start ${b}`,
    `end ${b}`,
    `start ${c}`,
    `end ${c}`,
    `start ${d}`,
    `end ${d}`,
    `start ${e}`,
    `end ${e}`,
    `end ${a}`,
  ]);
  expect(new Set(driver.log.map(([, , at]) => at))).toEqual(new Set([0]));
});

/** Residents who message each other on every wake, so recipients are due again at once. */
function chatty(ids: readonly string[], delays: readonly number[]) {
  return (actorId: string, nth: number): Wake => {
    const i = ids.indexOf(actorId);
    return {
      calls: [
        ['messages.send', { recipientId: ids[(i + 1) % ids.length]!, content: `hi ${nth}` }],
        ...(nth % 3 === 2 ? ([['world.sleep', { durationSeconds: 600 + 60 * i }]] as const) : []),
      ],
      delayMs: delays[(i + nth) % delays.length]!,
    };
  };
}

test('the clock moves only when nobody is running and nobody is due', async () => {
  const t = town({ count: 6, wakeGrid: true });
  const driver = scripted(t.runtime, chatty(t.ids, [3, 25, 9, 40, 1, 15]));
  const advances: { running: number; plan: string }[] = [];
  const advanceTime = t.runtime.advanceTime.bind(t.runtime);
  t.runtime.advanceTime = (deltaMs, requestId) => {
    const plan = planResidentRound(t.runtime.state, t.runtime.manifest.policy, 10);
    advances.push({ running: driver.running, plan: plan.kind });
    return advanceTime(deltaMs, requestId);
  };
  const { done } = run(t.runtime, driver.factory, { concurrency: 3, limit: { turns: 40 } });
  expect(await done).toMatchObject({ status: 'limit-reached', started: 40 });
  expect(driver.maxRunning).toBe(3);
  expect(advances.length).toBeGreaterThan(3);
  expect(advances.every((a) => a.running === 0 && a.plan !== 'round')).toBe(true);
  // Each wake ended at the simulated instant it started at.
  const starts = new Map<string, number>();
  for (const [event, id, at] of driver.log)
    if (event === 'start') starts.set(id, at);
    else expect(at).toBe(starts.get(id));
});

test('on the wake grid nobody gets a second opportunity at one instant, and the longest-waiting go first', async () => {
  const t = town({ count: 4, wakeGrid: true });
  const driver = scripted(t.runtime, chatty(t.ids, [30, 2, 11, 5]));
  const { done } = run(t.runtime, driver.factory, { concurrency: 3, limit: { turns: 40 } });
  expect(await done).toMatchObject({ status: 'limit-reached', started: 40 });
  const history = t.runtime.turnHistory();
  const seen = new Set<string>();
  for (const turn of history) {
    const key = `${turn.actorId}@${turn.startedAt}`;
    expect(seen.has(key), key).toBe(false);
    seen.add(key);
  }
  // Messages kept making residents due at the instant they were sent; the grid held them.
  expect(history.some((turn) => turn.reason?.startsWith('message:'))).toBe(true);
  // Within an instant, residents start in the order of their previous opportunity.
  const revision = (id: string) => Number(id.split('-')[1]);
  const previous = new Map<string, number>();
  let instant = -1;
  let last = -Infinity;
  for (const turn of history) {
    if (turn.startedAt !== instant) [instant, last] = [turn.startedAt, -Infinity];
    const before = previous.get(turn.actorId) ?? 0;
    expect(before).toBeGreaterThanOrEqual(last);
    last = before;
    previous.set(turn.actorId, revision(turn.id));
  }
});

test('hand-back in a pool: a failure pauses new starts until a running wake succeeds; everyone failing backs off', async () => {
  const t = town({ count: 5, wakeGrid: true });
  const [a, b, c] = t.ids as [string, string, string];
  const observe: Calls = [['world.observe', { view: 'self' }]];
  // a fails at once; b is slow and succeeds.
  const paused = scripted(t.runtime, (id, nth) =>
    id === a && nth === 0
      ? { fail: 'before-calls', delayMs: 5 }
      : { calls: observe, delayMs: id === b ? 100 : 5 },
  );
  const waits: number[] = [];
  const sleep = (ms: number) => (waits.push(ms), Promise.resolve());
  const first = run(t.runtime, paused.factory, { concurrency: 2, limit: { turns: 3 }, sleep });
  expect(await first.done).toMatchObject({ status: 'limit-reached', started: 3, acted: 2 });
  expect(paused.log.map(([event, id]) => `${event} ${id}`)).toEqual([
    `start ${a}`,
    `start ${b}`,
    `end ${a}`,
    // Nothing starts while the only answer so far is a failure; b's success resumes.
    `end ${b}`,
    `start ${c}`,
    `end ${c}`,
  ]);
  expect(waits).toEqual([]);

  // Both wakes in flight fail: one wall-clock wait, then the same opportunities again.
  const u = town({ count: 2, wakeGrid: true });
  const failing = scripted(u.runtime, (_id, nth) =>
    nth === 0 ? { fail: 'before-calls', delayMs: 5 } : { calls: observe },
  );
  const second = run(u.runtime, failing.factory, { concurrency: 2, limit: { acted: 2 }, sleep });
  expect(await second.done).toMatchObject({ status: 'limit-reached', started: 4, acted: 2 });
  expect(waits).toEqual([1]);
  expect(turns(u.runtime).map((turn) => [turn[1], turn[3]])).toEqual([
    [0, true],
    [0, true],
    [0, false],
    [0, false],
  ]);
});

test('a wake gives its driver a soft deadline at 80% of the timeout', async () => {
  let given: number | undefined;
  const driver: OpenAgentDriver = {
    id: 'deadline',
    run: (input) => {
      given = input.softDeadlineAt;
      return Promise.resolve({ status: 'completed', summary: 'ok' });
    },
  };
  const before = Date.now();
  await runResidentWake({
    driver,
    actorId: 'r1',
    turnId: 't1',
    context: {},
    invoke: () => Promise.reject(new Error('unused')),
    timeoutMs: 180_000,
  });
  const after = Date.now();
  expect(RESIDENT_WAKE_SOFT_DEADLINE_SHARE).toBe(0.8);
  expect(given).toBeGreaterThanOrEqual(before + 144_000);
  expect(given).toBeLessThanOrEqual(after + 144_000);
});

const diskFull = () =>
  Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });

test('a local fault in a wake (a full disk) is thrown, not handed back as a provider failure', async () => {
  const full = diskFull();
  const failing = (error: Error): OpenAgentDriver => ({
    id: 'failing',
    run: () => Promise.reject(error),
  });
  const wake = (driver: OpenAgentDriver) =>
    runResidentWake({
      driver,
      actorId: 'r1',
      turnId: 't1',
      context: {},
      invoke: () => Promise.reject(new Error('unused')),
      timeoutMs: 60_000,
    });
  await expect(wake(failing(full))).rejects.toBe(full);
  // Anything else a driver throws is still the provider's failure, handed back as before.
  expect(await wake(failing(new Error('fetch failed')))).toEqual({
    status: 'provider-error',
    summary: 'fetch failed',
  });
});

test('a full disk stops the run at once instead of retrying the same opportunity', async () => {
  const t = town({ count: 3, wakeGrid: true });
  const [a] = t.ids as [string];
  let wakes = 0;
  const factory: ResidentDriverFactory = ({ actorId }) => ({
    id: 'disk',
    run: async ({ invoke, turnId }) => {
      wakes++;
      if (actorId === a) throw diskFull();
      await invoke({
        name: 'world.observe',
        arguments: { view: 'self' },
        requestId: `${turnId}-observe`,
      });
      return { status: 'completed', summary: 'ok' };
    },
  });
  const { done, events } = run(t.runtime, factory, { concurrency: 3, limit: { turns: 30 } });
  await expect(done).rejects.toMatchObject({ code: 'ENOSPC' });
  // No retry: the failing resident ran once and nothing waited for a provider.
  expect(wakes).toBeLessThanOrEqual(3);
  expect(events.some((e) => e.kind === 'provider-unavailable')).toBe(false);
  // The failed turn stays running; the next start resumes it.
  expect(t.runtime.state.residents[a]!.activeTurnId).toBeDefined();
});

/** A driver per resident: `fail(actorId, nth)` decides how the nth wake ends, else one call. */
function failing(
  runtime: OpenSocietyRuntime,
  fail: (actorId: string, nth: number) => ResidentWakeResult | undefined,
) {
  const counts = new Map<string, number>();
  const factory: ResidentDriverFactory = ({ actorId }) => ({
    id: 'failing',
    run: async ({ invoke, turnId }) => {
      const nth = counts.get(actorId) ?? 0;
      counts.set(actorId, nth + 1);
      const failure = fail(actorId, nth);
      if (failure !== undefined) return failure;
      const result = await invoke({
        name: 'world.observe',
        arguments: { view: 'self' },
        requestId: `${turnId}-observe`,
      });
      expect(result.ok, result.error).toBe(true);
      return { status: 'completed', summary: `${actorId} ${nth}` };
    },
  });
  return { factory, counts, clock: () => runtime.state.world.clock.now };
}
const refusedRequest = (freshConversation: boolean): ResidentWakeResult => ({
  status: 'provider-error',
  summary: 'no handoff',
  requestRejected: { error: 'chat completion failed with HTTP 400', freshConversation },
});

test("one resident's refused request closes their conversation and the town goes on: nobody waits", async () => {
  const t = town({ count: 3, wakeGrid: true });
  const [a] = t.ids as [string];
  // a's continuing conversation is refused once; the retry in a new conversation passes.
  const driver = failing(t.runtime, (id, nth) =>
    id === a && nth === 0 ? refusedRequest(false) : undefined,
  );
  let slept = 0;
  const { done, events } = run(t.runtime, driver.factory, {
    concurrency: 2,
    limit: { acted: 6 },
    sleep: () => (slept++, Promise.resolve()),
  });
  expect(await done).toMatchObject({ status: 'limit-reached', acted: 6 });
  expect(slept).toBe(0);
  expect(
    events.some((e) => e.kind === 'provider-unavailable' || e.kind === 'resident-isolated'),
  ).toBe(false);
  const refused = events.find((e) => e.kind === 'finished' && e.requestRejected !== undefined);
  expect(refused).toMatchObject({ actorId: a, requeued: true });
  // The same opportunity was retried at once and a acted in it.
  expect(
    turns(t.runtime)
      .filter((turn) => turn[0] === a)
      .slice(0, 2),
  ).toEqual([
    [a, 0, 'provider-error', true],
    [a, 0, 'completed', false],
  ]);
});

test('a resident whose requests keep being refused is isolated; the others act and the clock moves', async () => {
  const t = town({ count: 4, wakeGrid: true });
  const [a] = t.ids as [string];
  const driver = failing(t.runtime, (id) => (id === a ? refusedRequest(true) : undefined));
  const { done, events } = run(t.runtime, driver.factory, {
    concurrency: 2,
    limit: { acted: 12 },
  });
  expect(await done).toMatchObject({ status: 'limit-reached', acted: 12 });
  const isolated = events.filter((e) => e.kind === 'resident-isolated');
  expect(isolated.length).toBeGreaterThan(0);
  expect(isolated.every((e) => e.actorId === a && e.reason === 'repeated-request-rejections')).toBe(
    true,
  );
  // Three refusals in a row: two handed back, the third finishes the opportunity.
  const first = turns(t.runtime)
    .filter((turn) => turn[0] === a)
    .slice(0, 3);
  expect(first).toEqual([
    [a, 0, 'provider-error', true],
    [a, 0, 'provider-error', true],
    [a, 0, 'provider-error', false],
  ]);
  expect(driver.clock()).toBeGreaterThan(0);
});

test('new conversations refused for several residents in a row stop the run: the provider refuses the requests', async () => {
  const t = town({ count: 5, wakeGrid: true });
  const driver = failing(t.runtime, () => refusedRequest(true));
  const { done, events } = run(t.runtime, driver.factory, { limit: { acted: 10 } });
  expect(await done).toMatchObject({ status: 'provider-rejected', acted: 0 });
  const stop = events.at(-1);
  expect(stop).toMatchObject({ kind: 'provider-rejected' });
  expect(stop?.kind === 'provider-rejected' && stop.error).toContain('3 residents in a row');
  // Three different residents were refused; nobody's opportunity was used up.
  expect(new Set(t.runtime.turnHistory().map((turn) => turn.actorId)).size).toBe(3);
  expect(t.runtime.turnHistory().every((turn) => turn.requeued)).toBe(true);
});

test('a success between refused new conversations means the refusals were the residents own', async () => {
  const t = town({ count: 4, wakeGrid: true });
  const [a, b, c] = t.ids as [string, string, string];
  // a and b are refused, c succeeds, then a and b again: never three in a row.
  const driver = failing(t.runtime, (id, nth) =>
    (id === a || id === b) && nth < 2 ? refusedRequest(true) : id === c ? undefined : undefined,
  );
  const { done } = run(t.runtime, driver.factory, { limit: { acted: 8 } });
  expect(await done).toMatchObject({ status: 'limit-reached', acted: 8 });
});

test.each([401, 403])(
  'a refusal about access (HTTP %i) stops the run at once, whoever it came from',
  async (status) => {
    const t = town({ count: 3, wakeGrid: true });
    const [a] = t.ids as [string];
    const error = `chat completion failed with HTTP ${status}`;
    const driver = failing(t.runtime, (id) =>
      id === a ? { status: 'provider-error', summary: 'no handoff', rejected: error } : undefined,
    );
    const { done, events } = run(t.runtime, driver.factory, { limit: { acted: 10 } });
    expect(await done).toMatchObject({ status: 'provider-rejected' });
    expect(events.at(-1)).toEqual({ kind: 'provider-rejected', error });
    expect(driver.counts.get(a)).toBe(1);
  },
);

test('in a pool, one resident failing every wake is isolated instead of holding the clock at one instant', async () => {
  const t = town({ count: 4, wakeGrid: true });
  const [a] = t.ids as [string];
  const driver = failing(t.runtime, (id) =>
    id === a ? { status: 'provider-error', summary: 'conversation unreadable' } : undefined,
  );
  let slept = 0;
  const { done, events } = run(t.runtime, driver.factory, {
    concurrency: 3,
    limit: { acted: 20 },
    sleep: () => (slept++, Promise.resolve()),
  });
  expect(await done).toMatchObject({ status: 'limit-reached', acted: 20 });
  expect(events.filter((e) => e.kind === 'resident-isolated')[0]).toMatchObject({
    actorId: a,
    reason: 'repeated-failures',
  });
  // The clock moved on past a's failures, and a's retries stayed bounded.
  expect(driver.clock()).toBeGreaterThan(0);
  const tries = t.runtime.turnHistory().filter((turn) => turn.actorId === a);
  const isolatedAt = new Set(tries.filter((turn) => !turn.requeued).map((turn) => turn.startedAt));
  for (const at of isolatedAt)
    expect(tries.filter((turn) => turn.startedAt === at).length).toBeLessThanOrEqual(3);
  expect(slept).toBe(0);
});

test('one bound on wakes in flight for runs, experiments and the daemon', async () => {
  expect(MAX_RESIDENT_CONCURRENCY).toBe(1000);
  expect(MAX_RUN_CONCURRENCY).toBe(MAX_RESIDENT_CONCURRENCY);
  const t = town({ count: 1 });
  const driver = scripted(t.runtime, () => ({}));
  await expect(
    run(t.runtime, driver.factory, { concurrency: MAX_RESIDENT_CONCURRENCY + 1 }).done,
  ).rejects.toThrow('invalid-runner-concurrency');
  await expect(
    startResidentSocietyDaemon({
      root: '/nonexistent',
      concurrency: MAX_RESIDENT_CONCURRENCY + 1,
      createDriver: driver.factory,
    }),
  ).rejects.toThrow('invalid-daemon-concurrency');
});
