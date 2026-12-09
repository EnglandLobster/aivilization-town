import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { createOpenSocietyManifest, OpenSocietyRuntime } from '@aivilization/worker';
import { startObserverServer } from './server';

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function town() {
  const root = mkdtempSync(join(tmpdir(), 'observer-routes-'));
  roots.push(root);
  const runtime = new OpenSocietyRuntime(
    root,
    createOpenSocietyManifest({ count: 1, seed: 'observer-routes', continuity: true }),
  );
  return { root, runtime };
}

describe('standalone observer adapter edge paths', () => {
  test('serves the fallback page and rejects unknown assets and writes', async () => {
    const { root, runtime } = town();
    const server = await startObserverServer({ root, token: 'routes-token' });
    try {
      const page = await fetch(`${server.url}/ui/society`);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain('前端静态入口尚未构建');
      expect((await fetch(`${server.url}/ui/society/`)).status).toBe(200);
      expect((await fetch(`${server.url}/ui/society`, { method: 'POST' })).status).toBe(405);
      expect((await fetch(`${server.url}/ui/missing.js`)).status).toBe(404);
      expect((await fetch(`${server.url}/observer/v1/document`)).status).toBe(401);
      expect(
        (
          await fetch(`${server.url}/observer/v1/document`, {
            headers: { Authorization: 'Bearer routes-token' },
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await fetch(`${server.url}/observer/v1/observation?mode=nope`, {
            headers: { Authorization: 'Bearer routes-token' },
          })
        ).status,
      ).toBe(400);
      expect((await fetch(`${server.url}/not-found`)).status).toBe(404);
      await expect(startObserverServer({ root, token: '' })).rejects.toThrow(
        'observer-token-required',
      );
      await expect(
        startObserverServer({ root, token: 't', keyframeEveryCommits: 0 }),
      ).rejects.toThrow('invalid-observer-keyframe-interval');
    } finally {
      await server.close();
      runtime.close();
    }
  });

  test('an injected asset map serves the index alias and its same-origin assets', async () => {
    const { root, runtime } = town();
    const server = await startObserverServer({
      root,
      token: 'assets-token',
      assets: [
        { path: '/ui/', contentType: 'text/html; charset=utf-8', body: '<main>assets</main>' },
        {
          path: '/ui/app.js',
          contentType: 'text/javascript; charset=utf-8',
          body: 'export {};',
        },
      ],
    });
    try {
      expect(await (await fetch(`${server.url}/ui/society`)).text()).toContain('assets');
      expect((await fetch(`${server.url}/ui/app.js`)).headers.get('content-type')).toContain(
        'javascript',
      );
      expect((await fetch(`${server.url}/ui/app.js`, { method: 'POST' })).status).toBe(405);
    } finally {
      await server.close();
      runtime.close();
    }
  });
});
