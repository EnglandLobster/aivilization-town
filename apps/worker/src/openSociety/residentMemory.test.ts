/** Readable fixed pages, legacy exact-alias pages and the saved handoff page. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { createTownManifest } from './runProfile';
import { OpenSocietyRuntime } from './runtime';
import { legalCapacityOf } from './lifeCourseV2/legalCapacity';

const roots: string[] = [];
const runtimes: OpenSocietyRuntime[] = [];
afterEach(() => {
  for (const runtime of runtimes.splice(0)) runtime.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

test('self/goal legacy notes show as fixed pages and the saved handoff is readable by key', () => {
  const root = mkdtempSync(join(tmpdir(), 'resident-memory-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createTownManifest({ profile: 'county-g2', count: 150, residentMemory: true }),
  );
  runtimes.push(runtime);
  const actor = Object.keys(runtime.state.world.agents)
    .sort()
    .find((id) => legalCapacityOf(runtime.state, id) === 'full')!;
  runtime.beginTurn(actor);
  // Pages written by the old g2 note (ordinary note kind under the exact alias key).
  const wroteSelf = runtime.invoke(actor, {
    name: 'cognition.update',
    arguments: { key: 'self', kind: 'note', statement: '旧版自述页', evidenceIds: [] },
    requestId: 'write-self-1',
  });
  expect(wroteSelf.ok, wroteSelf.error).toBe(true);
  const wroteGoal = runtime.invoke(actor, {
    name: 'cognition.update',
    arguments: { key: 'goal', kind: 'note', statement: '旧版目标页', evidenceIds: [] },
    requestId: 'write-goal-1',
  });
  expect(wroteGoal.ok, wroteGoal.error).toBe(true);
  const notebook = (runtime.context(actor) as { notebook?: unknown }).notebook as {
    selfPage?: { statement?: string } | null;
    goals?: { items: { key: string; statement: string }[] };
    index?: { items: { key: string }[] };
  };
  expect(notebook.selfPage?.statement).toBe('旧版自述页');
  expect(notebook.goals?.items.map((g) => g.statement)).toContain('旧版目标页');
  expect(notebook.index?.items.some((item) => item.key === 'self' || item.key === 'goal')).toBe(
    false,
  );
  const handoff = '明天先去茶馆找王二，再去合作社问工钱；周三还茶钱三十元。';
  runtime.finishTurn(actor, { summary: handoff });
  runtime.beginTurn(actor);
  const page = runtime.invoke(actor, {
    name: 'cognition.list',
    arguments: { key: 'handoff' },
    requestId: 'read-handoff-1',
  });
  expect(page.ok, page.error).toBe(true);
  const items = (page.data as { items: { statement: string }[] }).items;
  expect(items[0]?.statement).toBe(handoff);
  runtime.finishTurn(actor, { summary: 'done' });
});
