import { expect, test } from 'vitest';
import type { ChatCompletionClient } from './chatCompletions';
import { createEndpointRouter } from './endpointRouter';
import { createModelGateway, type GatewayPriority } from './modelGateway';

const server = (name: string, hits: string[]): ChatCompletionClient => ({
  url: `http://${name}.test/v1/chat/completions`,
  complete: (request) => {
    hits.push(`${name}:${request.sessionId ?? '-'}`);
    return Promise.resolve({
      model: 'm',
      message: { role: 'assistant', content: name },
      finishReason: 'stop',
      attempts: 1,
    });
  },
});
const ask = (client: ChatCompletionClient, sessionId: string, priority: GatewayPriority) =>
  client.complete({ model: 'm', messages: [], tools: [], sessionId, admission: { priority } });

test('conversations split by slots and stay put; a cooling server keeps its running wakes and loses new ones', async () => {
  const hits: string[] = [];
  let now = 0;
  const router = createEndpointRouter(
    [
      { client: server('a', hits), gateway: createModelGateway({ maxConcurrent: 16 }) },
      { client: server('b', hits), gateway: createModelGateway({ maxConcurrent: 8 }) },
    ],
    { now: () => now },
  );
  for (let i = 0; i < 6; i++) await ask(router.client, `r${i}`, 'scheduled');
  // 16 : 8 slots, so two conversations on a for each one on b.
  expect(router.placements()).toEqual([4, 2]);
  const onA = hits.filter((hit) => hit.startsWith('a:')).map((hit) => hit.slice(2));
  const resident = onA[0]!;
  hits.length = 0;
  await ask(router.client, resident, 'continuation');
  expect(hits).toEqual([`a:${resident}`]);
  // a answers "queue full": the wake in progress stays, the next wake moves to b.
  router.cool(0, 10_000);
  await ask(router.client, resident, 'continuation');
  await ask(router.client, resident, 'reply');
  expect(hits.slice(1)).toEqual([`a:${resident}`, `b:${resident}`]);
  expect(router.placements()).toEqual([3, 3]);
  // Once a has cooled down, the conversation stays where it now is.
  now = 20_000;
  hits.length = 0;
  await ask(router.client, resident, 'scheduled');
  expect(hits).toEqual([`b:${resident}`]);
});
