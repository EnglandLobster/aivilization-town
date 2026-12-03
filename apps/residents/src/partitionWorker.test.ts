import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { createTownManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { startResidentServer } from './server';
import { loadResidentCredentials } from './credentials';
import {
  PARTITION_SCHEDULER_VERSION,
  type ResidentPartitionConfiguration,
} from './partitionExecution';
import { runResidentPartitionWorker } from './partitionWorker';
import { runResidentPartitionOpportunity } from './partitionRunner';
import { townRequest } from './townConnection';
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of cleanup.splice(0).reverse()) await f();
});
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'partition-worker-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({ count: 2 });
  const runtime = new OpenSocietyRuntime(join(root, 'world'), manifest);
  cleanup.push(() => runtime.close());
  const config: ResidentPartitionConfiguration = {
    version: PARTITION_SCHEDULER_VERSION,
    leaseMs: 60000,
    partitions: manifest.residents.map((r, i) => ({
      id: `p${i}`,
      token: String(i).repeat(64),
      actors: [r.id],
    })),
  };
  const credentials = loadResidentCredentials(
    join(root, 'world'),
    manifest.residents.map((r) => r.id),
  );
  const server = await startResidentServer(runtime, credentials, 0, { partitions: config });
  let closed = false;
  const closeServer = async () => {
    if (!closed) {
      await server.close();
      closed = true;
    }
  };
  cleanup.push(closeServer);
  return { root, manifest, runtime, config, credentials, server, closeServer };
}
test('persistent independent workers cross a real clock barrier and preserve one authoritative settlement', async () => {
  const t = await fixture();
  const results = await Promise.all(
    t.config.partitions.map((p) =>
      runResidentPartitionWorker({
        connection: { endpoint: t.server.url, token: p.token },
        directory: join(t.root, p.id),
        model: 'test',
        pollMs: 100,
        maxOpportunities: 2,
        createDriver: ({ connection, actorId }) => ({
          id: 'http-test',
          run: async ({ turnId }) => {
            expect(
              await townRequest(connection, '/invoke', {
                name: 'world.deposit',
                arguments: { amount: 1 },
                requestId: `deposit-${turnId}`,
              }),
            ).toMatchObject({ ok: true });
            expect(
              await townRequest(connection, '/invoke', {
                name: 'schedule.wait',
                arguments: {
                  until: t.runtime.state.world.clock.now + 1000,
                  summary: '本人选择等待',
                },
                requestId: `wait-${turnId}`,
              }),
            ).toMatchObject({ ok: true });
            return { status: 'completed', sessionId: `session-${actorId}`, summary: '完成' };
          },
        }),
      }),
    ),
  );
  expect(results).toEqual([
    { status: 'limit-reached', opportunities: 2, completed: 2 },
    { status: 'limit-reached', opportunities: 2, completed: 2 },
  ]);
  // The one-second waits are served together at the next instant of the town's wake grid.
  expect(t.runtime.state.world.clock.now).toBe(t.manifest.policy.wakeGrid!.quantumMs);
  expect(t.runtime.state.world.bank!.balance).toBe(t.manifest.initialWorld.bank!.balance + 4);
  expect(t.runtime.state.world.moneySupply).toBe(t.manifest.initialWorld.moneySupply);
});
test('lost finish transport and authority restart replay the saved handoff without a second model or payment', async () => {
  const t = await fixture();
  const p = t.config.partitions[0]!;
  const directory = join(t.root, 'compute');
  let calls = 0;
  const driver = ({ connection }: { connection: { endpoint: string; token: string } }) => ({
    id: 'test',
    run: async () => {
      calls++;
      expect(
        await townRequest(connection, '/invoke', {
          name: 'world.deposit',
          arguments: { amount: 7 },
          requestId: 'once',
        }),
      ).toMatchObject({ ok: true });
      return {
        status: 'completed' as const,
        sessionId: 'observed-session',
        summary: 'Exact original result',
      };
    },
  });
  const original = globalThis.fetch;
  const mock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).endsWith(
        '/partition/finish',
      )
    )
      throw Error('test-response-lost');
    return original(input, init);
  });
  await expect(
    runResidentPartitionOpportunity({
      connection: { endpoint: t.server.url, token: p.token },
      directory,
      claimId: 'first',
      model: 'test',
      createDriver: driver,
    }),
  ).rejects.toThrow('test-response-lost');
  mock.mockRestore();
  await t.closeServer();
  t.runtime.close();
  const resumed = new OpenSocietyRuntime(join(t.root, 'world'));
  cleanup.push(() => resumed.close());
  const server = await startResidentServer(resumed, t.credentials, 0, { partitions: t.config });
  cleanup.push(server.close);
  const result = await runResidentPartitionOpportunity({
    connection: { endpoint: server.url, token: p.token },
    directory,
    claimId: 'resume',
    model: 'test',
    createDriver: driver,
  });
  expect(result.status).toBe('completed');
  expect(calls).toBe(1);
  expect(resumed.state.world.bank!.balance).toBe(t.manifest.initialWorld.bank!.balance + 7);
  expect(Object.values(resumed.state.turns)).toMatchObject([
    { summary: 'Exact original result', sessionId: 'observed-session', status: 'completed' },
  ]);
});
test('stopOnProviderError stops at the first failure, which is handed back; waiting is abortable', async () => {
  const t = await fixture();
  const p = t.config.partitions[0]!;
  let calls = 0;
  const result = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: p.token },
    directory: join(t.root, 'failed'),
    model: 'test',
    stopOnProviderError: true,
    createDriver: () => ({
      id: 'failure',
      run: () => {
        calls++;
        return Promise.resolve({ status: 'provider-error' as const, summary: 'test failure' });
      },
    }),
  });
  expect(result).toEqual({ status: 'provider-error', opportunities: 0, completed: 0 });
  expect(calls).toBe(1);
  // No call reached the town, so the authority handed the opportunity back.
  expect(t.runtime.turnHistory()).toMatchObject([
    { actorId: p.actors[0], status: 'provider-error', requeued: true },
  ]);
  const controller = new AbortController();
  const stopped = runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: p.token },
    directory: join(t.root, 'idle'),
    // Never claims a turn here; any explicit driver avoids resolving a provider.
    driver: { kind: 'opencode', model: 'test' },
    signal: controller.signal,
    pollMs: 1000,
  });
  setTimeout(() => controller.abort(), 20);
  expect(await stopped).toMatchObject({ status: 'stopped', opportunities: 0 });
});
test('a compute directory cannot adopt another authority with identical scenario and actor IDs', async () => {
  const t = await fixture();
  const p = t.config.partitions[0]!,
    directory = join(t.root, 'bound');
  const input = {
    directory,
    model: 'test',
    claimId: 'bind',
    createDriver: () => ({
      id: 'noop',
      run: () => Promise.resolve({ status: 'completed' as const, summary: 'done' }),
    }),
  };
  await runResidentPartitionOpportunity({
    ...input,
    connection: { endpoint: t.server.url, token: p.token },
  });
  const other = new OpenSocietyRuntime(join(t.root, 'other-world'), t.manifest);
  cleanup.push(() => other.close());
  const credentials = loadResidentCredentials(
    join(t.root, 'other-world'),
    t.manifest.residents.map((r) => r.id),
  );
  const server = await startResidentServer(other, credentials, 0, { partitions: t.config });
  cleanup.push(server.close);
  const revision = other.state.revision;
  await expect(
    runResidentPartitionOpportunity({
      ...input,
      connection: { endpoint: server.url, token: p.token },
    }),
  ).rejects.toThrow('partition-compute-directory-mismatch');
  expect(other.state.revision).toBe(revision);
  expect(Object.values(other.state.turns)).toHaveLength(0);
});

test('a partition opportunity runs the native agent with its short-lived actor token', async () => {
  const t = await fixture();
  const p = t.config.partitions[0]!;
  const until = t.runtime.state.world.clock.now + 600_000;
  const replies = [
    { content: null, toolCalls: [{ id: 'c1', name: 'read_guide', arguments: '{}' }] },
    {
      content: null,
      toolCalls: [
        {
          id: 'c2',
          name: 'schedule_wait',
          arguments: JSON.stringify({ until, summary: '等' }),
        },
      ],
    },
  ];
  const result = await runResidentPartitionOpportunity({
    connection: { endpoint: t.server.url, token: p.token },
    directory: join(t.root, p.id),
    claimId: 'agent-claim',
    driver: {
      kind: 'agent',
      model: 'scripted',
      client: {
        url: 'http://127.0.0.1:9/v1/chat/completions',
        complete: () => {
          const message = replies.shift();
          if (message === undefined) throw new Error('script exhausted');
          return Promise.resolve({
            model: 'scripted',
            message: { role: 'assistant' as const, ...message },
            finishReason: 'tool_calls',
            attempts: 1,
          });
        },
      },
    },
  });
  expect(result).toMatchObject({ status: 'completed', actorId: p.actors[0] });
  const turn = Object.values(t.runtime.state.turns).find((x) => x.actorId === p.actors[0]);
  expect(turn).toMatchObject({ status: 'waiting', summary: '等', calls: 1 });
  expect(turn?.sessionId).toBeUndefined();
  expect(readdirSync(join(t.root, p.id, p.actors[0]!))).toContain(`${turn!.id}.json`);
});

test('a failure before any call is handed back and claimed again after a backoff; a long outage gives up', async () => {
  const t = await fixture();
  const p = t.config.partitions[0]!;
  let calls = 0;
  const waits: number[] = [];
  const progress: string[] = [];
  const recovered = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: p.token },
    directory: join(t.root, 'recovering'),
    model: 'test',
    maxOpportunities: 1,
    providerOutage: { backoffBaseMs: 10, maxOutageMs: 60_000 },
    sleep: (ms) => {
      waits.push(ms);
      return Promise.resolve();
    },
    onProgress: (value) => progress.push(value.status),
    createDriver: () => ({
      id: 'flaky',
      run: () =>
        Promise.resolve(
          ++calls <= 2
            ? { status: 'provider-error' as const, summary: 'socket closed' }
            : { status: 'completed' as const, summary: 'answered' },
        ),
    }),
  });
  expect(recovered).toEqual({ status: 'limit-reached', opportunities: 1, completed: 1 });
  expect(calls).toBe(3);
  expect(waits).toEqual([10, 20]);
  expect(progress).toEqual([
    'provider-error',
    'provider-unavailable',
    'provider-error',
    'provider-unavailable',
    'completed',
  ]);
  // The same opportunity was retried: two handed-back turns, then the one that acted.
  expect(
    t.runtime
      .turnHistory()
      .filter((turn) => turn.actorId === p.actors[0])
      .map((turn) => [turn.startedAt, turn.requeued ?? false]),
  ).toEqual([
    [0, true],
    [0, true],
    [0, false],
  ]);

  const q = t.config.partitions[1]!;
  const down = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: q.token },
    directory: join(t.root, 'down'),
    model: 'test',
    providerOutage: { backoffBaseMs: 10, maxOutageMs: 0 },
    createDriver: () => ({
      id: 'down',
      run: () => Promise.resolve({ status: 'provider-error' as const, summary: 'down' }),
    }),
  });
  expect(down).toEqual({ status: 'provider-outage', opportunities: 0, completed: 0 });

  // A refused request (a wrong key) is not an outage: the loop ends at once with the answer.
  const refusedWaits: number[] = [];
  const refused = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: q.token },
    directory: join(t.root, 'refused'),
    model: 'test',
    providerOutage: { backoffBaseMs: 10, maxOutageMs: 60_000 },
    sleep: (ms) => {
      refusedWaits.push(ms);
      return Promise.resolve();
    },
    createDriver: () => ({
      id: 'refused',
      run: () =>
        Promise.resolve({
          status: 'provider-error' as const,
          summary: 'HTTP 401',
          rejected: 'HTTP 401: no such key',
        }),
    }),
  });
  expect(refused).toEqual({
    status: 'provider-rejected',
    error: 'HTTP 401: no such key',
    opportunities: 0,
    completed: 0,
  });
  expect(refusedWaits).toEqual([]);
});

test("a partition worker retries one resident's refused request at once and isolates a resident refused again and again", async () => {
  const t = await fixture();
  const [p, q] = t.config.partitions as [
    (typeof t.config.partitions)[number],
    (typeof t.config.partitions)[number],
  ];
  const refused = {
    status: 'provider-error' as const,
    summary: 'no handoff',
    requestRejected: { error: 'chat completion failed with HTTP 400', freshConversation: false },
  };
  const waits: number[] = [];
  let calls = 0;
  const healed = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: p.token },
    directory: join(t.root, 'healed'),
    model: 'test',
    maxOpportunities: 1,
    providerOutage: { backoffBaseMs: 10, maxOutageMs: 60_000 },
    sleep: (ms) => (waits.push(ms), Promise.resolve()),
    createDriver: () => ({
      id: 'refused-once',
      run: () =>
        Promise.resolve(++calls === 1 ? refused : { status: 'completed' as const, summary: 'ok' }),
    }),
  });
  // Not an outage and not the end of the run: retried at once in a new conversation.
  expect(healed).toEqual({ status: 'limit-reached', opportunities: 1, completed: 1 });
  expect(waits).toEqual([]);

  const progress: string[] = [];
  const isolated = await runResidentPartitionWorker({
    connection: { endpoint: t.server.url, token: q.token },
    directory: join(t.root, 'isolated'),
    model: 'test',
    maxOpportunities: 1,
    providerOutage: { backoffBaseMs: 10, maxOutageMs: 60_000 },
    sleep: (ms) => (waits.push(ms), Promise.resolve()),
    onProgress: (value) => progress.push(value.isolated ?? value.status),
    createDriver: () => ({ id: 'refused', run: () => Promise.resolve(refused) }),
  });
  expect(isolated).toEqual({ status: 'limit-reached', opportunities: 1, completed: 0 });
  expect(waits).toEqual([]);
  expect(progress).toEqual(['provider-error', 'provider-error', 'repeated-request-rejections']);
  // Two refusals handed back, the third finished the opportunity.
  expect(
    t.runtime
      .turnHistory()
      .filter((turn) => turn.actorId === q.actors[0])
      .map((turn) => [turn.startedAt, turn.requeued ?? false]),
  ).toEqual([
    [0, true],
    [0, true],
    [0, false],
  ]);
});
