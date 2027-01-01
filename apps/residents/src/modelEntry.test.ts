/** A real-model run stays within its limits, across stops, and never acts on another model's words. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { ANSWERS_FILE, openModelEntry, parseMachines } from './modelEntry';
import { resolveResidentDriver } from './residentDriver';
import { WakeBudget } from './wakeBudget';

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const newRoot = () => {
  const root = mkdtempSync(join(tmpdir(), 'model-entry-'));
  roots.push(root);
  return root;
};
const ENV = {
  AIVILIZATION_LLM_ENDPOINT: 'http://gateway.test/v1',
  AIVILIZATION_LLM_API_KEY: 'a-key-of-the-test',
  AIVILIZATION_LLM_MODEL: 'town',
  AIVILIZATION_LLM_MAX_CONCURRENCY: '5',
  AIVILIZATION_LLM_MAX_TOKENS: '100',
  AIVILIZATION_LLM_SESSION_HEADER: 'X-Session-Id',
};
const machines = parseMachines(
  '{"header":"x-strata-backend","models":{"one":"model-1","two":"model-2"}}',
);
type Answer = (signal: AbortSignal) => Response | Promise<Response>;
const by =
  (machine: string, model: string, prompt = 9, completion = 1): Answer =>
  () =>
    new Response(
      JSON.stringify({
        model,
        choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
        usage: { prompt_tokens: prompt, completion_tokens: completion },
      }),
      {
        headers: {
          ...(machine === '' ? {} : { 'x-strata-backend': machine }),
          'x-strata-attempts': '2',
          'x-strata-origin': 'upstream',
        },
      },
    );
function opened(root: string, respond: Answer, maxTotalTokens = 10_000) {
  const told: string[] = [];
  const entry = openModelEntry({
    root,
    concurrency: 1,
    maxTotalTokens,
    machines,
    configure: (fetch) => resolveResidentDriver({ fetch }, ENV),
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    onWait: ({ error }) => told.push(`waits ${error}`),
    sleep: () => Promise.reject(new Error('waited')),
    fetch: (_url, init) => Promise.resolve(respond(init!.signal!)),
  });
  const ask = () => entry.config.client.complete({ model: 'town', messages: [], tools: [] });
  return { told, entry, ask };
}

test('drains near the limit, sends nothing past it, and a later run goes on from the same count', async () => {
  const root = newRoot();
  const first = opened(root, by('one', 'model-1', 900, 100));
  for (let i = 0; i < 8; i++) await first.ask();
  expect(first.told).toEqual(['drain token-limit-near']);
  first.entry.save();
  const second = opened(root, by('one', 'model-1', 900, 100));
  expect(second.told).toEqual(['drain token-limit-near']);
  await second.ask();
  await second.ask();
  await expect(second.ask()).rejects.toThrow('token-limit');
  expect(second.told.at(-1)).toBe('stop token-limit');
  expect(second.entry.usage()).toMatchObject({ requests: 10, totalTokens: 10_000 });
});

test('another model, a machine nobody named and a refused key end the run at the first answer', async () => {
  for (const [respond, reason] of [
    [by('one', 'model-2'), 'model-mismatch:one:model-2'],
    [by('three', 'model-1'), 'model-mismatch:three:model-1'],
    [by('', 'model-1'), 'model-mismatch:unnamed:model-1'],
    [
      () => new Response('no such key: a-key-of-the-test', { status: 401 }),
      'provider-refused:401: no such key: [KEY]',
    ],
  ] as const) {
    const { ask, told, entry } = opened(newRoot(), respond);
    await expect(ask()).rejects.toThrow(reason);
    await expect(ask()).rejects.toThrow(reason);
    expect(told).toEqual([`stop ${reason}`]);
    expect(entry.usage().requests).toBe(1);
  }
});

test('a request that was sent and never answered counts; one that never arrived does not', async () => {
  const tokensAfter = async (code: string) => {
    const cause = Object.assign(new Error(code), { code });
    const { ask, entry } = opened(newRoot(), () =>
      Promise.reject(new TypeError('fetch failed', { cause })),
    );
    await expect(ask()).rejects.toThrow('waited');
    return entry.usage().totalTokens;
  };
  expect(await tokensAfter('ECONNRESET')).toBeGreaterThan(100);
  expect(await tokensAfter('ECONNREFUSED')).toBe(0);
});

test('only the request that was not answered waits, off its wake; everybody else goes on', async () => {
  let at = 1_000_000;
  const from = at;
  const timers: { at: number; ring: () => void }[] = [];
  const ringAt = (ms: number, ring: () => void) => void timers.push({ at: at + ms, ring });
  const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    ringAt(ms, () => controller.abort(new DOMException('timed out', 'TimeoutError')));
    return controller.signal;
  });
  const root = newRoot();
  const refuses =
    (status: number, after?: string): Answer =>
    () =>
      new Response('quota exhausted there', {
        status,
        headers: after === undefined ? {} : { 'retry-after': after },
      });
  const hangs: Answer = (signal) =>
    new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error));
    });
  const says: Record<string, Answer[]> = {
    told: [refuses(429, '20')],
    untold: [refuses(429), refuses(429), by('two', 'model-2')],
    down: [refuses(503, '7')],
    cut: [() => Promise.reject(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }))],
    slow: [hangs],
  };
  const asked: Record<string, number[]> = {};
  const told: string[] = [];
  const entry = openModelEntry({
    root,
    concurrency: 5,
    machines,
    sessionHeader: 'X-Session-Id',
    configure: (fetch) => resolveResidentDriver({ fetch }, ENV),
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    now: () => at,
    sleep: (ms) => new Promise((resolve) => ringAt(ms, resolve)),
    fetch: async (_url, init) => {
      const session = new Headers(init!.headers).get('x-session-id') ?? 'nobody';
      (asked[session] ??= []).push(at - from);
      return (says[session]?.shift() ?? by('one', 'model-1'))(init!.signal!);
    },
  });
  const say = (sessionId: string, admission?: WakeBudget) =>
    entry.config.client.complete({
      model: 'town',
      sessionId,
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      ...(admission === undefined ? {} : { admission }),
    });
  const blocked = Object.keys(says);
  const budgets = blocked.map(
    () =>
      new WakeBudget({
        timeoutMs: 100_000,
        wakeClass: 'reply',
        time: { now: () => at, after: () => () => {} },
      }),
  );
  const answered: string[] = [];
  const all = blocked.map((session, i) =>
    say(session, budgets[i]).then(({ model }) => {
      // None of the wait was the wake's.
      expect([session, budgets[i]!.usedMs()]).toEqual([session, 0]);
      answered.push(`${session} ${model}`);
    }),
  );
  await settled();
  // Five were lost at once. As many as ever go on, all at the same time, and nobody waited for them.
  for (const _ of Array(4)) await say('well');
  expect([at, asked.well, answered]).toEqual([from, [0, 0, 0, 0], []]);
  // A question the town's clock would wait for is given up instead, and not asked before its time.
  says.nobody = [refuses(429, '30')];
  const question = () =>
    entry.questions.client.complete({ model: 'town', messages: [], tools: [] });
  await expect(question()).rejects.toThrow('429');
  await expect(question()).rejects.toThrow('asked for time');
  expect(asked.nobody).toEqual([0]);

  while (answered.length < blocked.length) {
    timers.sort((a, b) => a.at - b.at);
    const next = timers.shift()!;
    at = Math.max(at, next.at);
    next.ring();
    await settled();
  }
  await Promise.all(all);
  expect(asked).toMatchObject({
    told: [0, 20_000],
    untold: [0, 5_000, 15_000],
    down: [0, 7_000],
    cut: [0, 5_000],
    slow: [0, 275_000],
  });
  expect(answered).toContain('untold model-2');
  for (const budget of budgets) budget.close();
  expect(told).toEqual([]);
  const answers = readFileSync(join(root, ANSWERS_FILE), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as object);
  expect(answers).toHaveLength(9);
  expect(answers).toContainEqual(
    expect.objectContaining({
      session: 'untold',
      machine: 'two',
      model: 'model-2',
      attempts: '2',
      origin: 'upstream',
    }),
  );

  // What is too long is told so, to be folded, and never waited for.
  says.well = [
    () => new Response("exceeds model's maximum context length (131072).", { status: 500 }),
  ];
  await expect(say('well')).rejects.toMatchObject({ contextOverflow: true });
});

test('the machines are named with their models, or not at all', () => {
  for (const wrong of ['{}', '{"header":"x"}', '{"header":"x","models":{}}'])
    expect(() => parseMachines(wrong)).toThrow('AIVILIZATION_LLM_MACHINES');
});
