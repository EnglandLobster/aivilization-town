import { asLocationId } from '@aivilization/sim-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';
import { digest } from './journal';
import { snapshotJson } from './journalStorage';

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
    profile: 'county-g2',
    count: 40,
    initialization: 'settled',
    materialGrowth: true,
  });
  const firstSource = Object.values(m.initialWorld.materials!.extraction!.sources)[0]!;
  const workPlace = firstSource.locationId;
  const agents = Object.fromEntries(
    Object.entries(m.initialWorld.agents).map(([id, a]) => [
      id,
      { ...a, locationId: asLocationId(workPlace) },
    ]),
  );
  const r = new OpenSocietyRuntime(root, { ...m, initialWorld: { ...m.initialWorld, agents } });
  clean.push(() => r.close());
  const aEntry = m.residents.find((x) => (x.acquaintances?.length ?? 0) > 0) ?? m.residents[0]!;
  const a = aEntry.id;
  const b = aEntry.acquaintances?.[0] ?? m.residents[1]!.id;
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
      sourceId: firstSource.id,
      sourceRevision: materials().extraction!.sources[firstSource.id]!.revision,
      quantity,
      workers: [a],
      productName: firstSource.commodity,
      description: '采集',
    });
    if (!work) return;
    const job = materials().productions[id]!;
    const until = r.state.world.clock.now + job.quantity * job.recipe.workMs;
    ok(a, 'production.start', { id, expectedRevision: job.revision, until });
    expect(r.advanceTime(until - r.state.world.clock.now, `work-${id}`).ok).toBe(true);
  };
  ok(a, 'stocks.create', { id: 'shed', locationId: workPlace, title: '棚子' });
  // Practice first, so the next order records an expertise multiplier.
  gather('first', 30, true);
  gather('second', 2, false);
  expect(materials().productions.second!.expertise).toBeDefined();
  ok(a, 'messages.send', { recipientId: b, content: '你好' });
  ok(b, 'cognition.update', { key: 'self', kind: 'self', statement: '我是谁', evidenceIds: [] });
  expect(r.advanceTime(3_600_000, 'hour').ok).toBe(true);

  const live = digest(r.state);
  r.close();
  const reopened = new OpenSocietyRuntime(root);
  clean.push(() => reopened.close());
  // Canonical equality (RFC W2a D15(b)): every value, including every record read back from the
  // journal and applied without a text round trip, is the same town. Snapshots are canonical JSON,
  // so the bytes a snapshot of either state would carry are identical too.
  expect(digest(reopened.state)).toBe(live);
  expect(snapshotJson(reopened.state)).toBe(snapshotJson(r.state));
});

/**
 * The same invariant across a snapshot restore: state records restored from a snapshot and records
 * a later commit built in memory carry the same values in different insertion orders, so a reducer
 * that compared them by `JSON.stringify` rejected a valid event. Canonical comparators (D15(b))
 * make the restored town and a full genesis replay the same town again.
 */
test('a town reopened from a snapshot stays the town its genesis replay builds', () => {
  const root = mkdtempSync(join(tmpdir(), 'live-is-replay-snapshot-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const m = createTownManifest({
    profile: 'county-g2',
    count: 40,
    initialization: 'settled',
    materialGrowth: true,
  });
  const r = new OpenSocietyRuntime(root, m, { snapshotBytes: 1 });
  clean.push(() => r.close());
  const aEntry = m.residents.find((x) => (x.acquaintances?.length ?? 0) > 0) ?? m.residents[0]!;
  const a = aEntry.id;
  const b = aEntry.acquaintances?.[0] ?? m.residents[1]!.id;
  let n = 0;
  const ok = (
    runtime: OpenSocietyRuntime,
    actor: string,
    name: string,
    args: Record<string, unknown>,
  ) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `snap-${++n}` });
    runtime.finishTurn(actor, { summary: 'test' });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
  };
  ok(r, a, 'messages.send', { recipientId: b, content: '你好' });
  ok(r, b, 'messages.send', { recipientId: a, content: '收到' });
  expect(r.advanceTime(3_600_000, 'snap-hour').ok).toBe(true);
  r.close();
  // Reopen from a snapshot (the restore point never moves forward by itself: write one first).
  const restored = new OpenSocietyRuntime(root, undefined, { snapshotBytes: 1 });
  clean.push(() => restored.close());
  expect(restored.journal.openedFromSnapshot).toBeGreaterThan(0);
  // More commits on the restored (canonically ordered) state exercise the comparators.
  ok(restored, a, 'messages.send', { recipientId: b, content: '再来一次' });
  expect(restored.advanceTime(3_600_000, 'snap-hour-2').ok).toBe(true);
  const live = digest(restored.state);
  restored.close();
  const replayed = new OpenSocietyRuntime(root);
  clean.push(() => replayed.close());
  expect(digest(replayed.state)).toBe(live);
  expect(snapshotJson(replayed.state)).toBe(snapshotJson(restored.state));
});
