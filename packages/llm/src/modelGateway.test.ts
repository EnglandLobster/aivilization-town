import { expect, test } from 'vitest';
import { createModelGateway, type GatewayPriority, type ModelAdmission } from './modelGateway';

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
