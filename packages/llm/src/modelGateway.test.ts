import { expect, test } from 'vitest';
import { createModelGateway, type GatewayPriority, type ModelAdmission } from './modelGateway';
import { createChatCompletionClient } from './chatCompletions';

const admission = (priority: GatewayPriority, log?: boolean[]): ModelAdmission => ({
  priority,
  waiting: (waiting) => log?.push(waiting),
});

test('a freed slot goes to a running wake first, then a reply wake, then a scheduled one; queued time is reported', async () => {
  const gateway = createModelGateway({ maxConcurrent: 1 });
  const holder = await gateway.acquire(admission('scheduled'));
  const order: string[] = [];
  const waits: boolean[] = [];
  const queued = [
    gateway.acquire(admission('scheduled')).then((lease) => (order.push('scheduled'), lease)),
    gateway.acquire(admission('reply')).then((lease) => (order.push('reply'), lease)),
    gateway
      .acquire(admission('continuation', waits))
      .then((lease) => (order.push('continuation'), lease)),
  ];
  expect(gateway.snapshot().queued).toEqual({
    continuation: 1,
    reply: 1,
    scheduled: 1,
    background: 0,
  });
  holder.release();
  // One slot: each is granted only after the one before it releases.
  for (const index of [2, 1, 0]) (await queued[index]!).release();
  expect(order).toEqual(['continuation', 'reply', 'scheduled']);
  // The admission heard when it started and stopped waiting (a wake's budget pauses meanwhile).
  expect(waits).toEqual([true, false]);
});

test('a background request (sleep consolidation) waits behind every wake class', async () => {
  const gateway = createModelGateway({ maxConcurrent: 1 });
  const holder = await gateway.acquire();
  const order: string[] = [];
  const queued = [
    gateway.acquire(admission('background')).then((lease) => (order.push('background'), lease)),
    gateway.acquire(admission('scheduled')).then((lease) => (order.push('scheduled'), lease)),
    gateway.acquire(admission('reply')).then((lease) => (order.push('reply'), lease)),
    gateway.acquire(admission('continuation')).then((lease) => (order.push('continuation'), lease)),
  ];
  expect(gateway.snapshot().queued).toEqual({
    continuation: 1,
    reply: 1,
    scheduled: 1,
    background: 1,
  });
  holder.release();
  for (const index of [3, 2, 1, 0]) (await queued[index]!).release();
  expect(order).toEqual(['continuation', 'reply', 'scheduled', 'background']);
});

test('adaptive concurrency cuts the pool once per round on overload and grows it back on success', async () => {
  const gateway = createModelGateway({
    maxConcurrent: 10,
    adaptive: { minConcurrent: 2, decreaseFactor: 0.5 },
  });
  const leases = await Promise.all(Array.from({ length: 4 }, () => gateway.acquire()));
  // Four requests of one round answer 429: one cut, not four.
  for (const lease of leases) lease.release({ latencyMs: 100, overloaded: true });
  expect(gateway.snapshot().limit).toBe(5);
  for (let i = 0; i < 40; i++)
    (await gateway.acquire()).release({ latencyMs: 100, overloaded: false });
  expect(gateway.snapshot().limit).toBe(10);
  expect(gateway.snapshot().overloads).toBe(4);
});

test('a hedge takes only a free slot nobody waits for, and the first good answer wins', async () => {
  const gateway = createModelGateway({ maxConcurrent: 2, hedge: { quantile: 0.5, minSamples: 2 } });
  for (let i = 0; i < 2; i++)
    (await gateway.acquire()).release({ latencyMs: 20, overloaded: false });
  expect(gateway.hedgeAfterMs()).toBe(20);
  let sends = 0;
  const client = createChatCompletionClient({
    endpoint: 'http://model.test/v1',
    gateway,
    fetch: (_url, init) => {
      const n = ++sends;
      // The first send hangs until aborted; the hedge answers.
      return new Promise((resolve, reject) => {
        if (n === 1) {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          return;
        }
        resolve(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'hedged' }, finish_reason: 'stop' }],
            }),
          ),
        );
      });
    },
  });
  const result = await client.complete({ model: 'm', messages: [], tools: [] });
  expect(result.message.content).toBe('hedged');
  expect(sends).toBe(2);
  const snapshot = gateway.snapshot();
  expect(snapshot).toMatchObject({ hedges: 1, inFlight: 0 });
  // With the pool full, no hedge is taken.
  const busy = await Promise.all([gateway.acquire(), gateway.acquire()]);
  expect(gateway.tryAcquireHedge()).toBeUndefined();
  for (const lease of busy) lease.release();
});

test('a full queue (503 with Retry-After) is waited out off the budget, without using an attempt; provider options ride every body', async () => {
  const bodies: Record<string, unknown>[] = [];
  const waits: boolean[] = [];
  const slept: number[] = [];
  let sends = 0;
  const client = createChatCompletionClient({
    endpoint: 'http://model.test/v1',
    maxAttempts: 1,
    random: () => 0,
    sleep: (ms) => {
      slept.push(ms);
      return Promise.resolve();
    },
    sessionField: 'session_id',
    extraBody: { chat_template_kwargs: { enable_thinking: false }, model: 'ignored' },
    gateway: createModelGateway({ maxConcurrent: 4, adaptive: { minConcurrent: 2 } }),
    fetch: (_url, init) => {
      bodies.push(JSON.parse(init?.body as string) as Record<string, unknown>);
      return Promise.resolve(
        ++sends <= 2
          ? new Response('Cluster queue full', { status: 503, headers: { 'retry-after': '1' } })
          : new Response(
              JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }),
            ),
      );
    },
  });
  const result = await client.complete({
    model: 'qwen',
    messages: [],
    tools: [],
    sessionId: 'wake-7',
    admission: admission('reply', waits),
  });
  // Two full-queue answers, then success, with one attempt allowed: backpressure is not failure.
  expect(result.message.content).toBe('ok');
  expect(slept).toEqual([1000, 1000]);
  // Three waits for a slot and two for the full queue, each ended.
  expect(waits).toEqual([true, false, true, false, true, false, true, false, true, false]);
  expect(bodies[0]).toMatchObject({
    model: 'qwen',
    session_id: 'wake-7',
    chat_template_kwargs: { enable_thinking: false },
  });
});
