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

function pool(slots: Record<string, number>, root = mkdtempSync(join(tmpdir(), 'backends-'))) {
  if (!roots.includes(root)) roots.push(root);
  const told: string[] = [];
  const answers: Record<string, () => Response> = {};
  const sends: Record<string, OpenAiCompatibleFetch> = {};
  const opened = openBackends({
    root,
    plans: Object.entries(slots).map(([name, concurrency]) => ({
      name,
      concurrency,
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

test('homes follow the slots, last across runs, and make room for a backend that comes later', () => {
  const alone = pool({ own: 4 });
  alone.opened.settle(people);
  expect(count(alone.homes(), 'own')).toBe(21);
  const both = pool({ own: 4, cloud: 3 }, alone.root);
  both.opened.settle(people);
  expect([count(both.homes(), 'own'), count(both.homes(), 'cloud')]).toEqual([12, 9]);
  const again = pool({ own: 4, cloud: 3 }, alone.root);
  again.opened.settle(people);
  expect(again.homes()).toEqual(both.homes());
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
  released.answers.cloud = () => new Response('no', { status: 401 });
  await expect(released.ask('cloud')).rejects.toThrow('provider-refused:401');
  expect(released.told.at(-1)).toBe('stop provider-refused:401:access');
  // Nobody left from the start: no wake begins.
  expect(pool({ own: 4, cloud: 3 }, first.root).told).toEqual([
    expect.stringContaining('drain every backend is stopped') as string,
  ]);
});

test('a wake goes on elsewhere with the very request that was limited, and waits where it is alone', async () => {
  let at = 1_000_000;
  const root = mkdtempSync(join(tmpdir(), 'backends-'));
  roots.push(root);
  const limits = new Set<string>();
  const seen: string[] = [];
  const open = (names: readonly string[]) =>
    openBackends({
      root,
      plans: names.map((name) => ({
        name,
        concurrency: 3,
        servedModel: name,
        configure: (fetch) => ({
          kind: 'agent',
          model: name,
          client: createChatCompletionClient({ endpoint: `http://${name}.test/v1`, fetch: fetch! }),
        }),
      })),
      drain: (reason) => seen.push(`drain ${reason}`),
      stop: (reason) => seen.push(`stop ${reason}`),
      now: () => at,
      sleep: (ms) => {
        seen.push(`waits ${ms}`);
        at += ms;
        limits.clear();
        return Promise.resolve();
      },
      fetch: (url, init) => {
        const name = new URL(url as string).hostname.replace('.test', '');
        const { messages } = JSON.parse(init!.body as string) as {
          messages: { content: string }[];
        };
        seen.push(`${name} ${messages[0]!.content}`);
        return Promise.resolve(
          limits.has(name)
            ? new Response('Requests rate limit exceeded', { status: 429 })
            : new Response(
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
  const both = open(['cloud', 'own']);
  both.settle(['a', 'b']);
  const { client } = both.configOf('a');
  await say(client, 'one');
  limits.add('cloud');
  expect((await say(client, 'two')).model).toBe('own');
  await say(client, 'three');
  expect(seen).toEqual(['cloud one', 'cloud two', 'own two', 'own three']);
  // The next wakes of its people begin elsewhere, and at home again once it has rested.
  expect(both.of('a').name).toBe('own');
  at += 60_000;
  limits.clear();
  expect([both.of('a').name, both.of('a').concurrency]).toEqual(['cloud', 1]);

  seen.length = 0;
  const alone = open(['cloud']);
  alone.settle(['a']);
  limits.add('cloud');
  expect((await say(alone.configOf('a').client, 'four')).model).toBe('cloud');
  expect(seen).toEqual(['cloud four', 'waits 60000', 'cloud four']);
});

test('one that is silent is left while there is another, and waited for while there is none', async () => {
  for (const [slots, told] of [
    [{ own: 1, cloud: 1 }, ['own not-answering']],
    [{ own: 1 }, []],
  ] as const) {
    const { ask, answers, told: said } = pool({ ...slots });
    answers.own = () => new Response('bad gateway', { status: 502 });
    for (let i = 0; i < 8; i++) await ask('own').catch(() => undefined);
    expect(said).toEqual(told);
  }
});

test('a file that leaves something out is refused', () => {
  const one = {
    name: 'own',
    endpoint: 'http://a.test/v1',
    keyFile: '/k',
    model: 'm',
    concurrency: 4,
    contextWindowTokens: 131_072,
    compactTokens: 48_000,
    hardLimitTokens: 64_000,
    maxTotalTokens: 1_000,
  };
  expect(parseBackends([one])).toEqual([one]);
  for (const wrong of [[], [{ ...one, concurrency: 0 }], [{ ...one, key: 'x' }], [one, one]])
    expect(() => parseBackends(wrong)).toThrow('invalid backends');
});
