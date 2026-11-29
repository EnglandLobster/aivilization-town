import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest, OpenSocietyRuntime, residentIds } from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import { startResidentSocietyDaemon } from './daemon';
import {
  PARTITION_SCHEDULER_VERSION,
  ResidentPartitionExecution,
  type ResidentPartitionConfiguration,
} from './partitionExecution';
import { townRequest } from './townConnection';

const DAY = 86_400_000;
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup.length = 0;
});
function growingTown(count: number, arrivals: number) {
  const root = mkdtempSync(join(tmpdir(), 'immigration-drivers-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createTownManifest({
    count,
    initialization: 'newcomers',
    immigration: { maxArrivalsPerInterval: arrivals, maxPopulation: count + arrivals },
  });
  return { root, manifest };
}

test('a newcomer gets a persisted token of their own; bearers resolve at any population', () => {
  const { root, manifest } = growingTown(2, 1);
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const credentials = loadResidentCredentials(root, residentIds(runtime.state));
  runtime.advanceTime(DAY, 'arrive');
  expect(residentIds(runtime.state)).toEqual(['resident-0001', 'resident-0002', 'resident-0003']);
  const token = credentials.issue('resident-0003');
  expect(credentials.issue('resident-0003')).toBe(token);
  expect(credentials.actor(token)).toBe('resident-0003');
  expect(credentials.actor(credentials.residents['resident-0001']!)).toBe('resident-0001');
  expect(credentials.actor('not-a-token')).toBeUndefined();
  const file = JSON.parse(readFileSync(join(root, 'credentials.json'), 'utf8')) as {
    residents: Record<string, string>;
  };
  expect(file.residents['resident-0003']).toBe(token);
  // Reloading keeps every token; a resident without one is issued one.
  expect(loadResidentCredentials(root, residentIds(runtime.state)).residents).toEqual(
    credentials.residents,
  );
});

test('the daemon picks up a newcomer without a restart and they act over HTTP', async () => {
  const { root, manifest } = growingTown(1, 1);
  new OpenSocietyRuntime(root, manifest).close();
  const seen: string[] = [];
  const d = await startResidentSocietyDaemon({
    root,
    model: 'test',
    // The one initial resident is polled every 15 simulated minutes: 96 turns reach the boundary.
    maxOpportunities: 100,
    createDriver: ({ actorId, connection }) => ({
      id: 'test-driver',
      run: async () => {
        seen.push(actorId);
        expect(await townRequest(connection, '/context')).toMatchObject({
          identity: { id: actorId },
        });
        expect(
          await townRequest(connection, '/invoke', {
            name: 'world.observe',
            arguments: { view: 'self' },
            requestId: `look-${seen.length}`,
          }),
        ).toMatchObject({ ok: true });
        return { status: 'completed', summary: 'looked' };
      },
    }),
  });
  cleanup.push(d.stop);
  expect((await d.done).status).toBe('limit-reached');
  await d.stop();
  expect(seen).toContain('resident-0002');
  // The newcomer's first opportunity came at the arrival boundary, as for anyone due then.
  const r = new OpenSocietyRuntime(root);
  cleanup.push(() => r.close());
  const first = r.turnHistory().find((turn) => turn.actorId === 'resident-0002');
  expect(first).toMatchObject({ startedAt: DAY, reason: 'arrived' });
});

test('partitions schedule newcomers: dealt over partitions in arrival order, stable on restart', () => {
  const { root, manifest } = growingTown(2, 3);
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const [a, b] = manifest.residents.map((r) => r.id) as [string, string];
  const config: ResidentPartitionConfiguration = {
    version: PARTITION_SCHEDULER_VERSION,
    leaseMs: 1000,
    partitions: [
      { id: 'p2', token: 'b'.repeat(64), actors: [b] },
      { id: 'p1', token: 'a'.repeat(64), actors: [a] },
    ],
  };
  const coordinator = new ResidentPartitionExecution(runtime, config, () => 0);
  // Drain the initial residents' opportunities at time 0 until the clock reaches the boundary.
  const claimed: string[] = [];
  for (let i = 0; i < 200 && runtime.state.world.clock.now < DAY; i++)
    for (const partition of ['p1', 'p2']) {
      const claim = coordinator.claim(partition, `c-${i}-${partition}`);
      if (claim.status !== 'claimed') continue;
      claimed.push(`${partition}:${claim.actorId}`);
      coordinator.finish(partition, claim.token, { status: 'completed', summary: 'done' });
    }
  expect(runtime.state.world.clock.now).toBe(DAY);
  expect(residentIds(runtime.state)).toHaveLength(5);
  const owners = new Map<string, string>();
  for (let i = 0; i < 6; i++)
    for (const partition of ['p1', 'p2']) {
      const claim = coordinator.claim(partition, `n-${i}-${partition}`);
      if (claim.status !== 'claimed') continue;
      owners.set(claim.actorId, partition);
      coordinator.finish(partition, claim.token, { status: 'completed', summary: 'done' });
    }
  expect(Object.fromEntries(owners)).toMatchObject({
    'resident-0003': 'p1',
    'resident-0004': 'p2',
    'resident-0005': 'p1',
  });
  // Restarting with the same configuration accepts the grown town.
  expect(() => new ResidentPartitionExecution(runtime, config, () => 0)).not.toThrow();
});
