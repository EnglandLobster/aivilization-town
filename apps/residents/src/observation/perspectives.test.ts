import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { createTownObserver } from '@aivilization/worker/observation';
import { perspectives } from './perspectives';
import { storyReader } from './stories';
import { smallCounty } from '@aivilization/worker/test-fixtures';

const LOCK = 'writer.lock';

/** Every file under a directory with its SHA-256, sorted by path; the lock file is not town data. */
function townFileDigests(root: string): readonly (readonly [string, string])[] {
  const files: [string, string][] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && !(directory === root && entry.name === LOCK))
        files.push([
          relative(root, path),
          createHash('sha256').update(readFileSync(path)).digest('hex'),
        ]);
    }
  };
  walk(root);
  return files.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

test('pin by commit even for simultaneous wakes, never include another mailbox or unclosed trace', () => {
  const root = mkdtempSync(join(tmpdir(), 'lens-'));
  try {
    const manifest = createOpenSocietyManifest({
      definition: smallCounty(3),
      seed: 'glass',
    });
    const [id, b, c] = manifest.residents.map((r) => r.id) as [string, string, string];
    const runtime = new OpenSocietyRuntime(root, manifest);
    const turn = runtime.beginTurn(id);
    const at = runtime.state.world.clock.now;
    runtime.journal.commit({
      actorId: id,
      requestId: 'wait',
      fingerprint: 'wait',
      capability: 'schedule.wait',
      result: { ok: true, revision: runtime.state.revision, simulationTime: at, data: {} },
      effects: { turns: [{ ...turn, status: 'waiting' }] },
    });
    const agreement = {
      id: 'A1',
      proposerId: id,
      counterpartyIds: [b],
      text: '你替我看一天店',
      legs: [{ kind: 'deed', from: b, to: id, text: '看店', due: at + 1 }],
      status: 'open',
      proposedAt: at,
      expiresAt: at + 1,
    } as const;
    runtime.journal.commit({
      actorId: id,
      requestId: 'offer',
      fingerprint: 'offer',
      capability: 'agreements.propose',
      result: { ok: true, revision: runtime.state.revision, simulationTime: at, data: {} },
      effects: {
        turns: [{ ...turn, status: 'waiting' }],
        agreementEvents: [{ type: 'AgreementChanged', change: 'proposed', agreement }],
      },
    });
    const pending = runtime.journal.commits.length;
    runtime.finishTurn(id, { summary: '要去集市', status: 'completed' });
    const done = runtime.journal.commits.length;
    runtime.journal.commit({
      actorId: b,
      requestId: 'say',
      fingerprint: 'say',
      capability: 'test.commit',
      result: { ok: true, data: {}, revision: done, simulationTime: at },
      effects: {
        informationEvents: [
          {
            type: 'MessageSent',
            message: { id: 's', senderId: b, recipientId: c, content: '私下约定', sentAt: at },
          },
        ],
      },
    });
    const dir = join(root, 'agent', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, turn.id + '.json'),
      JSON.stringify({
        turnId: turn.id,
        actorId: id,
        messages: [
          { role: 'system', content: 'hidden' },
          { role: 'assistant', content: '先找邻居', reasoningContent: 'hidden' },
          {
            role: 'assistant',
            content: '先查查 A1',
            toolCalls: [{ id: 'look', name: 'query_table', arguments: '{"filter":"A1"}' }],
          },
          { role: 'tool', callId: 'look', ok: true, output: 'A1' },
          {
            role: 'assistant',
            content: '忙不过来，请他搭把手',
            toolCalls: [{ id: 'offer', name: 'propose_agreement', arguments: '{}' }],
          },
          { role: 'tool', callId: 'offer', ok: true, output: '提出约定 A1' },
        ],
      }),
    );
    writeFileSync(
      join(dir, 'memory.jsonl'),
      [
        {
          type: 'consolidation',
          accepted: true,
          blocks: {
            self: '我想开店',
            people: [{ name: '小张', text: '可能要搬家', provenance: 'guess' }],
            doors: ['上街'],
            worries: ['还钱'],
          },
        },
        { type: 'consolidation', accepted: false, raw: 'hidden' },
        {
          type: 'intention',
          intention: { id: 'I1', horizon: 'long', status: 'shelved', text: '开店', updatedAt: at },
        },
        { type: 'jot', turnId: 'turn-future', text: 'hidden' },
      ]
        .map((e) => JSON.stringify({ turnId: turn.id, at, ...e }))
        .join('\n') + '\n{',
    );
    runtime.close();
    const before = townFileDigests(root);
    const observer = createTownObserver({ root });
    observer.refresh();
    const read = (commit: number) => perspectives(observer.history, commit, [id, b, c])!.residents;
    expect(read(pending)[0]).toMatchObject({ wakes: [], self: '', notes: [], intentions: [] });
    const view = read(done);
    expect(view[0]).toMatchObject({
      self: '我想开店',
      impressions: [{ source: '自己猜测' }],
      intentions: [{ status: '搁置' }],
    });
    expect(JSON.stringify(view[0])).toContain('先找邻居');
    expect(JSON.stringify(view)).not.toMatch(/hidden|私下约定/);
    expect(JSON.stringify(view[1])).not.toContain('开店');
    // What was said over the deed is told with it, once the wake it was said in is over.
    const said = (commit: number) =>
      storyReader(observer.history, commit)
        .resident(id)!
        .mind.said?.text.concat(
          ...observer.history.stories
            .read(commit)
            .map((one) => storyReader(observer.history, commit).told(one))
            .flatMap(({ steps }) => steps.flatMap(({ words = [] }) => words))
            .map(({ text }) => '|' + text),
        );
    expect(said(pending)).toBeUndefined();
    expect(said(done)).toBe('要去集市|你替我看一天店|忙不过来，请他搭把手');
    // Whoever is party to an agreement is told of it in a town whose records do not have it, too.
    const elsewhere = join(root, 'other');
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, 'manifest.json'), readFileSync(join(root, 'manifest.json')));
    writeFileSync(join(elsewhere, 'journal.jsonl'), '');
    const other = storyReader(createTownObserver({ root: elsewhere }).history, 0);
    const asked = (story: ReturnType<typeof other.resident>) => story!.next.map(({ text }) => text);
    expect(asked(other.resident(b))).toEqual([]);
    const part = storyReader(observer.history, done).part(b)!;
    expect(asked(other.resident(b, [{ town: 'hewan', part }]))).toEqual(
      part.next.map((one) => one.text),
    );
    expect(part.next).toHaveLength(1);
    rmSync(elsewhere, { recursive: true });
    const last = read(observer.history.revision);
    expect(JSON.stringify(last[0])).not.toContain('私下约定');
    expect(JSON.stringify(last[2])).toContain('私下约定');
    expect(last[1]!.evidence[0]!.recordId).toBe('mail:s');
    expect(last[2]!.evidence[0]!.recordId).toBe('mail:s');
    expect(townFileDigests(root)).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
