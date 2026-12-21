/**
 * Phase-1 memory shadow read side: resident server routes (viewer-scoped projection and
 * current-permission detail lookup), client fetch helpers, and `prepareResidentMemoryGraph`.
 */
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  MEMORY_WAKE_SNAPSHOT_VERSION,
  type AuthorizedFact,
  type AuthorizedFactProjection,
  type MemoryWakeSnapshot,
} from '@aivilization/memory';
import {
  OpenSocietyRuntime,
  buildAuthorizedFactProjection,
  createOpenSocietyManifest,
  lookupAuthorizedFactDetail,
  queryNecessaryFacts,
} from '@aivilization/worker';
import { loadResidentCredentials } from '../credentials';
import { startResidentServer } from '../server';
import { appendMemoryEvent } from './memoryLog';
import {
  MEMORY_SHADOW_VERSION,
  fetchMemoryShadowDetail,
  fetchMemoryShadowProjection,
  prepareResidentMemoryGraph,
  type MemoryShadowProjection,
} from './shadowRecall';
import { projectWorkingMemory, type Episode } from './workingMemory';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const clean: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const step of clean.splice(0).reverse()) await step();
});

async function shadowTown() {
  const root = mkdtempSync(join(tmpdir(), 'memarch-shadow-server-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = manifest.residents.map((resident) => resident.id);
  const [a, b, c] = ids as [string, string, string];
  const credentials = loadResidentCredentials(root, ids);
  const observer = credentials.ensureObserver();
  const server = await startResidentServer(runtime, credentials, 0);
  clean.push(() => server.close());
  const get = (path: string, token?: string) =>
    fetch(server.url + path, {
      headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
    });
  const post = (path: string, body: string, token?: string) =>
    fetch(server.url + path, {
      method: 'POST',
      headers: {
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        'content-type': 'application/json',
      },
      body,
    });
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
    credentials,
    observer,
    server,
    get,
    post,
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

const wakeSnapshot = (overrides: Partial<MemoryWakeSnapshot> = {}): MemoryWakeSnapshot => ({
  version: MEMORY_WAKE_SNAPSHOT_VERSION,
  townId: 'town-shadow',
  residentId: 'r1',
  simTime: 500_000,
  worldCommitSequence: 7,
  privateSequence: 1,
  policyVersion: 'resident-memory-v2',
  wakeId: 'wake-shadow',
  ...overrides,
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
  toolSet: 'gen2',
  ...extra,
});

describe('resident server memory shadow routes', () => {
  test('GET /memory/shadow is viewer-scoped by the actor token only and ignores query viewer ids', async () => {
    const t = await shadowTown();
    const tokenA = t.credentials.residents[t.a]!;
    const tokenB = t.credentials.residents[t.b]!;
    const expectedA = buildAuthorizedFactProjection(t.runtime.state, t.runtime.manifest, t.a);
    const expectedB = buildAuthorizedFactProjection(t.runtime.state, t.runtime.manifest, t.b);
    expect(expectedA.facts.some((fact) => fact.source.recordId === t.messageId)).toBe(true);
    expect(expectedB.facts.some((fact) => fact.source.recordId === t.messageId)).toBe(false);

    const responseA = await t.get('/memory/shadow', tokenA);
    expect(responseA.status).toBe(200);
    const bodyA = (await responseA.json()) as Record<string, unknown>;
    const expectedNecessaryA = queryNecessaryFacts({
      state: t.runtime.state,
      manifest: t.runtime.manifest,
      viewerId: t.a,
      decisionType: '普通醒来',
    });
    expect(bodyA).toEqual({
      version: MEMORY_SHADOW_VERSION,
      townId: t.manifest.simulationId,
      simTime: t.runtime.state.world.clock.now,
      revision: t.runtime.state.revision,
      projection: expectedA,
      necessary: expectedNecessaryA,
    });
    expect((bodyA.projection as AuthorizedFactProjection).viewerId).toBe(t.a);

    const bodyB = (await (await t.get('/memory/shadow', tokenB)).json()) as {
      projection: AuthorizedFactProjection;
    };
    expect(bodyB.projection).toEqual(expectedB);
    expect(bodyB.projection.viewerId).toBe(t.b);

    // A request cannot choose another resident's viewer id.
    const spoof = (await (
      await t.get(
        `/memory/shadow?viewerId=${encodeURIComponent(t.b)}&actorId=${encodeURIComponent(t.b)}`,
        tokenA,
      )
    ).json()) as { projection: AuthorizedFactProjection };
    expect(spoof.projection).toEqual(expectedA);
    expect(spoof.projection.viewerId).toBe(t.a);

    // Method mismatch and non-actor credentials do not reach the route.
    expect((await t.post('/memory/shadow', '{}', tokenA)).status).toBe(404);
    expect((await t.get('/memory/shadow-detail', tokenA)).status).toBe(404);
  });

  test('shadow routes reject observer, admin, unauthenticated and wrong tokens without leaking facts', async () => {
    const t = await shadowTown();
    const tokenA = t.credentials.residents[t.a]!;
    const detailBody = JSON.stringify({ originalRef: `message-inbox:${t.messageId}` });
    for (const [path, method, body] of [
      ['/memory/shadow', 'GET', undefined],
      ['/memory/shadow-detail', 'POST', detailBody],
    ] as const) {
      const call = async (token?: string) => {
        if (method === 'GET') return t.get(path, token);
        return t.post(path, body ?? '{}', token);
      };
      const observer = await call(t.observer);
      expect(observer.status, `observer ${path}`).toBe(403);
      expect(await observer.json()).toEqual({ error: 'observer-scope' });
      const admin = await call(t.credentials.admin);
      expect(admin.status, `admin ${path}`).toBe(404);
      const missing = await call(undefined);
      expect(missing.status, `unauth ${path}`).toBe(401);
      expect(await missing.json()).toEqual({ error: 'unauthorized' });
      const wrong = await call('wrong-token');
      expect(wrong.status, `wrong ${path}`).toBe(401);
    }
    // Actor still reaches the detail route.
    const ok = await t.post(
      '/memory/shadow-detail',
      JSON.stringify({ originalRef: `message-inbox:${t.messageId}` }),
      tokenA,
    );
    expect(ok.status).toBe(200);
  });

  test('POST /memory/shadow-detail resolves only the caller own authorised ref and validates strictly', async () => {
    const t = await shadowTown();
    const tokenA = t.credentials.residents[t.a]!;
    const tokenB = t.credentials.residents[t.b]!;
    const projectionA = buildAuthorizedFactProjection(t.runtime.state, t.runtime.manifest, t.a);
    const messageFact = projectionA.facts.find((fact) => fact.source.recordId === t.messageId);
    expect(messageFact).toBeDefined();
    const originalRef = messageFact!.originalRef;

    const ok = await t.post('/memory/shadow-detail', JSON.stringify({ originalRef }), tokenA);
    expect(ok.status).toBe(200);
    const okBody = (await ok.json()) as {
      detail: ReturnType<typeof lookupAuthorizedFactDetail>;
    };
    expect(okBody.detail).toEqual(
      lookupAuthorizedFactDetail({
        state: t.runtime.state,
        manifest: t.runtime.manifest,
        viewerId: t.a,
        originalRef,
      }),
    );
    expect(okBody.detail?.fact.viewerId).toBe(t.a);

    // The bystander cannot read the sender/recipient fact by naming its ref.
    const bystander = await t.post(
      '/memory/shadow-detail',
      JSON.stringify({ originalRef }),
      tokenB,
    );
    expect(bystander.status).toBe(200);
    expect(await bystander.json()).toEqual({ detail: null });

    // Unknown ref is not an error: the route returns null, never another viewer's fact.
    const unknown = await t.post(
      '/memory/shadow-detail',
      JSON.stringify({ originalRef: 'agreement:does-not-exist' }),
      tokenA,
    );
    expect(unknown.status).toBe(200);
    expect(await unknown.json()).toEqual({ detail: null });

    const bad = async (body: string, status: number, error?: string) => {
      const response = await t.post('/memory/shadow-detail', body, tokenA);
      expect(response.status, body.slice(0, 60)).toBe(status);
      const value = (await response.json()) as { error?: string };
      if (error !== undefined) expect(value.error, body.slice(0, 60)).toBe(error);
    };
    await bad('{', 400, 'invalid-json-body');
    await bad('[]', 400, 'expected-object');
    await bad('"hello"', 400, 'expected-object');
    await bad('null', 400, 'expected-object');
    await bad(JSON.stringify({ originalRef }), 200); // baseline sanity
    await bad(JSON.stringify({ originalRef, viewerId: t.b }), 400, 'unknown-request-field');
    await bad(JSON.stringify({ originalRef, actor: t.a }), 400, 'unknown-request-field');
    await bad(JSON.stringify({}), 400, 'invalid-original-ref');
    await bad(JSON.stringify({ originalRef: 12 }), 400, 'invalid-original-ref');
    await bad(JSON.stringify({ originalRef: '' }), 400, 'invalid-original-ref');
    await bad(JSON.stringify({ originalRef: '   ' }), 400, 'invalid-original-ref');
    await bad(JSON.stringify({ originalRef: 'x'.repeat(2_001) }), 400, 'invalid-original-ref');
    await bad(JSON.stringify({ originalRef: 'x'.repeat(70_000) }), 413, 'request-too-large');
  });

  test('fetch helpers round-trip the real routes and reject malformed projection/detail payloads', async () => {
    const t = await shadowTown();
    const tokenA = t.credentials.residents[t.a]!;
    const connection = { endpoint: t.server.url, token: tokenA };
    const projection = await fetchMemoryShadowProjection(connection);
    expect(projection).toEqual({
      version: MEMORY_SHADOW_VERSION,
      townId: t.manifest.simulationId,
      simTime: t.runtime.state.world.clock.now,
      revision: t.runtime.state.revision,
      projection: buildAuthorizedFactProjection(t.runtime.state, t.runtime.manifest, t.a),
      necessary: queryNecessaryFacts({
        state: t.runtime.state,
        manifest: t.runtime.manifest,
        viewerId: t.a,
        decisionType: '普通醒来',
      }),
    });
    const messageFact = projection.projection.facts.find(
      (fact) => fact.source.recordId === t.messageId,
    );
    const detail = await fetchMemoryShadowDetail(connection, messageFact!.originalRef);
    expect(detail).toEqual(
      lookupAuthorizedFactDetail({
        state: t.runtime.state,
        manifest: t.runtime.manifest,
        viewerId: t.a,
        originalRef: messageFact!.originalRef,
      }),
    );
    const missing = await fetchMemoryShadowDetail(connection, 'agreement:none');
    expect(missing).toBeNull();
    await expect(
      fetchMemoryShadowProjection({ endpoint: t.server.url, token: t.observer }),
    ).rejects.toThrow('town-http-403');
    await expect(
      fetchMemoryShadowDetail({ endpoint: t.server.url, token: tokenA }, ''),
    ).rejects.toThrow('town-http-400');

    // Tiny local server lets us feed malformed JSON payloads to the parser without touching a
    // running town.
    let projectionPayload: unknown = {};
    let detailPayload: unknown = { detail: null };
    const httpServer = createServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify(request.url === '/memory/shadow' ? projectionPayload : detailPayload),
      );
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    clean.push(
      () =>
        new Promise<void>((resolve) => {
          httpServer.close(() => resolve());
        }),
    );
    const port = (httpServer.address() as AddressInfo).port;
    const fake = { endpoint: `http://127.0.0.1:${port}`, token: 't' };
    const validProjection = shadowOf(projectionOf('r1', [factOf()]));

    projectionPayload = validProjection;
    expect(await fetchMemoryShadowProjection(fake)).toEqual(validProjection);

    for (const payload of [
      null,
      {},
      { ...validProjection, version: 'other' },
      { ...validProjection, townId: '' },
      { ...validProjection, simTime: 'later' },
      { ...validProjection, simTime: Number.NaN },
      { ...validProjection, revision: 7.5 },
      { ...validProjection, projection: null },
      { ...validProjection, projection: { ...validProjection.projection, version: 'other' } },
      { ...validProjection, projection: { ...validProjection.projection, viewerId: 4 } },
      { ...validProjection, projection: { ...validProjection.projection, facts: {} } },
      { ...validProjection, projection: { ...validProjection.projection, commitSequence: 8 } },
    ]) {
      projectionPayload = payload;
      await expect(fetchMemoryShadowProjection(fake)).rejects.toThrow(
        'invalid-memory-shadow-projection',
      );
    }

    detailPayload = { detail: null };
    expect(await fetchMemoryShadowDetail(fake, 'agreement:a1')).toBeNull();
    const validDetail = {
      access: 'full',
      fact: factOf(),
    };
    detailPayload = { detail: validDetail };
    expect(await fetchMemoryShadowDetail(fake, 'agreement:a1')).toEqual(validDetail);
    for (const payload of [
      null,
      {},
      { detail: 'full' },
      { detail: { access: 'other', fact: factOf() } },
      { detail: { access: 'full', fact: null } },
      { detail: { access: 'full', fact: { ...factOf(), viewerId: 3 } } },
      { detail: { access: 'full', fact: { ...factOf(), originalRef: '' } } },
    ]) {
      detailPayload = payload;
      await expect(fetchMemoryShadowDetail(fake, 'agreement:a1')).rejects.toThrow(
        'invalid-memory-shadow-detail',
      );
    }
  });
});

describe('prepareResidentMemoryGraph', () => {
  test('freezes one wake snapshot from the shadow response, ingests the memory log and life spine, and resolves detail scopes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'memarch-shadow-prep-'));
    clean.push(() => rmSync(dir, { recursive: true, force: true }));
    appendMemoryEvent(
      dir,
      episode(1, {
        at: 90_000,
        occurredAt: 90_000,
        learnedAt: 90_000,
        text: '在河堤散步，记得海棠花。',
        places: ['riverside'],
      }),
    );
    const scopedFact = factOf({
      factId: 'fact-scoped',
      source: {
        channel: 'agreement',
        recordKind: 'agreement',
        recordId: 'a2',
        originalRef: 'agreement:a2',
      },
      originalRef: 'agreement:a2',
      summary: '受限约定摘要山茶花',
      originalText: '受限约定原文紫藤花',
      permissionScope: { kind: 'information-space', id: 'space-1' },
    });
    const projection = projectionOf('r1', [factOf(), scopedFact]);
    const detailCalls: string[] = [];
    const prepared = await prepareResidentMemoryGraph({
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
      context: context({
        lifeSpine: [
          {
            seq: 1,
            occurredAt: 80_000,
            learnedAt: 80_000,
            text: '人生节点：学会修木桶。',
            eventId: 'evt-1',
            peerIds: ['r2'],
            category: 'skill',
          },
        ],
      }),
      memory: projectWorkingMemory([]),
      actorId: 'r1',
      turnId: 'turn-prep',
      directory: dir,
      loadShadowProjection: () => Promise.resolve(shadowOf(projection)),
      loadShadowDetail: (_connection, originalRef) => {
        detailCalls.push(originalRef);
        if (originalRef !== 'agreement:a2') return Promise.resolve(null);
        return Promise.resolve({ access: 'full' as const, fact: scopedFact });
      },
    });
    expect(prepared).toBeDefined();
    expect(prepared?.experienceGraph).toBe(true);
    expect(prepared?.wakeSnapshot).toEqual(
      wakeSnapshot({
        townId: 'town-shadow',
        simTime: 500_000,
        worldCommitSequence: 7,
        privateSequence: 1,
        policyVersion: 'resident-memory-v2',
        wakeId: 'turn-prep',
      }),
    );
    expect(detailCalls).toEqual(['agreement:a2']);

    const graph = prepared!.memoryGraph;
    const snapshot = prepared!.wakeSnapshot;
    const events = graph.query({ snapshot, lane: 'voluntary', terms: ['河堤'], limit: 10 });
    expect(events.items.some((item) => item.summary.includes('河堤散步'))).toBe(true);
    const life = graph.query({
      snapshot,
      lane: 'voluntary',
      sourceTypes: ['life-node'],
      limit: 10,
    });
    expect(life.items[0]?.lifeNode).toMatchObject({
      seq: 1,
      category: 'skill',
      peerIds: ['r2'],
      eventId: 'evt-1',
    });
    const facts = graph.query({ snapshot, lane: 'voluntary', terms: ['山茶花'], limit: 10 });
    expect(facts.items).toHaveLength(1);
    const candidate = facts.items[0]!;
    expect(
      prepared!.recallDetailLookup({
        candidate,
        lookupBasis: candidate.lookupBasis,
        snapshot,
      }),
    ).toEqual({ access: 'full', originalText: '受限约定原文紫藤花' });

    const open = graph.query({ snapshot, lane: 'voluntary', terms: ['金盏花'], limit: 10 })
      .items[0]!;
    expect(
      prepared!.recallDetailLookup({
        candidate: open,
        lookupBasis: open.lookupBasis,
        snapshot,
      }),
    ).toEqual({ access: 'full', originalText: '约定原文月桂叶' });
    // Non-fact lookups never ask the shadow detail route.
    expect(
      prepared!.recallDetailLookup({
        candidate: events.items[0]!,
        lookupBasis: events.items[0]!.lookupBasis,
        snapshot,
      }),
    ).toBeUndefined();
  });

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
        connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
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
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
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
      connection: { endpoint: 'http://127.0.0.1:1', token: 't' },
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
