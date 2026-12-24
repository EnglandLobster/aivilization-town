/** A real-model run stays within its limits, across stops, and never acts on another model's words. */
import { expect, test } from 'vitest';
import {
  createRunGuard,
  lineAt,
  NO_LIMITS,
  NO_USAGE,
  refusalKind,
  tokensOf,
  type MachineModels,
  type RunUsage,
} from './runGuard';

const answer = (model: string, prompt = 900, completion = 100) =>
  new Response(
    JSON.stringify({ model, usage: { prompt_tokens: prompt, completion_tokens: completion } }),
  );
function guarded(
  respond: () => Response | Promise<Response>,
  maxTotalTokens = 10_000,
  before: RunUsage = NO_USAGE,
  servedModel: string | MachineModels = 'ours',
) {
  const told: string[] = [];
  const guard = createRunGuard({
    before,
    keep: () => {},
    concurrency: 1,
    maxTotalTokens,
    servedModel,
    onAnswer: ({ machine }) => machine !== undefined && told.push(`by ${machine}`),
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    fetch: () => Promise.resolve(respond()),
  });
  const ask = () =>
    guard.fetch('http://model.test', { method: 'POST', body: '{"max_tokens":100}' });
  return { told, guard, ask, tokens: () => tokensOf(guard.usage()) };
}

test('drains near the limit, sends nothing past it, and a later process goes on from the same count', async () => {
  const first = guarded(() => answer('ours'));
  for (let i = 0; i < 8; i++) await first.ask();
  expect(first.told).toEqual(['drain token-limit-near']);
  const second = guarded(() => answer('ours'), 10_000, first.guard.usage());
  expect(second.told).toEqual(['drain token-limit-near']);
  await second.ask();
  await second.ask();
  await expect(second.ask()).rejects.toThrow('token-limit');
  expect(second.told.at(-1)).toBe('stop token-limit');
  expect(second.guard.usage().requests).toBe(10);
  expect(second.tokens()).toBe(10_000);
});

test('another model, a refused key and a spent quota end the run at the first answer', async () => {
  for (const [respond, reason] of [
    [() => answer('theirs'), 'model-mismatch:theirs'],
    [() => new Response('no', { status: 401 }), 'provider-refused:401:access'],
    [
      () => new Response('Your token-plan quota has been exhausted.', { status: 429 }),
      'provider-refused:429:quota',
    ],
    [() => new Response('quota exhausted', { status: 400 }), 'provider-refused:400:quota'],
  ] as const) {
    const { ask, told, guard } = guarded(respond);
    await expect(ask()).rejects.toThrow(reason);
    await expect(ask()).rejects.toThrow(reason);
    expect(told).toEqual([`stop ${reason}`]);
    expect(guard.usage().requests).toBe(1);
  }
});

test('behind one address each machine answers under its own name, or the address is left', async () => {
  const machines = { header: 'x-backend', models: { big: 'Ours-Q4', small: 'ours-q3' } };
  const from = (machine: string | undefined, model: string) => () =>
    new Response(JSON.stringify({ model, usage: { prompt_tokens: 9, completion_tokens: 1 } }), {
      headers: machine === undefined ? {} : { 'x-backend': machine },
    });
  for (const [machine, model] of Object.entries(machines.models)) {
    const { ask, told } = guarded(from(machine, model), 10_000, NO_USAGE, machines);
    await ask();
    expect(told).toEqual([`by ${machine}`]);
  }
  for (const [machine, model] of [
    ['big', 'ours-q3'],
    ['third', 'ours-q3'],
    [undefined, 'ours-q3'],
  ] as const) {
    const { ask, told } = guarded(from(machine, model), 10_000, NO_USAGE, machines);
    await expect(ask()).rejects.toThrow('model-mismatch');
    expect(told).toEqual([`stop model-mismatch:${machine ?? 'unnamed'}:${model}`]);
  }
});

test('a request that was sent and never answered counts; one that never arrived does not', async () => {
  const lost = guarded(() => Promise.reject(new Error('aborted')));
  await expect(lost.ask()).rejects.toThrow('aborted');
  expect(lost.tokens()).toBeGreaterThan(100);
  const away = guarded(() =>
    Promise.reject(new Error('fetch failed', { cause: { code: 'ECONNREFUSED' } })),
  );
  await expect(away.ask()).rejects.toThrow('fetch failed');
  expect(away.tokens()).toBe(0);
});

test('a refusal is told apart by its words, not by its status alone', () => {
  for (const [status, text, kind] of [
    [429, 'Requests rate limit exceeded, please try again later.', 'rate'],
    [429, '{"code":"insufficient_quota","message":"Allocated quota exceeded, …"}', 'rate'],
    [429, '{"code":"Throttling.RateQuota"}', 'rate'],
    [429, 'busy', 'rate'],
    [429, '{"code":"insufficient_quota","message":"You exceeded your current quota"}', 'quota'],
    [400, '{"code":"Arrearage"}', 'quota'],
    [403, 'Requests rate limit exceeded', 'access'],
    [503, 'loading model', undefined],
    [400, 'the message is too long', undefined],
  ] as const)
    expect([text, refusalKind(status, text)]).toEqual([text, kind]);
});

test('one that limits the rate rests as told, and is asked for a little less a minute', async () => {
  let at = 1_000_000;
  let kept = NO_LIMITS;
  let answers = () => answer('ours');
  const told: string[] = [];
  const guard = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    tokensPerMinute: 10_000,
    servedModel: 'ours',
    drain: () => {},
    stop: (reason) => told.push(reason),
    keepLimits: (limits) => (kept = limits),
    onLowered: (to) => told.push(`line ${to}`),
    onRefusal: ({ status, kind, text }) => told.push(`${status} ${kind} ${text}`),
    now: () => at,
    fetch: () => Promise.resolve(answers()),
  });
  const ask = async () =>
    (
      await guard.fetch('http://model.test', {
        method: 'POST',
        headers: { authorization: 'Bearer secret-1' },
        body: '{"max_tokens":100}',
      })
    ).status;
  const limited = (headers = {}) =>
    new Response('rate limit for secret-1', { status: 429, headers });
  // Two on their way together are one limit, and the key is in nobody's log.
  answers = () => limited({ 'retry-after': '20' });
  expect(await Promise.all([ask(), ask()])).toEqual([429, 429]);
  expect(told.filter((one) => one.startsWith('429'))).toEqual(
    Array(2).fill('429 rate rate limit for [KEY]'),
  );
  expect(told.filter((one) => one.startsWith('line'))).toEqual(['line 9000']);
  answers = () => answer('ours');
  at += 19_000;
  expect(await ask()).toBe(429);
  expect(guard.usage().requests).toBe(2);
  // Rested, it takes as many at once as before.
  at += 1_000;
  expect(await Promise.all([ask(), ask(), ask()])).toEqual([200, 200, 200]);
  // Nothing said: a minute. However often, its use goes on, and the line has a floor.
  answers = () => limited();
  for (let time = 1; time <= 20; time++) {
    at += 61_000;
    expect(await ask()).toBe(429);
    expect(guard.restsUntil()).toBe(at + 60_000);
  }
  expect(told.every((one) => /^(429 rate|line )/u.test(one))).toBe(true);
  expect(kept.line!.to).toBe(2_500);
  // It comes back hour by hour, never above what the list says.
  expect(lineAt(10_000, kept, at + 59 * 60_000)).toBe(2_500);
  expect(lineAt(10_000, kept, at + 2 * 3_600_000)).toBeCloseTo(2_756, 0);
  expect(lineAt(10_000, kept, at + 48 * 3_600_000)).toBe(10_000);
});

test('no minute holds more than the line: requests wait their turn for it, and no longer', async () => {
  let at = 0;
  const sent: { at: number; took: number }[] = [];
  const guard = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    tokensPerMinute: 1_000,
    drain: () => {},
    stop: () => {},
    now: () => at,
  });
  // One clock for all who wait: it goes on by the shortest wait.
  const waits = (ms: number) => {
    at += ms;
    return Promise.resolve();
  };
  const one = async (estimate: number, took: number) => {
    const answered = await guard.admit(estimate, waits);
    sent.push({ at, took });
    at += 2_000;
    answered(took);
  };
  for (let i = 0; i < 30; i++) await one(300, 300);
  for (const { at: from } of sent) {
    const minute = sent.filter((other) => other.at >= from && other.at < from + 60_000);
    expect(minute.reduce((sum, { took }) => sum + took, 0)).toBeLessThanOrEqual(1_000);
  }
  // Three a minute: the line is used, not only kept.
  expect(at).toBeLessThan(11 * 62_000);
  expect(guard.usage().waitedMs).toBeGreaterThan(8 * 50_000);

  // Answers that take twice what was thought teach it to count so.
  at += 60_000;
  for (let i = 0; i < 12; i++) await one(200, 400);
  const last = sent.slice(-6);
  expect(last.at(-1)!.at - last[0]!.at).toBeGreaterThanOrEqual(2 * 60_000);

  // What is longer than the line goes alone; what was refused took nothing.
  at += 60_000;
  const before = at;
  (await guard.admit(5_000, waits))(0);
  expect(at).toBe(before);
  (await guard.admit(100, waits))(100);
  expect(at).toBe(before);

  // Several at once: first come, first sent.
  at += 60_000;
  const order: number[] = [];
  await Promise.all(
    [900, 50, 900].map(async (estimate, i) => {
      const answered = await guard.admit(estimate / 2, waits);
      order.push(i);
      answered(estimate);
    }),
  );
  expect(order).toEqual([0, 1, 2]);
});
