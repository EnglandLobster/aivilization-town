import { existsSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { civilizationReader, OBSERVER_PREFIX, ObserverRequestError, readObserver } from './routes';

export type ObserverAsset = {
  readonly path: string;
  readonly contentType: string;
  readonly body: string | Uint8Array;
  readonly cacheControl: string;
};

const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'";

function equal(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function respond(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}

/**
 * The viewer and what it reads, from one listener on this machine only. It opens the civilization's
 * directory for reading: no lock, nothing written, whether the towns run or have stopped.
 */
export async function startObserverServer(options: {
  /** The civilization's directory (`civilization.json`, `towns/`). */
  readonly root: string;
  /** The one bearer token accepted. */
  readonly token: string;
  readonly port?: number;
  readonly keyframeEveryCommits?: number;
  readonly assets: readonly ObserverAsset[];
}) {
  if (options.token === '') throw new Error('observer-token-required');
  if (!existsSync(join(options.root, 'civilization.json')))
    throw new Error('observer-root-is-no-civilization');
  const reader = civilizationReader(options.root, options.keyframeEveryCommits);
  const assets = new Map(options.assets.map((asset) => [asset.path, asset]));
  const server = createServer((request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method !== 'GET') {
        respond(response, 405, { error: 'observer-read-only', allowed: ['GET'] });
        return;
      }
      const asset = assets.get(url.pathname);
      if (asset !== undefined) {
        response.writeHead(200, {
          'content-type': asset.contentType,
          'cache-control': asset.cacheControl,
          'x-content-type-options': 'nosniff',
          'content-security-policy': PAGE_CSP,
        });
        response.end(asset.body);
        return;
      }
      if (!url.pathname.startsWith(OBSERVER_PREFIX)) {
        respond(response, 404, { error: 'not-found' });
        return;
      }
      const bearer = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
      if (!equal(bearer, options.token)) {
        respond(response, 401, { error: 'observer-unauthorized' });
        return;
      }
      respond(response, 200, readObserver(reader, url));
    } catch (error) {
      if (error instanceof ObserverRequestError) {
        respond(response, error.status, { error: error.message });
        return;
      }
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `${JSON.stringify({ event: 'observer-server-error', error: reason })}\n`,
      );
      if (response.headersSent) response.destroy();
      else respond(response, 500, { error: 'observer-read-failed' });
    }
  });
  server.requestTimeout = 15_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('invalid-listen-address');
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
  };
}
