import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import {
  createTownManifest,
  OpenSocietyRuntime,
  serializableWorldPolicy,
} from '@aivilization/worker';
import { startResidentSocietyDaemon } from './daemon';
import {
  PARTITION_SCHEDULER_VERSION,
  ResidentPartitionExecution,
  type ResidentPartitionConfiguration,
} from './partitionExecution';
import { residentAuthorityUrl } from './authorityEndpoint';
import { townRequest } from './townConnection';

const HOUR = 3_600_000;
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup.length = 0;
});
/** resident-vitality-v1 town whose first resident, starving with health 1, dies after 30 minutes. */
function mortalTown(count: number) {
  const root = mkdtempSync(join(tmpdir(), 'vitality-drivers-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({ count, initialization: 'settled', vitality: true });
  const dying = m.residents[0]!.id;
  const initialWorld = {
    ...m.initialWorld,
    agents: {
      ...m.initialWorld.agents,
      [dying]: {
        ...m.initialWorld.agents[dying]!,
        physiology: { energy: 100, satiety: 0, health: 1 },
      },
    },
  };
  const manifest = {
    ...m,
    initialWorld,
    worldPolicies: serializableWorldPolicy(m.seed, initialWorld, m.rhythm),
  };
  return { root, manifest, dying, ids: m.residents.map((r) => r.id) };
}

test('the daemon stops scheduling a resident who died, without a restart; their token is refused', async () => {
  const { root, manifest, dying } = mortalTown(2);
  new OpenSocietyRuntime(root, manifest).close();
  const turns: { actorId: string; at: number }[] = [];
  let deadConnection: Parameters<typeof townRequest>[0] | undefined;
  const d = await startResidentSocietyDaemon({
    root,
    model: 'test',
    maxOpportunities: 12,
    createDriver: ({ actorId, connection }) => ({
      id: 'test-driver',
      run: async () => {
        if (actorId === dying) deadConnection = connection;
        const context = (await townRequest(connection, '/context')) as { simulationTime: number };
        turns.push({ actorId, at: context.simulationTime });
        return { status: 'completed', summary: 'looked' };
      },
    }),
  });
  cleanup.push(d.stop);
  expect((await d.done).status).toBe('limit-reached');
  // The dying resident had opportunities before 30 minutes and none after; the other kept going.
  expect(turns.some((t) => t.actorId === dying)).toBe(true);
  expect(turns.filter((t) => t.actorId === dying).every((t) => t.at < HOUR / 2)).toBe(true);
  expect(turns.filter((t) => t.actorId !== dying).some((t) => t.at > HOUR / 2)).toBe(true);
  const refused = await fetch(residentAuthorityUrl(deadConnection!.endpoint, '/context'), {
    headers: { authorization: `Bearer ${deadConnection!.token}` },
  });
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({ error: 'resident-deceased' });
  await d.stop();
});

test('partitions never hand out a resident who died', () => {
  const { root, manifest, dying, ids } = mortalTown(2);
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const config: ResidentPartitionConfiguration = {
    version: PARTITION_SCHEDULER_VERSION,
    leaseMs: 1000,
    partitions: [{ id: 'p1', token: 'a'.repeat(64), actors: ids }],
  };
  const coordinator = new ResidentPartitionExecution(runtime, config, () => 0);
  const claimed: { actorId: string; at: number }[] = [];
  for (let i = 0; i < 40 && runtime.state.world.clock.now < 2 * HOUR; i++) {
    const claim = coordinator.claim('p1', `c-${i}`);
    if (claim.status !== 'claimed') continue;
    claimed.push({ actorId: claim.actorId, at: runtime.state.world.clock.now });
    coordinator.finish('p1', claim.token, { status: 'completed', summary: 'done' });
  }
  expect(runtime.state.residents[dying]!.deceased).toEqual({ at: HOUR / 2, cause: 'starvation' });
  expect(claimed.filter((c) => c.actorId === dying).every((c) => c.at < HOUR / 2)).toBe(true);
  expect(claimed.some((c) => c.at > HOUR / 2)).toBe(true);
});
