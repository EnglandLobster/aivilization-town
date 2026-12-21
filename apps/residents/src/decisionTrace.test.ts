import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  type OpenSocietyEffects,
} from '@aivilization/worker';
import { listingDigest, townFileDigests } from './counterfactualFork';
import { exportDecisionTrace } from './decisionTrace';
import { appendMemoryEvent } from './memory/memoryLog';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const cleanup: string[] = [];
afterEach(() => {
  for (const dir of cleanup.reverse()) rmSync(dir, { recursive: true, force: true });
  cleanup.length = 0;
});
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cleanup.push(dir);
  return dir;
};

function commit(
  runtime: OpenSocietyRuntime,
  actorId: string,
  requestId: string,
  effects: OpenSocietyEffects,
) {
  runtime.journal.commit({
    actorId,
    requestId,
    fingerprint: `fingerprint:${requestId}`,
    capability: 'test.commit',
    result: {
      ok: true,
      data: {},
      revision: runtime.state.revision,
      simulationTime: runtime.state.world.clock.now,
    },
    effects,
  });
}

describe('decision-chain trace', () => {
  test('separates three evidence labels, keeps the disclaimer, and respects information permissions', () => {
    const root = tempDir('decision-trace-');
    const manifest = createOpenSocietyManifest({
      definition: SMALL_COUNTY_TEST_DEFINITION,
      count: 3,
      seed: 'decision-trace',
    });
    const actorId = manifest.residents[0]!.id;
    const otherId = manifest.residents[1]!.id;
    const thirdId = manifest.residents[2]!.id;
    const runtime = new OpenSocietyRuntime(root, manifest);
    const turn = runtime.beginTurn(actorId);
    runtime.finishTurn(actorId, { summary: '准备观察镇上情况。', status: 'completed' });
    const at = runtime.state.world.clock.now;
    commit(runtime, actorId, 'trace-action-1', {});
    commit(runtime, otherId, 'trace-information-1', {
      informationEvents: [
        {
          type: 'SpaceCreated',
          space: {
            id: 'space-private-other',
            ownerId: otherId,
            title: '私人空间',
            visibility: 'private',
            posting: 'owner',
            members: [],
            revision: 1,
            createdAt: at,
          },
        },
        {
          type: 'DocumentCreated',
          document: {
            id: 'doc-private-other',
            spaceId: 'space-private-other',
            path: 'secret.md',
            authorId: otherId,
            content: '他人私密文档秘密甲',
            revision: 1,
            createdAt: at,
            updatedAt: at,
            deleted: false,
            title: '私密文档',
          },
        },
        {
          type: 'SpaceCreated',
          space: {
            id: 'space-public-other',
            ownerId: otherId,
            title: '镇务公告',
            visibility: 'public',
            posting: 'everyone',
            members: [],
            revision: 1,
            createdAt: at,
          },
        },
        {
          type: 'DocumentCreated',
          document: {
            id: 'doc-public-other',
            spaceId: 'space-public-other',
            path: 'notice.md',
            authorId: otherId,
            content: '公开公告内容乙',
            revision: 1,
            createdAt: at,
            updatedAt: at,
            deleted: false,
            title: '公告',
          },
        },
        {
          type: 'MessageSent',
          message: {
            id: 'msg-other-third',
            senderId: otherId,
            recipientId: thirdId,
            content: '他人之间的私信秘密丙',
            sentAt: at,
          },
        },
        {
          type: 'MessageSent',
          message: {
            id: 'msg-actor-other',
            senderId: actorId,
            recipientId: otherId,
            content: '我发给别人的私信内容丁',
            sentAt: at,
          },
        },
        {
          type: 'MessageSent',
          message: {
            id: 'msg-other-actor',
            senderId: otherId,
            recipientId: actorId,
            content: '发给我的私信内容戊',
            sentAt: at,
          },
        },
      ],
    });
    const turnStart = runtime.state.world.clock.now;
    runtime.close();

    const actorDir = join(root, 'agent', actorId);
    appendMemoryEvent(actorDir, {
      type: 'episode',
      seq: 1,
      turnId: turn.id,
      at: turnStart,
      end: 'reply',
      text: '我自己记得：先看看账本。',
      acts: [],
      people: [],
      sources: ['test'],
      tier: 'dossier',
      weight: 2,
    });
    writeFileSync(
      join(actorDir, `${turn.id}.json`),
      JSON.stringify({
        turnId: turn.id,
        actorId,
        model: 'test-model',
        promptVersion: 'test-prompt',
        status: 'completed',
        end: 'reply',
        startedAt: new Date(turnStart).toISOString(),
        steps: [{}],
        requests: [1],
        usage: {},
        messages: [
          { role: 'system', content: 'system prompt' },
          { role: 'user', content: '【我是谁】\n测试居民。' },
          {
            role: 'assistant',
            content: '',
            toolCalls: [
              {
                id: 'call-1',
                name: 'memory.search',
                arguments: JSON.stringify({ query: '账本' }),
              },
            ],
          },
          { role: 'tool', tool: 'memory.search', ok: true, output: '找到一条记忆' },
          { role: 'assistant', content: '居民自述：我先去查账本再决定。' },
        ],
      }),
    );
    // Another resident's private trace and memory must never leak into this actor's trace.
    const otherDir = join(root, 'agent', otherId);
    mkdirSync(otherDir, { recursive: true });
    writeFileSync(
      join(otherDir, 'turn-other-private.json'),
      JSON.stringify({
        turnId: 'turn-other-private',
        actorId: otherId,
        status: 'completed',
        end: 'reply',
        steps: [],
        messages: [
          { role: 'user', content: '他人私密简报秘密己' },
          { role: 'assistant', content: '他人私密自述秘密庚' },
        ],
      }),
    );
    appendMemoryEvent(otherDir, {
      type: 'episode',
      seq: 1,
      turnId: 'turn-other-private',
      at: turnStart,
      end: 'reply',
      text: '他人私密记忆秘密辛',
      acts: [],
      people: [],
      sources: ['test'],
      tier: 'dossier',
      weight: 2,
    });

    const digestBefore = listingDigest(townFileDigests(root));
    const result = exportDecisionTrace({ root, actorId });
    const digestAfter = listingDigest(townFileDigests(root));

    expect(digestAfter).toBe(digestBefore);
    expect(result.counts['事件事实']).toBeGreaterThan(0);
    expect(result.counts['居民自述']).toBeGreaterThan(0);
    expect(result.counts['旁观推断']).toBeGreaterThan(0);
    expect(result.reportMarkdown).toContain('[事件事实]');
    expect(result.reportMarkdown).toContain('[居民自述]');
    expect(result.reportMarkdown).toContain('[旁观推断]');
    expect(result.reportMarkdown).toContain('调取了某条记忆不能证明因果');
    expect(result.reportMarkdown).toContain('公开公告内容乙');
    expect(result.reportMarkdown).toContain('我发给别人的私信内容丁');
    expect(result.reportMarkdown).toContain('发给我的私信内容戊');
    expect(result.reportMarkdown).toContain('居民自述：我先去查账本再决定。');
    expect(result.reportMarkdown).toContain('我自己记得：先看看账本。');
    expect(result.reportMarkdown).not.toContain('他人私密文档秘密甲');
    expect(result.reportMarkdown).not.toContain('他人之间的私信秘密丙');
    expect(result.reportMarkdown).not.toContain('他人私密简报秘密己');
    expect(result.reportMarkdown).not.toContain('他人私密自述秘密庚');
    expect(result.reportMarkdown).not.toContain('他人私密记忆秘密辛');

    const labels = new Set(result.entries.map((entry) => entry.label));
    expect([...labels].sort()).toEqual(['事件事实', '居民自述', '旁观推断'].sort());
    const memoryCall = result.entries.find((entry) => entry.category === 'memory-retrieval');
    expect(memoryCall?.label).toBe('事件事实');
    expect(memoryCall?.source).toContain(`${actorId}/${turn.id}.json`);
    const ownMessage = result.entries.find((entry) => entry.category === 'private-message-sent');
    expect(ownMessage?.label).toBe('居民自述');
    const received = result.entries.find((entry) => entry.category === 'private-message-received');
    expect(received?.label).toBe('事件事实');
    const observer = result.entries.find((entry) => entry.category === 'temporal-link');
    expect(observer?.label).toBe('旁观推断');
    expect(observer?.summary).toContain('不能证明因果');
  });
});
