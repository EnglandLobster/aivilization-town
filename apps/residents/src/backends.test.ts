/** A town on several model backends: everybody has one home, and one that stops stops nobody. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { OpenAiCompatibleFetch } from '@aivilization/llm';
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

test('one that refuses is asked nothing more; its people go on on the other, and are back in the next run', async () => {
  const first = pool({ own: 4, cloud: 3 });
  first.opened.settle(people);
  const before = first.homes();
  first.answers.cloud = () => new Response('slow down', { status: 429 });
  await expect(first.ask('cloud')).rejects.toThrow('provider-refused:429');
  first.answers.cloud = good('cloud');
  await expect(first.ask('cloud')).rejects.toThrow('provider-refused:429');
  await first.ask('own');
  expect(first.told).toEqual(['cloud provider-refused:429']);
  expect(count(first.homes(), 'own')).toBe(21);
  const { backends } = JSON.parse(readFileSync(join(first.root, BACKENDS_FILE), 'utf8'));
  expect(backends.cloud).toMatchObject({
    usage: { requests: 1 },
    stopped: { why: 'provider-refused:429' },
  });

  const next = pool({ own: 4, cloud: 3 }, first.root);
  next.opened.settle(people);
  expect(next.homes()).toEqual(before);
  await next.ask('cloud');
  expect(next.opened.usage().cloud).toMatchObject({ requests: 2, totalTokens: 1000 });

  next.answers.own = good('another');
  await expect(next.ask('own')).rejects.toThrow('model-mismatch:another');
  next.answers.cloud = () => new Response('no', { status: 401 });
  await expect(next.ask('cloud')).rejects.toThrow('provider-refused:401');
  expect(next.told.at(-1)).toBe('stop provider-refused:401');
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
