/** A town on several model backends: everybody has one home, and one that stops stops nobody. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createChatCompletionClient,
  type ChatCompletionClient,
  type OpenAiCompatibleFetch,
} from '@aivilization/llm';
import { BACKENDS_FILE, openBackends, parseBackends } from './backends';
import type { ResidentDriverConfig } from './residentDriver';

const roots: string[] = [];
afterEach(() => {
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
  for (const wrong of [
    [],
    [{ ...one, concurrency: 0 }],
    [{ ...one, share: 0 }],
    [{ ...one, tokensPerMinute: 0 }],
    [{ ...one, key: 'x' }],
    [one, one],
  ])
    expect(() => parseBackends(wrong)).toThrow('invalid backends');
});
