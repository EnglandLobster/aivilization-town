import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { createTownWebAssets } from '@aivilization/web';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  residentIds,
  townV2LifeFeatures,
} from '@aivilization/worker';
import { readObservationFacts } from '@aivilization/worker/observation';
import {
  loadResidentCredentials,
  startResidentServer,
  startObserverServer,
} from '@aivilization/residents';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const HOUR = 3_600_000;
const clean: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of clean.reverse()) await close();
  clean.length = 0;
});

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

/** A deterministic digest of every file's relative path and bytes under one directory. */
function directoryDigest(root: string): string {
  const hash = createHash('sha256');
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else if (statSync(path).isFile()) hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

/**
 * A deterministic golden-like town: one outside purchase, enough simulated time for passive
 * residential upkeep (the boundary flow that used to be unattributed), and one recorded wake trace
 * so the brain layer has real operations metadata.
 */
function goldenTown() {
  const root = mkdtempSync(join(tmpdir(), 'society-observe-e2e-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const manifest = createOpenSocietyManifest({
    definition: SMALL_COUNTY_TEST_DEFINITION,
    count: 3,
    seed: 'society-observe-e2e-v1',
    simulationId: 'society-observe-e2e-v1',
    continuity: true,
    ...townV2LifeFeatures(1),
    elapsedRest: true,
    messagePacing: true,
    wakeGrid: true,
    publicRegistries: true,
    marketStreet: true,
    vitality: true,
    publicGovernance: true,
  });
  const runtime = new OpenSocietyRuntime(root, manifest);
  clean.push(() => runtime.close());
  const ids = residentIds(runtime.state);
  const [speaker, friend] = ids as [string, string];
  let ordinal = 0;
  const call = (actor: string, name: string, args: Record<string, unknown> = {}) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `e2e-${++ordinal}`,
    });
    runtime.finishTurn(actor, { summary: 'society observe e2e' });
    assert.equal(result.ok, true, `${name}: ${result.error}`);
  };
  const commodity = Object.values(runtime.state.world.marketPools)[0]?.commodity;
  if (commodity !== undefined)
    call(friend, 'world.import', { commodityName: commodity, quantity: 1 });
  call(speaker, 'messages.send', { recipientId: friend, content: '广场见。' });
  runtime.advanceTime(12 * HOUR, 'e2e-advance');
  return { root, runtime, ids, speaker, friend };
}

/** Write one real driver trace for a committed turn, so the brain layer is measured, not empty. */
function writeTrace(root: string): void {
  const records = readFileSync(join(root, 'journal.jsonl'), 'utf8').split('\n').filter(Boolean);
  for (const line of records) {
    const commit = JSON.parse(line) as {
      turns?: { id: string; actorId: string; startedAt?: number }[];
    };
    const turn = commit.turns?.[0];
    if (turn === undefined || turn.startedAt === undefined) continue;
    const directory = join(root, 'agent', turn.actorId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, `${turn.id}.json`),
      JSON.stringify({
        actorId: turn.actorId,
        turnId: turn.id,
        model: 'scripted-e2e-model',
        driver: 'scripted-e2e-driver',
        messages: [],
        usage: { completions: 1, promptTokens: 10, completionTokens: 5, cachedPromptTokens: 2 },
      }),
    );
    return;
  }
  throw new Error('no-committed-turn-for-trace');
}

describe('society observe end to end', () => {
  test('serves the built microscope page and a real five-sector replay document', async () => {
    const town = goldenTown();
    writeTrace(town.root);
    // The observer's ACL must know the whole journal vocabulary; a hidden gap is a failure.
    const facts = readObservationFacts(town.root);
    expect(facts.stream.untranslated.total).toBe(0);
    const credentials = loadResidentCredentials(town.root, residentIds(town.runtime.state));
    const observerToken = credentials.ensureObserver();

    // Offline society-observe: the built front-end and one-time observer token.
    const offline = await startObserverServer({
      root: town.root,
      token: 'offline-e2e-token',
      assets: createTownWebAssets(),
    });
    clean.push(() => offline.close());
    // From here on every request is a read: the page, its assets and the observer documents.
    const beforeOffline = directoryDigest(town.root);
    const page = await fetch(`${offline.url}/ui/society`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    const html = await page.text();
    expect(html).toContain('id="root"');
    expect(html).toMatch(/\/ui\/assets\/[^"]+\.js/);

    const assetPath = html.match(/\/ui\/assets\/[^"]+\.js/)?.[0];
    expect(assetPath).toBeDefined();
    const asset = await fetch(offline.url + assetPath);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(await asset.text()).not.toContain('eval(');

    const replayResponse = await fetch(`${offline.url}/observer/v1/observation?mode=replay`, {
      headers: bearer('offline-e2e-token'),
    });
    expect(replayResponse.status).toBe(200);
    const replay = parseSocietyObservationDocument(await replayResponse.json());
    expect(replay.meta.mode).toBe('replay');
    expect(replay.meta.evidence).toBe('replay');
    expect(replay.frames.length).toBeGreaterThan(0);
    expect(replay.moneyFlow.conservation.reconciled).toBe(true);
    expect(
      replay.moneyFlow.flows.some((flow) => flow.from === 'outside' || flow.to === 'outside'),
    ).toBe(true);
    expect(replay.moneyFlow.sectors.map((sector) => sector.sector)).toEqual([
      'household',
      'enterprise',
      'treasury',
      'bank',
      'outside',
    ]);
    expect(replay.brains.available).toBe(true);
    expect(replay.brains.wakes.total).toBeGreaterThan(0);
    expect(replay.residents).toHaveLength(3);
    const pinned = '/observer/v1/atlas?commit=0&resident=' + encodeURIComponent(town.speaker);
    const founding = await fetch(offline.url + pinned, { headers: bearer('offline-e2e-token') });
    expect(await founding.json()).toMatchObject({
      schema: 'town-atlas-v1',
      commit: 0,
      resident: { day: { quotes: [] } },
    });
    expect(directoryDigest(town.root)).toBe(beforeOffline);

    // The live listener: the same route through the resident server and its credential separation.
    const server = await startResidentServer(town.runtime, credentials, 0, {
      webAssets: createTownWebAssets(),
    });
    clean.push(() => server.close());
    const beforeLive = directoryDigest(town.root);
    const get = (path: string, token?: string) =>
      fetch(server.url + path, { headers: token === undefined ? {} : bearer(token) });
    expect((await get(pinned)).status).toBe(401);
    expect((await get(pinned, credentials.admin)).status).toBe(403);
    const atlas = await get(
      '/observer/v1/atlas?resident=' + encodeURIComponent(town.speaker),
      observerToken,
    );
    expect(await atlas.json()).toMatchObject({
      resident: { day: { quotes: [] } },
      activityDay: { schema: 'atlas-day-v1', subject: { resident: town.speaker } },
    });
    expect((await get(pinned, observerToken)).status).toBe(200);
    const livePage = await get('/ui/society');
    expect(livePage.status).toBe(200);
    expect(livePage.headers.get('content-security-policy')).toContain("script-src 'self'");
    const liveHtml = await livePage.text();
    expect(liveHtml).toContain('id="root"');
    const liveAssetPath = liveHtml.match(/\/ui\/assets\/[^"]+\.js/)?.[0];
    expect(liveAssetPath).toBeDefined();
    expect((await get(liveAssetPath!)).status).toBe(200);
    expect((await get('/ui/society/')).status).toBe(200);
    expect((await get('/observer/v1/observation?mode=live', observerToken)).status).toBe(200);
    expect((await get('/observer/v1/observation?mode=live')).status).toBe(401);
    expect((await get('/observer/v1/observation?mode=live', credentials.admin)).status).toBe(403);
    expect(
      (await get('/observer/v1/observation?mode=live', credentials.residents[town.speaker])).status,
    ).toBe(403);
    for (const path of ['/admin/health', '/invoke', '/partition/identity'])
      expect((await get(path, observerToken)).status, path).toBe(403);
    const post = await fetch(`${server.url}/observer/v1/observation?mode=live`, {
      method: 'POST',
      headers: bearer(observerToken),
    });
    expect(post.status).toBe(405);
    const postPage = await fetch(`${server.url}/ui/society`, { method: 'POST' });
    expect(postPage.status).toBe(405);
    const live = parseSocietyObservationDocument(
      await (await get('/observer/v1/observation?mode=live', observerToken)).json(),
    );
    expect(live.meta.mode).toBe('live');
    expect(live.moneyFlow.conservation.reconciled).toBe(true);
    expect(live.brains.available).toBe(true);
    // The full read-only pass (page, assets, replay/live documents, rejected writes) leaves the
    // town directory byte-identical.
    expect(directoryDigest(town.root)).toBe(beforeLive);
  }, 120_000);
});
