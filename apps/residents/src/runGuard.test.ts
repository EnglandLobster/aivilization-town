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
  // Whoever asked is told to wait, as when the rate is limited.
  expect((await away.ask()).status).toBe(429);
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

test('one that limits the rate rests as told; a spell of it sets the line once, to what was used', async () => {
  let at = 100_000_000;
  let kept = NO_LIMITS;
  let limits = false;
  let retryAfter: string | undefined;
  const told: string[] = [];
  const guard = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    tokensPerMinute: 10_000,
    servedModel: 'ours',
    drain: () => {},
    stop: (reason) => told.push(reason),
    keepLimits: (now) => (kept = now),
    onLowered: (to) => told.push(`line ${to}`),
    onRefusal: ({ status, kind, text }) => told.push(`${status} ${kind} ${text}`),
    now: () => at,
    fetch: () =>
      Promise.resolve(
        limits
          ? new Response('rate limit for secret-1', {
              status: 429,
              headers: retryAfter === undefined ? {} : { 'retry-after': retryAfter },
            })
          : answer('ours'),
      ),
  });
  const ask = async () => {
    const answered = await guard.admit(1_000, (until) => {
      if (typeof until === 'number') at += until;
      return Promise.resolve();
    });
    const { status } = await guard.fetch('http://model.test', {
      method: 'POST',
      headers: { authorization: 'Bearer secret-1' },
      body: '{"max_tokens":100}',
    });
    answered(status === 200 ? 1_000 : 0);
    return status;
  };
  const lines = () => told.filter((one) => one.startsWith('line'));
  /** Six thousand a minute, for six minutes. */
  const busy = async () => {
    limits = false;
    for (let i = 0; i < 36; i++) {
      expect(await ask()).toBe(200);
      at += 10_000;
    }
  };
  await busy();
  // Two on their way together are one limit, and the key is in nobody's log.
  limits = true;
  retryAfter = '20';
  expect(await Promise.all([ask(), ask()])).toEqual([429, 429]);
  expect(told.filter((one) => one.startsWith('429'))).toEqual(
    Array(2).fill('429 rate rate limit for [KEY]'),
  );
  expect(lines()).toHaveLength(1);
  expect(kept.line!.to).toBeGreaterThan(5_500);
  expect(kept.line!.to).toBeLessThan(6_600);
  const { to } = kept.line!;
  at += 19_000;
  const { requests } = guard.usage();
  expect(await ask()).toBe(429);
  expect(guard.usage().requests).toBe(requests);
  at += 1_001;

  // Refused again as soon as it is asked, answers between or not: the same spell. It rests longer
  // each time, and the line stays where the first refusal set it.
  retryAfter = undefined;
  for (const minutes of [2, 4, 8, 8]) {
    limits = true;
    expect(await ask()).toBe(429);
    expect(guard.restsUntil()).toBe(at + minutes * 60_000);
    at += minutes * 60_000 + 1;
    limits = false;
    expect(await ask()).toBe(200);
    at += 1;
  }
  expect(lines()).toHaveLength(1);
  expect(kept.line!.to).toBe(to);

  // It comes back by a tenth each half hour, never above what the list says.
  const { at: last } = kept.line!;
  expect(lineAt(10_000, kept, last + 29 * 60_000)).toBe(to);
  expect(lineAt(10_000, kept, last + 61 * 60_000)).toBeCloseTo(to * 1.21, 0);
  expect(lineAt(10_000, kept, last + 48 * 3_600_000)).toBe(10_000);

  // Asked again after a long time and refused within half a minute: by what those seconds were like.
  at += 48 * 3_600_000;
  limits = false;
  for (let i = 0; i < 5; i++) expect(await ask()).toBe(200);
  limits = true;
  expect(await ask()).toBe(429);
  expect(kept.line!.to).toBeGreaterThan(9_000);

  // At the very first request it is a thousand in ten seconds.
  at += 48 * 3_600_000;
  expect(await ask()).toBe(429);
  expect(guard.restsUntil()).toBe(at + 60_000);
  expect(kept.line!.to).toBe(6_000);
  expect(told.every((one) => /^(429 rate|line )/u.test(one))).toBe(true);
});

test('requests are spaced by what they take: no burst, no minute over the line, no time lost', async () => {
  let at = 0;
  const sent: { at: number; took: number }[] = [];
  const guard = createRunGuard({
    before: NO_USAGE,
    keep: () => {},
    concurrency: 3,
    tokensPerMinute: 6_000,
    drain: () => {},
    stop: () => {},
    now: () => at,
  });
  // One clock for all who wait.
  const waits = (until: number | Promise<void>) => {
    if (typeof until !== 'number') return until;
    at += until;
    return Promise.resolve();
  };
  const one = async (estimate: number, took: number) => {
    const answered = await guard.admit(estimate, waits);
    sent.push({ at, took });
    at += 500;
    answered(took);
  };
  // Rested for as long as you like, it still begins one by one.
  at += 3_600_000;
  const from = at;
  for (let i = 0; i < 30; i++) await one(300, 300);
  for (const [i, { at: when }] of sent.entries())
    if (i > 0) expect(when - sent[i - 1]!.at).toBe(3_000);
  expect(at - from).toBe(29 * 3_000 + 500);
  expect(guard.usage().waitedMs).toBe(29 * 2_500);

  // Answers that take twice what was thought teach it to count so.
  for (let i = 0; i < 12; i++) await one(200, 400);
  const last = sent.slice(-6);
  expect(last.at(-1)!.at - last[0]!.at).toBe(5 * 4_000);

  // What was refused took nothing: the next need not wait for it.
  at += 60_000;
  const before = at;
  (await guard.admit(5_000, waits))(0);
  (await guard.admit(100, waits))(100);
  expect(at).toBe(before);

  // Several at once: first come, first sent, and behind another is a wait like any other, told to
  // whoever asks.
  at += 60_000;
  (await guard.admit(500, waits))(1_000);
  const told: string[] = [];
  const order: string[] = [];
  let pass!: () => void;
  const asks = async (name: string) => {
    const answered = await guard.admit(50, (until) => {
      told.push(`${name} ${typeof until === 'number' ? 'for its time' : 'behind another'}`);
      if (typeof until !== 'number' || told.length > 2) return waits(until);
      return new Promise((resolve) => {
        pass = () => {
          at += until;
          resolve();
        };
      });
    });
    order.push(name);
    answered(100);
  };
  const both = [asks('a'), asks('b')];
  expect(told).toEqual(['a for its time', 'b behind another']);
  pass();
  await Promise.all(both);
  expect(order).toEqual(['a', 'b']);
});
