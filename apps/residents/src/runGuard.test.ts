/** A real-model run stays within its limits, across stops, and never acts on another model's words. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createRunGuard } from './runGuard';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const answer = (model: string, prompt = 900, completion = 100) =>
  new Response(
    JSON.stringify({ model, usage: { prompt_tokens: prompt, completion_tokens: completion } }),
  );
function guarded(
  respond: () => Response | Promise<Response>,
  maxTotalTokens = 10_000,
  at?: string,
) {
  const root = at ?? mkdtempSync(join(tmpdir(), 'run-guard-'));
  if (at === undefined) roots.push(root);
  const told: string[] = [];
  const guard = createRunGuard({
    root,
    concurrency: 1,
    maxTotalTokens,
    servedModel: 'ours',
    drain: (reason) => told.push(`drain ${reason}`),
    stop: (reason) => told.push(`stop ${reason}`),
    fetch: () => Promise.resolve(respond()),
  });
  const ask = () =>
    guard.fetch('http://model.test', { method: 'POST', body: '{"max_tokens":100}' });
  return { root, told, guard, ask };
}

test('drains near the limit, sends nothing past it, and a later process goes on from the same count', async () => {
  const first = guarded(() => answer('ours'));
  for (let i = 0; i < 8; i++) await first.ask();
  expect(first.told).toEqual(['drain token-limit-near']);
  const second = guarded(() => answer('ours'), 10_000, first.root);
  expect(second.told).toEqual(['drain token-limit-near']);
  await second.ask();
  await second.ask();
  await expect(second.ask()).rejects.toThrow('token-limit');
  expect(second.told.at(-1)).toBe('stop token-limit');
  expect(second.guard.usage()).toMatchObject({ requests: 10, totalTokens: 10_000 });
});

test('another model, a refused key and a spent quota end the run at the first answer', async () => {
  for (const [respond, reason] of [
    [() => answer('theirs'), 'model-mismatch:theirs'],
    [() => new Response('no', { status: 401 }), 'provider-refused:401'],
    [() => new Response('slow down', { status: 429 }), 'provider-refused:429'],
    [() => new Response('quota exhausted', { status: 400 }), 'provider-refused:400'],
  ] as const) {
    const { ask, told, guard } = guarded(respond);
    await expect(ask()).rejects.toThrow(reason);
    await expect(ask()).rejects.toThrow(reason);
    expect(told).toEqual([`stop ${reason}`]);
    expect(guard.usage().requests).toBe(1);
  }
});

test('a request that was sent and never answered counts; one that never arrived does not', async () => {
  const lost = guarded(() => Promise.reject(new Error('aborted')));
  await expect(lost.ask()).rejects.toThrow('aborted');
  expect(lost.guard.usage().totalTokens).toBeGreaterThan(100);
  const away = guarded(() =>
    Promise.reject(new Error('fetch failed', { cause: { code: 'ECONNREFUSED' } })),
  );
  await expect(away.ask()).rejects.toThrow('fetch failed');
  expect(away.guard.usage().totalTokens).toBe(0);
});
