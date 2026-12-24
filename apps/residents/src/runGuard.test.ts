/** A real-model run stays within its limits, across stops, and never acts on another model's words. */
import { expect, test } from 'vitest';
import {
  createRunGuard,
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

test('one that limits the rate rests as told, then takes one at a time, then more; limited often, it takes one less', async () => {
  let at = 1_000_000;
  let answers = () => answer('ours');
  const told: string[] = [];
  let kept = NO_LIMITS;
  const guard = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    servedModel: 'ours',
    drain: () => {},
    stop: (reason) => told.push(reason),
    keepLimits: (limits) => (kept = limits),
    onLowered: (to) => told.push(`lowered to ${to}`),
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
  expect(told).toEqual(Array(2).fill('429 rate rate limit for [KEY]'));
  answers = () => answer('ours');
  at += 19_000;
  expect(await ask()).toBe(429);
  expect(guard.usage().requests).toBe(2);
  at += 1_000;
  expect([guard.slots(), await ask()]).toEqual([1, 200]);
  at += 60_000;
  expect(guard.slots()).toBe(2);
  at += 600_000;
  expect(guard.slots()).toBe(3);
  // Nothing said: a minute. Three times within an hour, and it takes one less, down to one.
  told.length = 0;
  answers = () => limited();
  for (let time = 1; time <= 9; time++) {
    at += 61_000;
    expect(await ask()).toBe(429);
    expect(guard.restsUntil()).toBe(at + 60_000);
  }
  expect(told.filter((one) => one.startsWith('lowered'))).toEqual(['lowered to 2', 'lowered to 1']);
  at += 10 * 3_600_000;
  answers = () => answer('ours');
  expect([guard.slots(), await ask()]).toEqual([1, 200]);
  // A later run goes on with what is left.
  const later = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    limits: kept,
    drain: () => {},
    stop: () => {},
    now: () => at,
  });
  expect(later.slots()).toBe(1);
});
