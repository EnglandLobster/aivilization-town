import { existsSync, readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { createServer, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { countyMembers } from '@aivilization/worker/observation';
import { civilizationReader, OBSERVER_PREFIX, ObserverRequestError, readObserver } from './routes';

export type ObserverAsset = {
  readonly path: string;
  readonly contentType: string;
  readonly body: string | Uint8Array;
  readonly cacheControl: string;
};

const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'";

export const MODELS_PREFIX = '/models/';
const MODEL_TYPES: Readonly<Record<string, string>> = {
  glb: 'model/gltf-binary',
  json: 'application/json',
  jpg: 'image/jpeg',
  png: 'image/png',
};
/** A file of the model directory by its address: plain names only, so no path leaves the directory. */
function modelFile(root: string, pathname: string) {
  const name = pathname.slice(MODELS_PREFIX.length);
  const match =
    /^(?:catalog|(?:models|textures)\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*)\.(glb|json|jpg|png)$/u.exec(
      name,
    );
  const file = match && join(root, name);
  return file && existsSync(file) ? { file, type: MODEL_TYPES[match[1]!]! } : undefined;
}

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
  /** Where the viewer's 3D models lie (`catalog.json`, `models/`, `textures/`). They tell nothing of a town. */
  readonly models?: string;
}) {
  if (options.token === '') throw new Error('observer-token-required');
  if (!existsSync(join(options.root, 'civilization.json')))
    throw new Error('observer-root-is-no-civilization');
  const reader = civilizationReader(options.root, options.keyframeEveryCommits);
  const assets = new Map(options.assets.map((asset) => [asset.path, asset]));
  // Whoever wants to restart the viewer can see in its log whether somebody is looking.
  let said = 0;
  const sayAsked = () => {
    if (Date.now() - said < 60_000) return;
    said = Date.now();
    process.stdout.write(`${JSON.stringify({ event: 'observer-asked' })}\n`);
  };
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
      if (options.models !== undefined && url.pathname.startsWith(MODELS_PREFIX)) {
        const found = modelFile(options.models, url.pathname);
        if (found === undefined) {
          respond(response, 404, { error: 'not-found' });
          return;
        }
        response.writeHead(200, {
          'content-type': found.type,
          // The workshop may deliver a better one under the same name at any time.
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
        });
        response.end(readFileSync(found.file));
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
      sayAsked();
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
  // Each town is read before anybody asks for it, one at a time so that others are answered between.
  const waiting: string[] = [...countyMembers];
  const readNext = () => {
    const town = waiting.shift();
    if (!server.listening) return;
    if (town === undefined) {
      process.stdout.write(`${JSON.stringify({ event: 'observer-ready' })}\n`);
      return;
    }
    try {
      readObserver(reader, new URL(`${OBSERVER_PREFIX}atlas?town=${town}`, 'http://127.0.0.1'));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `${JSON.stringify({ event: 'observer-read-ahead', town, error: reason })}\n`,
      );
    }
    setTimeout(readNext, 100).unref();
  };
  setTimeout(readNext, 100).unref();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
  };
}
