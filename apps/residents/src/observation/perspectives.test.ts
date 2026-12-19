import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { createTownObserver } from '@aivilization/worker/observation';
import { Gen2Harness, GEN2_LOOP_DEFINITIONS } from '../gen2LoopAudit';
import { townFileDigests } from '../counterfactualFork';
import { serveObserverRequest } from '../observer/routes';
import { perspectives } from './perspectives';

test('pin by commit even for simultaneous wakes, never include another mailbox or unclosed trace', () => {
  const root = mkdtempSync(join(tmpdir(), 'lens-'));
  try {
    const manifest = createOpenSocietyManifest({ count: 3, seed: 'glass' });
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
    const last = read(observer.history.revision);
    expect(JSON.stringify(last[0])).not.toContain('私下约定');
    expect(JSON.stringify(last[2])).toContain('私下约定');
    expect(last[1]!.evidence[0]!.recordId).toBe('mail:s');
    expect(last[2]!.evidence[0]!.recordId).toBe('mail:s');
    const get = (query: string, method = 'GET') =>
      serveObserverRequest({
        method,
        observer,
        url: new URL('http://localhost/observer/v1/perspectives?' + query),
        respond: (status) => expect(status).toBe(method === 'GET' ? 200 : 405),
      });
    get('resident=' + id + '&commit=' + done);
    get('resident=' + id, 'POST');
    expect(() => get('resident=../a')).toThrow();
    expect(() => get('resident=' + id + '&resident=' + id)).toThrow();
    expect(townFileDigests(root)).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test(
  'the scripted wedding has a real venue through the confirmed restaurant order',
  { timeout: 90000 },
  async () => {
    const loop = GEN2_LOOP_DEFINITIONS.find(
      (l) => l.id === 'renqing.marriage-banquet-invite-gift-return',
    )!;
    const prevToolSet = process.env.AIVILIZATION_RESIDENT_TOOL_SET;
    process.env.AIVILIZATION_RESIDENT_TOOL_SET = 'gen2';
    const h = new Gen2Harness('loop-audit-s0', loop);
    try {
      const check = await loop.run(h);
      expect(check.ok).toBe(true);
      const o = createTownObserver({ root: h.dir });
      o.refresh();
      const rows = o.history.incidents.recent(o.history.revision, 200);
      const held = rows.find((r) => r.title === '已举办 · 婚礼')!;
      expect(held.location).toBeTruthy();
      expect(o.atlas({ commit: held.commit }).scenes).toContainEqual(
        expect.objectContaining({ location: held.location, kind: 'banquet' }),
      );
      expect(o.atlas({ commit: held.commit - 1 }).scenes).toEqual([]);
      expect(rows.some((r) => r.title.startsWith('赠礼'))).toBe(true);
    } finally {
      if (prevToolSet === undefined) delete process.env.AIVILIZATION_RESIDENT_TOOL_SET;
      else process.env.AIVILIZATION_RESIDENT_TOOL_SET = prevToolSet;
      h.close();
    }
  },
);
