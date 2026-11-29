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
 * Found by a real-model run (2026-11-29): the town wrote a snapshot of its live state, whose
 * records had the field order the code built them in; the commits after it, read back from the
 * journal, have sorted fields. A reducer that compares an old and a new record by their JSON text
 * (a production's expertise, here) then rejected a valid event and the town could not be opened.
 */
test('a live town is, field order included, the town a replay of its journal builds', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-is-replay-'));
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
  const [a, b] = m.residents.map((x) => x.id) as [string, string];
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    r.beginTurn(actor);
    const result = r.invoke(actor, { name, arguments: args, requestId: `t-${++n}` });
    r.finishTurn(actor, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
  };
  const materials = () => r.state.world.materials!;
  const gather = (id: string, quantity: number, work: boolean) => {
    ok(a, 'production.gather', {
      id,
      stockId: 'shed',
      expectedRevision: materials().stocks.shed!.revision,
      sourceId: 'source-apple',
      sourceRevision: materials().extraction!.sources['source-apple']!.revision,
      quantity,
      workers: [a],
      productName: '苹果',
      description: '采集',
    });
    if (!work) return;
    const job = materials().productions[id]!;
    const until = r.state.world.clock.now + job.quantity * job.recipe.workMs;
    ok(a, 'production.start', { id, expectedRevision: job.revision, until });
    expect(r.advanceTime(until - r.state.world.clock.now, `work-${id}`).ok).toBe(true);
  };
  ok(a, 'stocks.create', { id: 'shed', locationId: 'workshop', title: '棚子' });
  // Practice first, so the next order records an expertise multiplier.
  gather('first', 30, true);
  gather('second', 2, false);
  expect(materials().productions.second!.expertise).toBeDefined();
  ok(a, 'messages.send', { recipientId: b, content: '你好' });
  ok(b, 'cognition.update', { key: 'self', kind: 'self', statement: '我是谁', evidenceIds: [] });
  expect(r.advanceTime(3_600_000, 'hour').ok).toBe(true);

  const live = JSON.stringify(r.state);
  r.close();
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  // Plain JSON, not a sorted digest: the order of every field and every table entry is the same.
  expect(JSON.stringify(reopened.state)).toBe(live);
});
