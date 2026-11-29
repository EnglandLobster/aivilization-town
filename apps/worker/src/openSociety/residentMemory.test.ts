import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { RESIDENT_MEMORY_POLICY } from '@aivilization/agent-runtime';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';
import type { OpenSocietyManifest } from './types';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
/** The current town with resident-memory-v1 (profiles leave it off). */
function withMemory(manifest: OpenSocietyManifest = createTownManifest({ count: 3 })) {
  return { ...manifest, policy: { ...manifest.policy, memory: RESIDENT_MEMORY_POLICY } };
}
function setup(manifest: OpenSocietyManifest = createTownManifest({ count: 3 })) {
  const root = mkdtempSync(join(tmpdir(), 'resident-memory-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, manifest);
  cleanup.push(() => runtime.close());
  const [a, b, c] = manifest.residents.map((r) => r.id) as [string, string, string];
  let n = 0;
  const ok = (actor: string, name: string, args: Record<string, unknown>) => {
    const result = runtime.invoke(actor, { name, arguments: args, requestId: `memory-${++n}` });
    expect(result.ok, `${name}: ${result.error}`).toBe(true);
    return result.data as Record<string, unknown>;
  };
  const turn = (actor: string, act: () => void, summary = 'handoff') => {
    runtime.beginTurn(actor);
    act();
    runtime.finishTurn(actor, { summary });
  };
  const write = (actor: string, key: string, kind: string, statement: string, more = {}) =>
    ok(actor, 'cognition.update', {
      key,
      kind,
      statement,
      confidence: 0.8,
      evidenceIds: [],
      expectedRevision: 0,
      active: true,
      ...more,
    });
  const refused = (actor: string, name: string, args: Record<string, unknown>) =>
    runtime.invoke(actor, { name, arguments: args, requestId: `memory-${++n}` }).error;
  return { runtime, a, b, c, ok, refused, turn, write };
}

/** A resident who wrote about themselves, a goal and a person, and has a message waiting. */
function livedTown(manifest?: Parameters<typeof setup>[0]) {
  const t = setup(manifest);
  t.turn(
    t.a,
    () => {
      t.write(t.a, 'who-i-am', 'self', '我是面包师的女儿，想在这里开一家自己的小店。\n我怕欠债。');
      t.write(t.a, 'open-shop', 'goal', '攒够 200 元开店\n先打工三天');
      t.write(t.a, 'about-b', 'note', 'B 守信用\n上次按时还了 5 元', { people: [t.b] });
      t.write(t.a, 'weather', 'belief', '早上常下雨');
    },
    '写下了自我、目标和对 B 的笔记；明天去打工。',
  );
  t.runtime.advanceTime(60_000, 'tick-1');
  t.turn(t.b, () =>
    t.ok(t.b, 'messages.send', { recipientId: t.a, content: '明天一起去市场吗？' }),
  );
  t.runtime.advanceTime(60_000, 'tick-2');
  return t;
}

test('policy off: the delivered context is byte-identical to the context before resident memory', async () => {
  const { runtime, a } = livedTown();
  expect(runtime.manifest.policy).not.toHaveProperty('memory');
  runtime.beginTurn(a);
  await expect(`${JSON.stringify(runtime.context(a), null, 1)}\n`).toMatchFileSnapshot(
    './__snapshots__/resident-context-memory-off.json',
  );
});

type Notebook = {
  selfPage: { key: string; statement: string } | null;
  selfPageNote?: string;
  goals: { items: { key: string; statement: string }[]; total: number };
  index: { items: { key: string; kind: string; title: string }[]; total: number };
  people: { items: { id: string; why: string[]; notes: { key: string; title: string }[] }[] };
};
const notebookOf = (context: object) => {
  expect(context).not.toHaveProperty('cognition');
  return (context as { notebook: Notebook }).notebook;
};

test('the next opportunity sees the self page, the goal, index lines, and notes about whoever wrote to them', () => {
  const t = setup(withMemory());
  t.runtime.beginTurn(t.a);
  const empty = notebookOf(t.runtime.context(t.a));
  expect(empty.selfPage).toBeNull();
  expect(empty.selfPageNote).toContain('You have not written a self page');
  t.runtime.finishTurn(t.a, { summary: 'nothing yet' });

  t.turn(t.a, () => {
    t.write(t.a, 'who-i-am', 'self', '我是面包师的女儿，想在这里开一家自己的小店。\n我怕欠债。');
    t.write(t.a, 'open-shop', 'goal', '攒够 200 元开店\n先打工三天');
    t.write(t.a, 'about-b', 'note', 'B 守信用\n上次按时还了 5 元', { people: [t.b] });
    t.write(t.a, 'weather', 'belief', '早上常下雨');
  });
  t.runtime.advanceTime(60_000, 'tick-1');
  t.runtime.beginTurn(t.a);
  const next = notebookOf(t.runtime.context(t.a));
  expect(next.selfPage).toMatchObject({
    key: 'who-i-am',
    statement: '我是面包师的女儿，想在这里开一家自己的小店。\n我怕欠债。',
  });
  expect(next).not.toHaveProperty('selfPageNote');
  expect(next.goals).toMatchObject({ items: [{ key: 'open-shop' }], total: 1 });
  // Index lines carry the first line only; the self page and goals are not repeated.
  expect(next.index.items).toEqual([
    { key: 'about-b', kind: 'note', title: 'B 守信用', updatedAt: 0, revision: 1 },
    { key: 'weather', kind: 'belief', title: '早上常下雨', updatedAt: 0, revision: 1 },
  ]);
  expect(JSON.stringify(next.index)).not.toContain('上次按时还了');
  // B is nowhere near, has written nothing and has nothing pending: no recall.
  expect(next.people.items).toEqual([]);
  t.runtime.finishTurn(t.a, { summary: 'waiting' });

  t.turn(t.b, () =>
    t.ok(t.b, 'messages.send', { recipientId: t.a, content: '明天一起去市场吗？' }),
  );
  t.runtime.advanceTime(60_000, 'tick-2');
  t.runtime.beginTurn(t.a);
  const recalled = notebookOf(t.runtime.context(t.a));
  expect(recalled.people.items).toEqual([
    {
      id: t.b,
      name: expect.any(String) as string,
      why: ['unread-message'],
      notes: [{ key: 'about-b', kind: 'note', title: 'B 守信用', updatedAt: 0, revision: 1 }],
      notesTotal: 1,
    },
  ]);
  // The whole page is one read away.
  expect(t.ok(t.a, 'cognition.list', { key: 'about-b' })).toMatchObject({
    items: [{ key: 'about-b', statement: 'B 守信用\n上次按时还了 5 元', people: [t.b] }],
    total: 1,
  });
  expect(t.ok(t.a, 'cognition.list', { query: '按时' })).toMatchObject({
    items: [{ key: 'about-b' }],
  });
});

test('context stays bounded with 500 pages and 5,000 experiences; search reads a fixed window', () => {
  // Long opportunities write everything; the per-opportunity call budget is not under test.
  const town = withMemory();
  const t = setup({ ...town, policy: { ...town.policy, maxCallsPerTurn: 10_000 } });
  // Every text at its maximum useful length: long keys, titles, pages, messages and handoff.
  const long = (i: number) => `第${i}页 title line ${'x'.repeat(100)}\n${'正文'.repeat(3_900)}`;
  const key = (i: number) => `page-${String(i).padStart(3, '0')}-${'k'.repeat(80)}`;
  const handoff = '交接'.repeat(3_000);
  const people = [t.b, t.c];
  for (const sender of people)
    t.turn(sender, () =>
      t.ok(sender, 'messages.send', { recipientId: t.a, content: '消息'.repeat(1_000) }),
    );
  const kinds = ['self', 'goal', 'note', 'belief'];
  const page = (i: number, active: boolean) =>
    t.write(t.a, key(i), kinds[i % 4]!, long(i), { active, people });
  const measure = () => {
    t.runtime.beginTurn(t.a);
    const context = t.runtime.context(t.a);
    t.runtime.finishTurn(t.a, { summary: handoff });
    return context;
  };
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  // Early in life: 30 pages already fill every part of the notebook.
  t.turn(t.a, () => Array.from({ length: 30 }, (_, i) => page(i, true)), handoff);
  const early = measure();
  // Later: 500 pages (256 active, the resident-cognition-v2 limit; 244 archived) and 4,500
  // revisions of one page, each also an experience in the archive (shorter, but longer than any
  // preview, so the test stays fast).
  t.turn(
    t.a,
    () => {
      for (let i = 30; i < 500; i++) page(i, i >= 274);
      for (let revision = 1; revision <= 4_500; revision++)
        t.write(t.a, key(499), 'belief', `${long(499).slice(0, 900)} 修订${revision}`, {
          expectedRevision: revision,
          people,
        });
    },
    handoff,
  );
  expect(t.runtime.state.memories[t.a]!.total).toBeGreaterThanOrEqual(5_000);
  expect(Object.keys(t.runtime.state.cognition[t.a]!)).toHaveLength(256);
  const late = measure();
  const notebook = notebookOf(late);
  expect(notebook.selfPage!.statement).toHaveLength(RESIDENT_MEMORY_POLICY.selfChars);
  expect(notebook.goals.items).toHaveLength(RESIDENT_MEMORY_POLICY.goals);
  expect(notebook.index.items).toHaveLength(RESIDENT_MEMORY_POLICY.indexLines);
  expect(notebook.people.items.map((p) => [p.why, p.notes.length])).toEqual([
    [['unread-message'], 3],
    [['unread-message'], 3],
  ]);
  // Context does not grow with pages or experiences (the page numbers gain a digit or two).
  expect(bytes(late)).toBeLessThanOrEqual(bytes(early) + 256);
  // The stated bound for this fixture of maximal texts, UTF-8: the notebook under 15 KB, the
  // whole context (handoff, messages and recent experiences included) under 52 KB.
  expect(bytes(notebook)).toBeLessThan(15 * 1024);
  expect(bytes(late)).toBeLessThan(52 * 1024);
  t.runtime.beginTurn(t.a);

  // memory.search: at most searchScan lines per call; the cursor walks the whole archive.
  const archive = t.runtime.history.records('experience', t.a).reverse();
  const wanted = archive.filter((e) => e.summary.includes('修订7')).map((e) => e.id);
  expect(wanted.length).toBeGreaterThan(10);
  const found: string[] = [];
  let cursor: number | null | undefined;
  let calls = 0;
  do {
    const page = t.ok(t.a, 'memory.search', {
      query: '修订7',
      limit: 10,
      ...(cursor === undefined ? {} : { cursor }),
    }) as { items: { id: string }[]; scanned: number; nextCursor: number | null };
    expect(page.scanned).toBeLessThanOrEqual(RESIDENT_MEMORY_POLICY.searchScan);
    found.push(...page.items.map((item) => item.id));
    cursor = page.nextCursor;
    calls++;
  } while (cursor !== null);
  expect(found).toEqual(wanted);
  expect(calls).toBeGreaterThan(5);
  expect(t.refused(t.a, 'memory.search', { query: 'x', offset: 10 })).toBe(
    'memory-search-uses-cursor',
  );
}, 60_000);

test('policy off keeps the complete search and refuses a cursor', () => {
  const { runtime, a, ok, refused } = livedTown();
  runtime.beginTurn(a);
  expect(ok(a, 'memory.search', { query: 'about-b' })).toMatchObject({ total: 1 });
  expect(refused(a, 'memory.search', { cursor: 3 })).toBe('memory-search-cursor-not-enabled');
});

test('a notebook write needs only key, kind and statement; later writes replace the page', () => {
  const t = setup(withMemory());
  const write = (statement: string, more = {}) =>
    // The CLI sends an omitted array flag as []; nothing else is needed.
    t.ok(t.a, 'cognition.update', {
      key: 'plan',
      kind: 'note',
      statement,
      evidenceIds: [],
      ...more,
    });
  t.turn(t.a, () => {
    expect(write('第一版')).toMatchObject({ revision: 1, active: true, confidence: 0.5 });
    // No revision named: the page is written over as it now stands and keeps its confidence.
    expect(write('第二版', { confidence: 0.9 })).toMatchObject({ revision: 2, confidence: 0.9 });
    expect(write('第三版')).toMatchObject({ revision: 3, active: true, confidence: 0.9 });
    // A named revision is still a guard.
    expect(
      t.refused(t.a, 'cognition.update', {
        key: 'plan',
        kind: 'note',
        statement: '过期的修改',
        evidenceIds: [],
        expectedRevision: 1,
      }),
    ).toBe('revision-conflict');
    expect(write('收起来', { active: false })).toMatchObject({ revision: 4, active: false });
  });
});
