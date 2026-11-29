import { asLocationId } from '@aivilization/sim-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';

const clean: (() => void)[] = [];
afterEach(() => {
  for (const f of clean.reverse()) f();
  clean.length = 0;
});

/**
 * Found by the first real-model run (2026-11-29): a time advance mints IDs from world sequence
 * numbers (a production session's body receipt is `productive-body-N`), then records its passive
 * events as one settlement and renumbers the rest. The town's sequence ended below numbers already
 * used, and a later advance minted the same receipt ID and stopped the town.
 */
test('sequence numbers used inside a compacted advance are never issued again', () => {
  const root = mkdtempSync(join(tmpdir(), 'sequence-through-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: 'town-interdependent-v1',
    count: 3,
    initialization: 'newcomers',
  });
  const agents = Object.fromEntries(
    Object.entries(m.initialWorld.agents).map(([id, a]) => [
      id,
      { ...a, locationId: asLocationId('workshop') },
    ]),
  );
  const r = new OpenSocietyRuntime(root, { ...m, initialWorld: { ...m.initialWorld, agents } });
  clean.push(() => r.close());
  const [a] = m.residents.map((x) => x.id) as [string];
  let n = 0;
  const ok = (name: string, args: Record<string, unknown>) => {
    r.beginTurn(a);
    const result = r.invoke(a, { name, arguments: args, requestId: `t-${++n}` });
    r.finishTurn(a, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
  };
  const materials = () => r.state.world.materials!;
  ok('stocks.create', { id: 'shed', locationId: 'workshop', title: '棚子' });
  for (let batch = 1; batch <= 8; batch++) {
    const id = `apples-${batch}`;
    ok('production.gather', {
      id,
      stockId: 'shed',
      expectedRevision: materials().stocks.shed!.revision,
      sourceId: 'source-apple',
      sourceRevision: materials().extraction!.sources['source-apple']!.revision,
      quantity: 6,
      workers: [a],
      productName: '苹果',
      description: '采集',
    });
    const job = materials().productions[id]!;
    const until = r.state.world.clock.now + job.quantity * job.recipe.workMs;
    ok('production.start', { id, expectedRevision: job.revision, until });
    // Five-minute steps, as the wake grid advances a town.
    while (r.state.world.clock.now < until) {
      const result = r.advanceTime(300_000, `advance-${batch}-${r.state.world.clock.now}`);
      expect(result.ok, String(result.error)).toBe(true);
    }
  }
  const minted = Object.keys(materials().receipts)
    .filter((id) => id.startsWith('productive-body-'))
    .map((id) => Number(id.slice('productive-body-'.length)));
  expect(minted.length).toBeGreaterThan(8);
  expect(Math.max(...minted)).toBeLessThanOrEqual(r.state.worldSequence);
  // Replay reproduces the same sequence.
  const state = structuredClone(r.state);
  r.close();
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  expect(reopened.state).toEqual(state);
});
