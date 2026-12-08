import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  createOpenSocietyManifest,
  OpenSocietyRuntime,
  residentIds,
  serializableWorldPolicy,
} from '@aivilization/worker';
import { loadResidentCredentials } from '../credentials';
import { startResidentServer } from '../server';
import { OBSERVER_ROUTES, OBSERVER_WRITE_METHODS, startObserverServer } from './index';

const HOUR = 3_600_000;
const clean: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of clean.reverse()) await close();
  clean.length = 0;
});

function foundedTown() {
  const root = mkdtempSync(join(tmpdir(), 'observer-http-'));
  clean.push(() => rmSync(root, { recursive: true, force: true }));
  const base = createOpenSocietyManifest({
    count: 3,
    seed: 'observer-http-v1',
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
  const call = (actor: string, name: string, args: Record<string, unknown>, ordinal: number) => {
    runtime.beginTurn(actor);
    const result = runtime.invoke(actor, {
      name,
      arguments: args,
      requestId: `h-${ordinal}`,
    });
    runtime.finishTurn(actor, { summary: 'observer http test' });
    assert.equal(result.ok, true, `${name}: ${result.error}`);
  };
  call(a, 'messages.send', { recipientId: b, content: '傍晚在广场见。' }, 1);
  runtime.advanceTime(5 * 60_000, 'h-2');
  runtime.advanceTime(HOUR, 'h-3');
  return { root, runtime, a, b };
}

function hashTree(root: string): string {
  const hash = createHash('sha256');
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    )) {
      const path = join(dir, entry.name);
      hash.update(`${relative(root, path)}\0`);
      if (entry.isDirectory()) walk(path);
      else hash.update(readFileSync(path));
    }
  };
  walk(root);
  return hash.digest('hex');
}

function bearer(token: string) {
  return { Authorization: `Bearer ${token}` };
}

describe('observer credentials and routes', () => {
  test('the route table is GET-only and has no write, admin, invoke or partition path', () => {
    expect(OBSERVER_ROUTES.length).toBeGreaterThan(0);
    for (const route of OBSERVER_ROUTES) {
      expect(route.method).toBe('GET');
      expect(route.path.startsWith('/observer/v1/')).toBe(true);
      expect(route.path.startsWith('/admin')).toBe(false);
      expect(route.path.startsWith('/partition')).toBe(false);
      expect(route.path).not.toBe('/invoke');
    }
    expect(OBSERVER_WRITE_METHODS).toEqual(['POST', 'PUT', 'PATCH', 'DELETE']);
  });

  test('three credentials are mutually refused and every write verb is rejected', async () => {
    const { root, runtime, a, b } = foundedTown();
    const credentials = loadResidentCredentials(root, residentIds(runtime.state));
    const observerToken = credentials.ensureObserver();
    const server = await startResidentServer(runtime, credentials, 0);
    clean.push(() => server.close());
    const get = (path: string, token?: string) =>
      fetch(server.url + path, { headers: token === undefined ? {} : bearer(token) });

    expect((await get('/observer/v1/health', observerToken)).status).toBe(200);
    const documentResponse = await get('/observer/v1/document', observerToken);
    expect(documentResponse.status).toBe(200);
    const document = (await documentResponse.json()) as { residents?: unknown };
    expect(Array.isArray(document.residents)).toBe(true);

    // The observer token reaches no other surface.
    for (const path of ['/admin/health', '/admin/summary', '/invoke', '/partition/identity'])
      expect((await get(path, observerToken)).status, path).toBe(403);
    // Admin and resident tokens reach no observer route.
    expect((await get('/observer/v1/document', credentials.admin)).status).toBe(403);
    expect((await get('/observer/v1/document', credentials.residents[a])).status).toBe(403);
    expect((await get('/observer/v1/document', credentials.residents[b])).status).toBe(403);
    // A resident still cannot reach admin; an unauthenticated observer read is 401.
    expect((await get('/admin/health', credentials.residents[a])).status).toBe(403);
    expect((await get('/observer/v1/document')).status).toBe(401);
    expect((await get('/observer/v1/document?commit=9999', observerToken)).status).toBe(400);
    expect((await get(`/observer/v1/resident/${a}`, observerToken)).status).toBe(200);

    // Every observer route rejects every write verb before authentication even matters.
    for (const route of OBSERVER_ROUTES) {
      const path = route.path.replace(':residentId', a);
      for (const method of OBSERVER_WRITE_METHODS) {
        const response = await fetch(server.url + path, {
          method,
          headers: bearer(observerToken),
        });
        expect(response.status, `${method} ${path}`).toBe(405);
      }
      expect((await get(path, observerToken)).status, `GET ${path}`).toBe(200);
    }
  });

  test('the standalone observer server prints one token and leaves the town bytes untouched', async () => {
    const { root, runtime, a } = foundedTown();
    const credentials = loadResidentCredentials(root, residentIds(runtime.state));
    credentials.ensureObserver();
    const before = hashTree(root);
    const server = await startObserverServer({
      root,
      token: 'one-time-observer-token',
      keyframeEveryCommits: 2,
    });
    clean.push(() => server.close());
    expect((await fetch(`${server.url}/observer/v1/document`)).status).toBe(401);
    expect(
      (
        await fetch(`${server.url}/observer/v1/document`, {
          headers: bearer('one-time-observer-token'),
        })
      ).status,
    ).toBe(200);
    const response = await fetch(`${server.url}/observer/v1/residents/${a}`, {
      headers: bearer('one-time-observer-token'),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      resident: { residentId: string; day: { quotes: { text: string }[] } };
    };
    expect(body.resident.residentId).toBe(a);
    expect(body.resident.day.quotes.some((quote) => quote.text === '傍晚在广场见。')).toBe(true);
    expect((await fetch(`${server.url}/ui/society`)).status).toBe(200);
    expect(hashTree(root)).toBe(before);
  });
});
