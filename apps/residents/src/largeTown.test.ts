import { afterEach, expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTownManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { startResidentServer } from './server';
import { loadResidentCredentials } from './credentials';
const cleanup: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  for (const f of cleanup.reverse()) await f();
  cleanup.length = 0;
});
test('a 300-resident town gets distinct credentials and serves observer, admin and resident reads', async () => {
  const root = mkdtempSync(join(tmpdir(), 'large-town-'));
  cleanup.push(() => rmSync(root, { recursive: true, force: true }));
  const runtime = new OpenSocietyRuntime(root, createTownManifest({ count: 300 }));
  cleanup.push(() => runtime.close());
  const ids = runtime.manifest.residents.map((r) => r.id);
  const credentials = loadResidentCredentials(root, ids);
  expect(new Set(Object.values(credentials.residents)).size).toBe(300);
  expect(loadResidentCredentials(root, ids)).toEqual(credentials);
  const server = await startResidentServer(runtime, credentials, 0);
  cleanup.push(() => server.close());
  const get = (path: string, token: string) =>
    fetch(server.url + path, { headers: { Authorization: 'Bearer ' + token } });
  expect((await fetch(server.url + '/')).status).toBe(200);
  for (const path of [
    '/admin/health',
    '/admin/summary',
    '/admin/commits',
    `/admin/residents/${ids[0]!}`,
    '/admin/report',
    '/admin/resources',
    '/admin/resources?section=stocks',
  ])
    expect((await get(path, credentials.admin)).status, path).toBe(200);
  const last = ids.at(-1)!;
  const context = await get('/context', credentials.residents[last]!);
  expect(context.status).toBe(200);
  expect((await context.text()).length).toBeLessThan(16_000);
});
