import { expect, test } from 'vitest';
import { createChatCompletionClient } from './chatCompletions';
import { createRequestLimiter } from './requestLimiter';

/** A wall clock that moves only when someone sleeps. */
function fakeClock() {
  let at = 0;
  const sleeps: number[] = [];
  return {
    now: () => at,
    // Time passes in a later task, so what was granted before runs first.
    sleep: (ms: number) =>
      new Promise<void>((resolve) =>
        setTimeout(() => {
          sleeps.push(ms);
          at += ms;
          resolve();
        }, 0),
      ),
    sleeps,
    get at() {
      return at;
    },
  };
}

test('without limits nothing waits', async () => {
  const limiter = createRequestLimiter({});
  const releases = await Promise.all([1, 2, 3].map(() => limiter.acquire()));
  expect(releases).toHaveLength(3);
});

test('at most maxConcurrent requests are in flight; waiters go in arrival order', async () => {
  const limiter = createRequestLimiter({ maxConcurrent: 2 });
  const order: number[] = [];
  const first = await limiter.acquire();
  const second = await limiter.acquire();
  const waiting = [3, 4].map((n) => limiter.acquire().then((release) => (order.push(n), release)));
  await Promise.resolve();
  expect(order).toEqual([]);
  first();
  first(); // a second call releases nothing more
  const third = await waiting[0]!;
  expect(order).toEqual([3]);
  second();
  const fourth = await waiting[1]!;
  expect(order).toEqual([3, 4]);
  third();
  fourth();
});

test('requests per minute are spread evenly; a burst lets that many start at once', async () => {
  const clock = fakeClock();
  const limiter = createRequestLimiter({ requestsPerMinute: 60 }, clock);
  const started: number[] = [];
  await Promise.all(
    [1, 2, 3, 4].map(() =>
      limiter.acquire().then((release) => (started.push(clock.at), release())),
    ),
  );
  expect(started).toEqual([0, 1000, 2000, 3000]);

  const burstClock = fakeClock();
  const bursty = createRequestLimiter({ requestsPerMinute: 120, burst: 3 }, burstClock);
  const times: number[] = [];
  await Promise.all(
    [1, 2, 3, 4, 5].map(() =>
      bursty.acquire().then((release) => (times.push(burstClock.at), release())),
    ),
  );
  expect(times).toEqual([0, 0, 0, 500, 1000]);
});

test('a waiter whose signal aborts leaves the queue at once and takes nothing', async () => {
  const limiter = createRequestLimiter({ maxConcurrent: 1 });
  const held = await limiter.acquire();
  const controller = new AbortController();
  const abandoned = limiter.acquire(controller.signal);
  const next = limiter.acquire();
  controller.abort(new Error('wake-ended'));
  await expect(abandoned).rejects.toThrow('wake-ended');
  held();
  const release = await next;
  release();
  await expect(limiter.acquire(controller.signal)).rejects.toThrow('wake-ended');
});

test('invalid limits are refused', () => {
  expect(() => createRequestLimiter({ requestsPerMinute: 0 })).toThrow('requestsPerMinute');
  expect(() => createRequestLimiter({ maxConcurrent: 1.5 })).toThrow('maxConcurrent');
  expect(() => createRequestLimiter({ burst: -1 })).toThrow('burst');
});

test('a client with a limiter keeps its callers to the limit, retries included', async () => {
  let inFlight = 0;
  let most = 0;
  let calls = 0;
  const client = createChatCompletionClient({
    endpoint: 'https://llm.example.test/v1',
    retryBaseMs: 1,
    sleep: () => Promise.resolve(),
    limiter: createRequestLimiter({ maxConcurrent: 2 }),
    fetch: async () => {
      inFlight++;
      most = Math.max(most, inFlight);
      calls++;
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      // Every third request fails once and is retried.
      return calls % 3 === 0
        ? new Response('busy', { status: 503 })
        : Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'ok' } }] });
    },
  });
  const results = await Promise.all(
    [1, 2, 3, 4, 5, 6].map(() =>
      client.complete({ model: 'm', messages: [{ role: 'user', content: 'hi' }], tools: [] }),
    ),
  );
  expect(results.every((result) => result.message.content === 'ok')).toBe(true);
  expect(most).toBe(2);
  expect(calls).toBeGreaterThan(6);
});
