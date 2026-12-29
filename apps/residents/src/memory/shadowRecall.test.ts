/**
 * Phase-1 memory shadow read side: resident server routes (viewer-scoped projection and
 * current-permission detail lookup), client fetch helpers, and `prepareResidentMemoryGraph`.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { type AuthorizedFact, type AuthorizedFactProjection } from '@aivilization/memory';
import { OpenSocietyRuntime, createOpenSocietyManifest } from '@aivilization/worker';
import { inProcessConnection } from '../residentRoutes';
import { appendMemoryEvent } from './memoryLog';
import {
  MEMORY_SHADOW_VERSION,
  fetchMemoryShadowProjection,
  prepareResidentMemoryGraph,
  type MemoryShadowProjection,
} from './shadowRecall';
import { projectWorkingMemory, type Episode } from './workingMemory';
import { smallCounty } from '@aivilization/worker/test-fixtures';

const clean: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of clean.splice(0).reverse()) await step();
});

async function shadowTown() {
  const root = mkdtempSync(join(tmpdir(), 'memarch-shadow-server-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({
    definition: smallCounty(3),
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((resident) => resident.id);
  const [a, b, c] = ids as [string, string, string];
  // One private message from a to c; b is a bystander and must not see it.
  runtime.beginTurn(a);
  const sent = runtime.invoke(a, {
    name: 'messages.send',
    arguments: { recipientId: c, content: '私信暗号：白露为霜' },
    requestId: 'shadow-msg-1',
  });
  expect(sent.ok).toBe(true);
  const messageId = (sent.data as { id?: string } | undefined)?.id;
  expect(typeof messageId).toBe('string');
  runtime.finishTurn(a, { summary: 'sent a message' });
  return {
    root,
    runtime,
    manifest,
    ids,
    a,
    b,
    c,
    messageId: messageId!,
  };
}

const episode = (seq: number, extra: Partial<Episode> = {}): Episode => ({
  type: 'episode',
  seq,
  turnId: `turn-${seq}`,
  at: seq * 1_000,
  end: 'reply',
  text: `第 ${seq} 段经历`,
  acts: [],
  people: [],
  names: {},
  sources: [],
  tier: 'dossier',
  ...extra,
});

const factOf = (overrides: Partial<AuthorizedFact> = {}): AuthorizedFact => ({
  factId: 'fact-a1',
  viewerId: 'r1',
  peerId: 'r2',
  peerName: '小雪',
  participantIds: ['r1', 'r2'],
  role: 'counterparty',
  source: {
    channel: 'agreement',
    recordKind: 'agreement',
    recordId: 'a1',
    originalRef: 'agreement:a1',
  },
  originalRef: 'agreement:a1',
  occurredAt: 100_000,
  learnedAt: 100_000,
  summary: '约定摘要金盏花',
  originalText: '约定原文月桂叶',
  ...overrides,
});

const projectionOf = (
  viewerId: string,
  facts: readonly AuthorizedFact[],
  overrides: Partial<AuthorizedFactProjection> = {},
): AuthorizedFactProjection => ({
  version: 'authorized-fact-projection-v1',
  viewerId,
  commitSequence: 7,
  simTime: 500_000,
  facts,
  ...overrides,
});

const shadowOf = (
  projection: AuthorizedFactProjection,
  overrides: Partial<MemoryShadowProjection> = {},
): MemoryShadowProjection => ({
  version: MEMORY_SHADOW_VERSION,
  townId: 'town-shadow',
  simTime: 500_000,
  revision: projection.commitSequence,
  projection,
  ...overrides,
});

const context = (extra: Record<string, unknown> = {}) => ({
  identity: { id: 'r1', displayName: '周宁' },
  townId: 'town-shadow',
  simulationTime: 500_000,
  revision: 7,
  memoryVersion: 'resident-memory-v2',
  wakeReason: 'free-activity',
  ...extra,
});

describe('memory shadow routes', () => {
  test('a resident reads their own facts, and the original of nobody else', async () => {
    const t = await shadowTown();
    const own = inProcessConnection(t.runtime, t.a);
    const bystander = inProcessConnection(t.runtime, t.b);
    const about = ({ projection }: MemoryShadowProjection) =>
      projection.facts.find((fact) => fact.source.recordId === t.messageId);
    const originalRef = about(await fetchMemoryShadowProjection(own))!.originalRef;
    const other = await fetchMemoryShadowProjection(bystander);
    expect(other.projection.viewerId).toBe(t.b);
    expect(about(other)).toBeUndefined();

    const detail = (body: unknown) => own.request('/memory/shadow-detail', body);
    expect(await detail({ originalRef })).toMatchObject({ detail: { fact: { viewerId: t.a } } });
    expect(await bystander.request('/memory/shadow-detail', { originalRef })).toEqual({
      detail: null,
    });
    // Who asks is the connection's to say.
    await expect(detail({ originalRef, viewerId: t.b })).rejects.toThrow('unknown-request-field');
    for (const wrong of [undefined, 12, '', '   ', 'x'.repeat(2_001)])
      await expect(detail({ originalRef: wrong })).rejects.toThrow('invalid-original-ref');
  });
});

describe('prepareResidentMemoryGraph', () => {
  test('scoped detail revocation, missing detail and viewer mismatch fail closed to summary only', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'memarch-shadow-scope-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    const scopedFact = factOf({
      factId: 'fact-scoped',
      source: {
        channel: 'agreement',
        recordKind: 'agreement',
        recordId: 'a2',
        originalRef: 'agreement:a2',
      },
      originalRef: 'agreement:a2',
      summary: '受限摘要山茶花',
      originalText: '受限原文紫藤花',
      permissionScope: { kind: 'information-space', id: 'space-1' },
    });
    const projection = projectionOf('r1', [scopedFact]);
    const candidateOf = async (
      loadShadowDetail: NonNullable<
        Parameters<typeof prepareResidentMemoryGraph>[0]['loadShadowDetail']
      >,
    ) => {
      const prepared = await prepareResidentMemoryGraph({
        connection: { request: () => Promise.reject(new Error('no town')) },
        context: context(),
        memory: projectWorkingMemory([]),
        actorId: 'r1',
        turnId: 'turn-scope',
        directory: dir,
        loadShadowProjection: () => Promise.resolve(shadowOf(projection)),
        loadShadowDetail,
      });
      expect(prepared).toBeDefined();
      const snapshot = prepared!.wakeSnapshot;
      const candidate = prepared!.memoryGraph.query({
        snapshot,
        lane: 'voluntary',
        terms: ['山茶花'],
        limit: 10,
      }).items[0]!;
      return prepared!.recallDetailLookup({
        candidate,
        lookupBasis: candidate.lookupBasis,
        snapshot,
      });
    };

    expect(await candidateOf(() => Promise.resolve({ access: 'full', fact: scopedFact }))).toEqual({
      access: 'full',
      originalText: '受限原文紫藤花',
    });
    expect(await candidateOf(() => Promise.resolve(null))).toBeUndefined();
    expect(await candidateOf(() => Promise.reject(new Error('shadow-route-down')))).toBeUndefined();
    expect(
      await candidateOf(() =>
        Promise.resolve({
          access: 'learned-only',
          reason: 'permission-revoked',
          fact: scopedFact,
        }),
      ),
    ).toEqual({ access: 'learned-only', reason: 'permission-revoked' });
    expect(
      await candidateOf(() =>
        Promise.resolve({
          access: 'full',
          fact: { ...scopedFact, viewerId: 'r2' },
        }),
      ),
    ).toBeUndefined();
  });

  test('shadow failures are non-fatal and a foreign viewer projection is ignored', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'memarch-shadow-fail-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    appendMemoryEvent(
      dir,
      episode(1, {
        at: 90_000,
        occurredAt: 90_000,
        learnedAt: 90_000,
        text: '只有私有日志里的白桦林。',
        places: ['forest'],
      }),
    );
    const memory = projectWorkingMemory([]);
    const prepared = await prepareResidentMemoryGraph({
      connection: { request: () => Promise.reject(new Error('no town')) },
      context: context({ townId: 'fallback-town', simulationTime: 600_000, revision: 9 }),
      memory,
      actorId: 'r1',
      turnId: 'turn-fail',
      directory: dir,
      loadShadowProjection: () => Promise.reject(new Error('shadow-route-down')),
      loadShadowDetail: () => Promise.reject(new Error('must-not-be-called')),
    });
    expect(prepared).toBeDefined();
    expect(prepared?.wakeSnapshot).toMatchObject({
      townId: 'fallback-town',
      residentId: 'r1',
      simTime: 600_000,
      worldCommitSequence: 9,
      privateSequence: 1,
      wakeId: 'turn-fail',
    });
    const snapshot = prepared!.wakeSnapshot;
    expect(
      prepared!.memoryGraph
        .query({ snapshot, lane: 'voluntary', terms: ['白桦林'], limit: 10 })
        .items.some((item) => item.summary.includes('白桦林')),
    ).toBe(true);

    // Another viewer's projection never enters this actor's graph; fallback context remains.
    const foreign = projectionOf('r2', [
      factOf({ summary: '别人的摘要红枫叶', originalText: '别人的原文' }),
    ]);
    const withForeign = await prepareResidentMemoryGraph({
      connection: { request: () => Promise.reject(new Error('no town')) },
      context: context({ townId: 'fallback-town', simulationTime: 600_000, revision: 9 }),
      memory,
      actorId: 'r1',
      turnId: 'turn-foreign',
      directory: dir,
      loadShadowProjection: () =>
        Promise.resolve(
          shadowOf(foreign, { townId: 'foreign-town', simTime: 700_000, revision: 11 }),
        ),
    });
    expect(withForeign).toBeDefined();
    expect(withForeign?.wakeSnapshot).toMatchObject({
      townId: 'fallback-town',
      simTime: 600_000,
      worldCommitSequence: 9,
    });
    const foreignSnapshot = withForeign!.wakeSnapshot;
    expect(
      withForeign!.memoryGraph.query({
        snapshot: foreignSnapshot,
        lane: 'voluntary',
        terms: ['红枫叶'],
        limit: 10,
      }).items,
    ).toEqual([]);
    expect(
      withForeign!.recallDetailLookup({
        candidate: {
          sourceKey: {
            townId: 'fallback-town',
            residentId: 'r1',
            sourceType: 'authorized-world-fact',
            sourceId: 'x',
            fragmentPosition: 0,
          },
          role: 'counterparty',
          occurredAt: 1,
          nature: 'world-fact',
          summary: 'x',
          lookupBasis: { kind: 'authorized-fact-detail', originalRef: 'agreement:a1' },
        },
        lookupBasis: { kind: 'authorized-fact-detail', originalRef: 'agreement:a1' },
        snapshot: foreignSnapshot,
      }),
    ).toBeUndefined();
  });
});
