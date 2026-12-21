import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { loadResidentCredentials } from './credentials';
import { startResidentServer } from './server';
import { SMALL_COUNTY_TEST_DEFINITION } from '@aivilization/worker/test-fixtures';

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const step of cleanup.splice(0).reverse()) await step();
});
async function setup(options: { readonly ownsScheduling?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'admin-observation-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(
    root,
    createOpenSocietyManifest({ definition: SMALL_COUNTY_TEST_DEFINITION, count: 2 }),
  );
  cleanup.push(() => runtime.close());
  const [a, b] = runtime.manifest.residents.map((resident) => resident.id) as [string, string];
  const credentials = loadResidentCredentials(root, [a, b]);
  const server = await startResidentServer(runtime, credentials, 0, options);
  cleanup.push(server.close);
  const get = (path: string, token = credentials.admin) =>
    fetch(server.url + path, { headers: { authorization: `Bearer ${token}` } });
  const post = (path: string, body: string, token: string) =>
    fetch(server.url + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body,
    });
  // A few commits to page through.
  runtime.beginTurn(a);
  for (let i = 0; i < 3; i++)
    expect(
      runtime.invoke(a, { name: 'world.observe', arguments: { view: 'self' }, requestId: `o${i}` })
        .ok,
    ).toBe(true);
  runtime.finishTurn(a, { summary: 'looked' });
  return { runtime, a, b, credentials, get, post };
}

test('health, summary, commit pages and one resident are read without scanning the journal from genesis', async () => {
  const t = await setup();
  const scan = vi.spyOn(t.runtime.journal, 'commits', 'get');
  const health = await t.get('/admin/health');
  expect(health.status).toBe(200);
  const total = t.runtime.journal.commitCount;
  expect(await health.json()).toMatchObject({ ok: true, commits: total, residents: 2 });

  const summary = (await (await t.get('/admin/summary')).json()) as {
    counts: Record<string, number>;
    residents: { id: string; displayName: string }[];
  };
  expect(summary.counts).toMatchObject({ commits: total, residents: 2, activeTurns: 0 });
  expect(summary.residents.map((r) => r.id)).toEqual([t.a, t.b]);

  // Default: the latest page; `from` and `limit` page through, bounded.
  const latest = (await (await t.get('/admin/commits?limit=2')).json()) as {
    from: number;
    nextFrom: number | null;
    previousFrom: number | null;
    commits: { sequence: number }[];
  };
  expect(latest.commits.map((c) => c.sequence)).toEqual([total - 1, total]);
  expect(latest).toMatchObject({ from: total - 1, nextFrom: null, previousFrom: total - 3 });
  const first = (await (await t.get('/admin/commits?from=1&limit=2')).json()) as {
    commits: { sequence: number; capability: string }[];
    nextFrom: number;
  };
  expect(first.commits.map((c) => c.sequence)).toEqual([1, 2]);
  expect(first.nextFrom).toBe(3);
  for (const bad of ['?limit=501', '?limit=0', '?from=abc', `?from=${total + 2}`, '?since=1'])
    expect((await t.get(`/admin/commits${bad}`)).status, bad).toBe(400);

  const person = await t.get(`/admin/residents/${t.a}`);
  expect(person.status).toBe(200);
  expect(await person.json()).toMatchObject({
    id: t.a,
    runtime: { actorId: t.a },
    experiences: { total: expect.any(Number) as number },
  });
  expect((await t.get('/admin/residents/nobody')).status).toBe(404);
  expect((await t.get('/admin/residents/%E0%A4%A')).status).toBe(400);
  expect(scan).not.toHaveBeenCalled();
});

test('administrator reads need the administrator credential', async () => {
  const t = await setup();
  for (const path of [
    '/admin/health',
    '/admin/summary',
    '/admin/commits',
    `/admin/residents/${t.a}`,
  ])
    expect((await t.get(path, t.credentials.residents[t.a])).status, path).toBe(403);
  expect((await t.get('/admin/summary', 'wrong')).status).toBe(401);
});

test('documents of a space are read a page at a time', async () => {
  const t = await setup();
  const spaces = Object.values(t.runtime.state.information.spaces);
  const space = spaces.find((s) =>
    Object.values(t.runtime.state.information.documents).some((d) => d.spaceId === s.id),
  );
  if (space !== undefined) {
    const page = (await (
      await t.get(`/admin/documents?spaceId=${encodeURIComponent(space.id)}&limit=1`)
    ).json()) as { items: unknown[]; total: number };
    expect(page.items.length).toBe(Math.min(1, page.total));
  }
  expect((await t.get('/admin/documents')).status).toBe(400);
  expect((await t.get('/admin/documents?spaceId=x&limit=201')).status).toBe(400);
});

test('the full report is refused while the runner has residents awake, and reused until the town changes', async () => {
  const t = await setup({ ownsScheduling: true });
  const first = await t.get('/admin/report');
  expect(first.status).toBe(200);
  const scan = vi.spyOn(t.runtime.journal, 'commits', 'get');
  expect((await t.get('/admin/report')).status).toBe(200);
  expect(scan).not.toHaveBeenCalled();
  t.runtime.beginTurn(t.b);
  const refused = await t.get('/admin/report');
  expect(refused.status).toBe(409);
  expect(await refused.json()).toMatchObject({ error: 'full-report-while-residents-run' });
  t.runtime.finishTurn(t.b, { summary: 'done' });
  expect((await t.get('/admin/report')).status).toBe(200);
  expect(scan).toHaveBeenCalledTimes(1);
});

test("a refused request is the caller's (4xx); a failure of the town itself is the server's (5xx)", async () => {
  const t = await setup();
  const token = t.credentials.residents[t.b]!;
  t.runtime.beginTurn(t.b);
  const invoke = (requestId: string) =>
    t.post(
      '/invoke',
      JSON.stringify({ name: 'world.observe', arguments: { view: 'self' }, requestId }),
      token,
    );
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  const failWith = (error: unknown) =>
    vi.spyOn(t.runtime, 'invoke').mockImplementationOnce(() => {
      throw error;
    });

  failWith(
    Object.assign(new Error('ENOSPC: no space left on device, write'), {
      code: 'ENOSPC',
      syscall: 'write',
      errno: -28,
    }),
  );
  const full = await invoke('full');
  expect(full.status).toBe(500);
  expect(await full.json()).toEqual({ error: 'server-error', code: 'ENOSPC' });

  failWith(new Error('journal-closed'));
  const closed = await invoke('closed');
  expect(closed.status).toBe(500);
  expect(await closed.json()).toEqual({ error: 'server-error', code: 'journal-closed' });

  failWith(new TypeError("Cannot read properties of undefined (reading 'x')"));
  const bug = await invoke('bug');
  expect(bug.status).toBe(500);
  expect(await bug.json()).toEqual({ error: 'server-error' });
  expect(stderr).toHaveBeenCalledTimes(3);

  failWith(new Error('no-active-turn'));
  const refusal = await invoke('refusal');
  expect(refusal.status).toBe(400);
  expect(await refusal.json()).toEqual({ error: 'no-active-turn' });

  const malformed = await t.post('/invoke', '{"name":', token);
  expect(malformed.status).toBe(400);
  expect(await malformed.json()).toEqual({ error: 'invalid-json-body' });
  const unknown = await t.post('/invoke', JSON.stringify({ actorId: t.a }), token);
  expect(unknown.status).toBe(400);
  const huge = await t.post('/invoke', JSON.stringify({ text: 'x'.repeat(70_000) }), token);
  expect(huge.status).toBe(413);
  expect((await invoke('ok')).status).toBe(200);
});
