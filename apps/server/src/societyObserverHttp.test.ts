import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { parseSocietyObservationDocument } from '@aivilization/observability';
import { startObserverServer } from '@aivilization/residents';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  serializableWorldPolicy,
} from '@aivilization/worker';

const clean: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of clean.reverse()) await close();
  clean.length = 0;
});

test('society-observe serves the full contract-valid document over HTTP from a deterministic town', async () => {
  const root = mkdtempSync(join(tmpdir(), 'society-observe-http-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    count: 3,
    seed: 'society-observe-http-v1',
    continuity: true,
    messagePacing: true,
    wakeGrid: true,
  });
  const [a, b] = base.residents.map((resident) => resident.id) as [string, string];
  const manifest = {
    ...base,
    worldPolicies: serializableWorldPolicy(base.seed, base.initialWorld, base.rhythm),
  };
  const runtime = new OpenSocietyRuntime(root, manifest, { snapshotBytes: 1 });
  clean.push(() => runtime.close());
  runtime.beginTurn(a);
  const sent = runtime.invoke(a, {
    name: 'messages.send',
    arguments: { recipientId: b, content: '傍晚在广场见。' },
    requestId: 's-1',
  });
  runtime.finishTurn(a, { summary: 'observer http' });
  assert.equal(sent.ok, true, sent.error);
  runtime.advanceTime(3_600_000, 's-2');
  runtime.advanceTime(3_600_000, 's-3');
  const token = 'server-test-observer-token';
  const server = await startObserverServer({ root, token, keyframeEveryCommits: 2 });
  clean.push(() => server.close());
  const auth = { Authorization: `Bearer ${token}` };
  const response = await fetch(`${server.url}/observer/v1/document`, { headers: auth });
  expect(response.status).toBe(200);
  const document = (await response.json()) as unknown;
  expect(() => parseSocietyObservationDocument(document)).not.toThrow();
  const parsed = parseSocietyObservationDocument(document);
  expect(parsed.meta.seed).toBe('society-observe-http-v1');
  expect(parsed.meta.evidence).toBe('replay');
  expect(parsed.overview.population.residents).toBe(3);
  expect(parsed.residents).toHaveLength(3);
  const quotes = parsed.residents.flatMap((card) => card.day.quotes);
  expect(quotes.some((quote) => quote.text === '傍晚在广场见。')).toBe(true);
  expect(parsed.meta.timeline?.commits).toBe(parsed.meta.revision);
  for (const path of [
    '/observer/v1/health',
    '/observer/v1/timeline',
    '/observer/v1/frame?commit=1',
    '/observer/v1/document',
    '/observer/v1/observation?mode=replay',
    '/observer/v1/overview?at=' + parsed.meta.simulationTime,
    '/observer/v1/places',
    '/observer/v1/money-flow',
    '/observer/v1/brains',
    '/observer/v1/residents',
    `/observer/v1/residents/${a}`,
  ])
    expect((await fetch(server.url + path, { headers: auth })).status, path).toBe(200);
});
