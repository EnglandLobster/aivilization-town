/** A real-model run stays within its limits, across stops, and never acts on another model's words. */
import { expect, test } from 'vitest';
import { createRunGuard, NO_USAGE, tokensOf, type MachineModels, type RunUsage } from './runGuard';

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
