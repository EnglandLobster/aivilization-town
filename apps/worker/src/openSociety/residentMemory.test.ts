import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { OpenSocietyRuntime } from './runtime';
import { createTownManifest } from './runProfile';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.reverse()) close();
  cleanup.length = 0;
});
function setup(manifest = createTownManifest({ count: 3 })) {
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
  return { runtime, a, b, c, ok, turn, write };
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
  t.turn(t.b, () => t.ok(t.b, 'messages.send', { recipientId: t.a, content: '明天一起去市场吗？' }));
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
