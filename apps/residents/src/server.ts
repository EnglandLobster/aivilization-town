import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { OpenSocietyRuntime } from '@aivilization/worker';
import type { ResidentCredentials } from './credentials';
import { HttpRequestError, httpErrorBody, httpStatusOf } from './httpErrors';
import { answerResident } from './residentRoutes';

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    size += bytes.length;
    if (size > 65_536) throw new HttpRequestError(413, 'request-too-large');
    chunks.push(bytes);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpRequestError(400, 'invalid-json-body');
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('expected-object');
  return value as Record<string, unknown>;
}

/** The town to its residents, each by their own token, on this machine only. */
export async function startResidentServer(
  runtime: OpenSocietyRuntime,
  credentials: ResidentCredentials,
) {
  const handler: RequestListener = (request, response) => {
    const answer = (status: number, data: unknown) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      response.end(JSON.stringify(data));
    };
    const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1');
    void (async () => {
      const actor = credentials.actor(request.headers.authorization?.replace(/^Bearer /, '') ?? '');
      if (actor === undefined) {
        answer(401, { error: 'unauthorized' });
        return;
      }
      const value = request.method === 'POST' ? await body(request) : undefined;
      const data = answerResident(runtime, actor, pathname, value);
      if (data === undefined) answer(404, { error: 'not-found' });
      else answer(200, data);
    })().catch((error: unknown) => {
      const status = httpStatusOf(error);
      if (status >= 500)
        process.stderr.write(
          `${JSON.stringify({
            event: 'resident-server-error',
            method: request.method,
            path: pathname,
            error: error instanceof Error ? error.message : String(error),
          })}\n`,
        );
      if (response.headersSent) response.destroy();
      else answer(status, httpErrorBody(error, status));
    });
  };
  const server = createServer(handler);
  server.requestTimeout = 15_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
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
