/** A town on several model backends: everybody has one home, and one that stops stops nobody. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import {
  createChatCompletionClient,
  type ChatCompletionClient,
  type OpenAiCompatibleFetch,
} from '@aivilization/llm';
import {
  ANSWERS_FILE,
  backendEnvironment,
  BACKENDS_FILE,
  openBackends,
  parseBackends,
  type BackendSettings,
} from './backends';
import { resolveResidentDriver, type ResidentDriverConfig } from './residentDriver';
import { WakeBudget } from './wakeBudget';

const roots: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const people = Array.from({ length: 21 }, (_, i) => `r${String(i).padStart(2, '0')}`);
const good = (model: string) => () =>
  new Response(JSON.stringify({ model, usage: { prompt_tokens: 900, completion_tokens: 100 } }));

function pool(shares: Record<string, number>, root = mkdtempSync(join(tmpdir(), 'backends-'))) {
  if (!roots.includes(root)) roots.push(root);
  const told: string[] = [];
  const answers: Record<string, () => Response> = {};
  const sends: Record<string, OpenAiCompatibleFetch> = {};
  const opened = openBackends({
    root,
    plans: Object.entries(shares).map(([name, share]) => ({
      name,
      concurrency: 2,
      share,
      servedModel: name,
      maxTotalTokens: 100_000,
      configure: (fetch) => {
        sends[name] = fetch!;
        return { model: name } as ResidentDriverConfig;
      },
    })),
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    onStopped: (name, reason) => told.push(`${name} ${reason}`),
    fetch: (url) => Promise.resolve((answers[url as string] ?? good(url as string))()),
  });
  const ask = (name: string) => sends[name]!(name, { method: 'POST', body: '{"max_tokens":100}' });
  const homes = () => people.map((id) => opened.of(id).name);
  return { root, told, answers, opened, ask, homes };
}
const count = (names: string[], name: string) => names.filter((one) => one === name).length;

test('homes follow the shares in the list, last across runs, and make room for a backend that comes later', () => {
  const alone = pool({ own: 4 });
  alone.opened.settle(people);
  expect(count(alone.homes(), 'own')).toBe(21);
  const both = pool({ own: 4, cloud: 3 }, alone.root);
  both.opened.settle(people);
  expect([count(both.homes(), 'own'), count(both.homes(), 'cloud')]).toEqual([12, 9]);
  const again = pool({ own: 4, cloud: 3 }, alone.root);
  again.opened.settle(people);
  expect(again.homes()).toEqual(both.homes());
  // The list says otherwise now: only so many move, and nobody the other way.
  const few = pool({ own: 1, cloud: 9 }, alone.root);
  few.opened.settle(people);
  expect([count(few.homes(), 'own'), count(few.homes(), 'cloud')]).toEqual([3, 18]);
  const was = both.homes();
  expect(few.homes().every((home, i) => home === 'cloud' || was[i] === 'own')).toBe(true);
});

test('one that refuses is asked nothing more, in later runs neither, until it is released', async () => {
  const first = pool({ own: 4, cloud: 3 });
  first.opened.settle(people);
  const before = first.homes();
  first.answers.cloud = () => new Response('no', { status: 401 });
  await expect(first.ask('cloud')).rejects.toThrow('provider-refused:401');
  await first.ask('own');
  expect(first.told).toEqual(['cloud provider-refused:401:access']);
  expect(count(first.homes(), 'own')).toBe(21);
  const file = join(first.root, BACKENDS_FILE);
  const kept = () => JSON.parse(readFileSync(file, 'utf8')) as { backends: { cloud: object } };
  expect(kept().backends.cloud).toMatchObject({
    usage: { requests: 1 },
    stopped: { why: 'provider-refused:401:access' },
    refusals: [{ status: 401, text: 'no' }],
  });

  const next = pool({ own: 4, cloud: 3 }, first.root);
  next.opened.settle(people);
  expect(count(next.homes(), 'own')).toBe(21);
  await expect(next.ask('cloud')).rejects.toThrow('provider-refused:401');
  expect(next.opened.usage().cloud).toMatchObject({ requests: 1 });
  expect(kept().backends.cloud).toHaveProperty('stopped');

  const { stopped, ...cloud } = kept().backends.cloud as { stopped?: object };
  expect(stopped).toBeDefined();
  writeFileSync(file, JSON.stringify({ ...kept(), backends: { ...kept().backends, cloud } }));
  const released = pool({ own: 4, cloud: 3 }, first.root);
  released.opened.settle(people);
  expect(released.homes()).toEqual(before);
  await released.ask('cloud');
  released.answers.own = good('another');
  await expect(released.ask('own')).rejects.toThrow('model-mismatch:another');
  expect(released.told).toEqual(['own model-mismatch:another']);
  expect(count(released.homes(), 'cloud')).toBe(21);
});

test('at its quota or its own limit the others take its people; with nobody left the run ends', async () => {
  const spent = pool({ cloud: 9, own: 1 });
  spent.opened.settle(people);
  spent.answers.cloud = () => new Response('quota has been exhausted', { status: 429 });
  await expect(spent.ask('cloud')).rejects.toThrow('provider-refused:429:quota');
  expect(spent.told).toEqual(['cloud provider-refused:429:quota']);
  expect(count(spent.homes(), 'own')).toBe(21);
  spent.answers.own = () => new Response('no', { status: 401 });
  await expect(spent.ask('own')).rejects.toThrow('provider-refused:401');
  expect(spent.told.at(-1)).toBe('stop provider-refused:401:access');

  const near = pool({ cloud: 9 });
  near.opened.settle(people);
  for (let i = 0; i < 85; i++) await near.ask('cloud');
  expect([...new Set(near.told)]).toEqual(['drain token-limit-near']);
});

test('a limited one is waited for where one is; only one that ended its use is left', async () => {
  let at = 1_000_000;
  const root = mkdtempSync(join(tmpdir(), 'backends-'));
  roots.push(root);
  const refuses = new Map<string, Response>();
  const seen: string[] = [];
  const both = openBackends({
    root,
    plans: ['cloud', 'own'].map((name) => ({
      name,
      concurrency: 3,
      share: 1,
      servedModel: name,
      configure: (fetch) => ({
        kind: 'agent',
        model: name,
        client: createChatCompletionClient({
          endpoint: `http://${name}.test/v1`,
          fetch: fetch!,
          sleep: () => Promise.resolve(),
        }),
      }),
    })),
    drain: (reason) => seen.push(`drain ${reason}`),
    stop: (reason) => seen.push(`stop ${reason}`),
    now: () => at,
    sleep: (ms) => {
      seen.push(`waits ${ms}`);
      at += ms;
      return Promise.resolve();
    },
    fetch: (url, init) => {
      const name = new URL(url as string).hostname.replace('.test', '');
      const { messages } = JSON.parse(init!.body as string) as {
        messages: { content: string }[];
      };
      seen.push(`${name} ${messages[0]!.content}`);
      const refusal = refuses.get(name);
      refuses.delete(name);
      return Promise.resolve(
        refusal ??
          new Response(
            JSON.stringify({
              model: name,
              choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
              usage: { prompt_tokens: 9, completion_tokens: 1 },
            }),
          ),
      );
    },
  });
  const say = (client: ChatCompletionClient, content: string) =>
    client.complete({ model: 'whatever', messages: [{ role: 'user', content }], tools: [] });
  both.settle(['a', 'b']);
  const { client } = both.configOf('a');
  await say(client, 'one');
  const limited = () => new Response('Requests rate limit exceeded', { status: 429 });
  refuses.set('cloud', limited());
  expect((await say(client, 'two')).model).toBe('cloud');
  expect(seen).toEqual(['cloud one', 'cloud two', 'waits 60000', 'cloud two']);

  // While it rests its people's next wakes, and the questions nobody asks, are still its own.
  seen.length = 0;
  refuses.set('cloud', limited());
  await expect(
    both.backends[0]!.config.client.complete({
      model: 'm',
      messages: [{ role: 'user', content: 'nobody' }],
      tools: [],
    }),
  ).rejects.toThrow();
  expect([both.of('a').name, both.of('a').concurrency]).toEqual(['cloud', 3]);
  expect((await say(both.configOf('a').client, 'three')).model).toBe('cloud');
  expect((await say(both.any().client, 'four')).model).toBe('cloud');
  expect(seen.slice(1)).toEqual(['waits 120000', 'cloud three', 'cloud four']);

  // The way there is lost, or it says it is not there: the very request waits for it.
  seen.length = 0;
  refuses.set('cloud', new Response('bad gateway', { status: 502 }));
  expect((await say(client, 'away')).model).toBe('cloud');
  expect(seen).toEqual(['cloud away', 'waits 5000', 'cloud away']);

  seen.length = 0;
  refuses.set('cloud', new Response('The service is overloaded.', { status: 429 }));
  await say(client, 'busy');
  expect(seen).toEqual(['cloud busy', 'waits 5000', 'cloud busy']);

  // Its day's quota is used up, it says when to come back: elsewhere until then, then home again.
  seen.length = 0;
  const hours = { status: 429, headers: { 'retry-after': '21600' } };
  refuses.set('cloud', new Response('Rate limit exceeded', hours));
  expect((await say(both.configOf('a').client, 'closed')).model).toBe('own');
  expect(seen).toEqual(['cloud closed', 'own closed']);
  expect([both.of('a').name, both.any().model]).toEqual(['own', 'own']);
  at += 21_600_000;
  expect(both.of('a').name).toBe('cloud');
  expect((await say(both.configOf('a').client, 'open')).model).toBe('cloud');

  // No quota is left: the very request goes to the other one, and so do all after it.
  seen.length = 0;
  refuses.set('cloud', new Response('quota has been exhausted', { status: 429 }));
  expect((await say(client, 'five')).model).toBe('own');
  expect(seen).toEqual(['cloud five', 'own five']);
  expect(both.of('a').name).toBe('own');
});

test('behind a gateway only the request it could not answer waits, off its wake; everybody else goes on', async () => {
  let at = 1_000_000;
  const from = at;
  let timers: { at: number; ring: () => void }[] = [];
  const ringAt = (ms: number, ring: () => void) => void timers.push({ at: at + ms, ring });
  const settled = () => new Promise<void>((resolve) => setTimeout(resolve, 5));
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    ringAt(ms, () => controller.abort(new DOMException('timed out', 'TimeoutError')));
    return controller.signal;
  });
  const root = mkdtempSync(join(tmpdir(), 'backends-'));
  roots.push(root);
  const keyFile = join(root, 'key');
  writeFileSync(keyFile, 'a-key-of-the-test');
  const [settings] = parseBackends([
    {
      name: 'town',
      endpoint: 'http://gateway.test/v1',
      keyFile,
      model: 'town',
      concurrency: 5,
      share: 1,
      contextWindowTokens: 131_072,
      compactTokens: 48_000,
      hardLimitTokens: 64_000,
      maxTotalTokens: 10_000_000,
      sessionHeader: 'X-Session-Id',
      machines: { header: 'x-strata-backend', models: { one: 'model-1', two: 'model-2' } },
      routesItself: true,
    },
  ]) as [BackendSettings];
  type Answer = (signal: AbortSignal) => Response | Promise<Response>;
  const by =
    (machine: string, model: string): Answer =>
    () =>
      new Response(
        JSON.stringify({
          model,
          choices: [{ finish_reason: 'stop', message: { content: 'ok' } }],
          usage: { prompt_tokens: 9, completion_tokens: 1 },
        }),
        {
          headers: {
            'x-strata-backend': machine,
            'x-strata-attempts': '2',
            'x-strata-origin': 'upstream',
          },
        },
      );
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
  const opened = openBackends({
    root,
    plans: [
      {
        name: settings.name,
        concurrency: settings.concurrency,
        share: 1,
        maxTotalTokens: settings.maxTotalTokens,
        servedModel: settings.machines!,
        sessionHeader: settings.sessionHeader!,
        routesItself: true,
        configure: (fetch) =>
          resolveResidentDriver(
            { fetch },
            { AIVILIZATION_LLM_TIMEOUT_MS: '240000', ...backendEnvironment(settings) },
          ),
      },
    ],
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    onAway: () => told.push('away'),
    now: () => at,
    sleep: (ms) => new Promise((resolve) => ringAt(ms, resolve)),
    fetch: async (_url, init) => {
      const session = new Headers(init!.headers).get('x-session-id') ?? 'nobody';
      (asked[session] ??= []).push(at - from);
      return (says[session]?.shift() ?? by('one', 'model-1'))(init!.signal!);
    },
  });
  const say = (sessionId: string, admission?: WakeBudget) =>
    opened.configOf(sessionId).client.complete({
      model: 'town',
      sessionId,
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      ...(admission === undefined ? {} : { admission }),
    });
  const blocked = Object.keys(says);
  const budgets = blocked.map(
    () => new WakeBudget({ timeoutMs: 100_000, wakeClass: 'reply', now: () => at }),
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
  expect(opened.backends[0]!.config.gateway?.adaptive?.minConcurrent).toBe(5);
  // A question the town's clock would wait for is given up instead, and not asked before its time.
  says.nobody = [refuses(429, '30')];
  const question = () => opened.any().client.complete({ model: 'town', messages: [], tools: [] });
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

  // Another model's words are no answer, and access refused is not waited out.
  says.well = [by('one', 'model-2')];
  await expect(say('well')).rejects.toThrow('model-mismatch:one:model-2');
  expect(told).toEqual(['stop model-mismatch:one:model-2']);
  timers = [];
});

test('a file that leaves something out is refused', () => {
  const one = {
    name: 'own',
    endpoint: 'http://a.test/v1',
    keyFile: '/k',
    model: 'm',
    concurrency: 4,
    share: 1,
    contextWindowTokens: 131_072,
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    maxTotalTokens: 1_000,
  };
  expect(parseBackends([one])).toEqual([one]);
  const paced = { ...one, tokensPerMinute: 2_600_000 };
  expect(parseBackends([paced])).toEqual([paced]);
  const routed = { ...one, routesItself: true };
  expect(parseBackends([routed])).toEqual([routed]);
  for (const wrong of [
    [],
    [{ ...one, concurrency: 0 }],
    [{ ...one, share: 0 }],
    [{ ...one, tokensPerMinute: 0 }],
    [{ ...one, routesItself: 'yes' }],
    [{ ...one, key: 'x' }],
    [one, one],
  ])
    expect(() => parseBackends(wrong)).toThrow('invalid backends');
});
