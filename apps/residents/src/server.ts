import { readAdminResources, AdminResourceQueryError } from './adminResources';
import {
  AdminQueryError,
  activeTurns,
  adminCommits,
  adminDocuments,
  adminHealth,
  adminResident,
  adminSummary,
} from './adminObservation';
import { HttpRequestError, httpErrorBody, httpStatusOf } from './httpErrors';
import { createServer as createHttpsServer } from 'node:https';
import { resolveResidentListener, type ResidentListenerOptions } from './residentListener';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
  type RequestListener,
} from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  buildAuthorizedFactProjection,
  lookupAuthorizedFactDetail,
  queryNecessaryFacts,
  readSocietyCommitPage,
  type OpenSocietyRuntime,
} from '@aivilization/worker';
import { NECESSARY_DECISION_CATEGORIES, type NecessaryDecisionType } from '@aivilization/memory';
import type { ResidentCredentials } from './credentials';
import { OBSERVER_HTML, OBSERVER_JS } from './observer';
import { OBSERVER_HTML_CSP, type ObserverAsset } from './observer/server';
import { observerProviders } from './observer/providers';
import { isObserverPath, ObserverRequestError, serveObserverRequest } from './observer/routes';
import {
  createLiveObserver,
  type BrainLayerProvider,
  type MoneyFlowProvider,
  type TownObserver,
} from './observer/live';
import { residentReport } from './report';

export function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new Error('expected-object');
  return value as Record<string, unknown>;
}
export function string(value: unknown): string {
  if (typeof value !== 'string') throw new Error('expected-string');
  return value;
}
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
  return record(value);
}
function equal(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
function respond(response: ServerResponse, status: number, data: unknown) {
  response.writeHead(status, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  response.end(JSON.stringify(data));
}
export async function startResidentServer(
  runtime: OpenSocietyRuntime,
  credentials: ResidentCredentials,
  port = 0,
  options: ResidentListenerOptions & {
    readonly ownsScheduling?: boolean;
    /**
     * Track C integration: its money-flow and brain-layer read modules. Absent, the observer
     * document carries the honest fallback; wiring them is one assignment at this composition
     * point.
     */
    readonly observerProviders?: {
      readonly moneyFlowProvider?: MoneyFlowProvider;
      readonly brainLayerProvider?: BrainLayerProvider;
    };
    /** The built `apps/web` assets, when a composition root has them. */
    readonly webAssets?: readonly ObserverAsset[];
  } = {},
) {
  const listener = resolveResidentListener(options);
  let observation: TownObserver | undefined;
  const observerProvidersUsed =
    options.observerProviders?.moneyFlowProvider === undefined ||
    options.observerProviders.brainLayerProvider === undefined
      ? await observerProviders(runtime.journal.rootDir)
      : undefined;
  const moneyFlowProvider =
    options.observerProviders?.moneyFlowProvider ?? observerProvidersUsed?.moneyFlowProvider;
  const brainLayerProvider =
    options.observerProviders?.brainLayerProvider ?? observerProvidersUsed?.brainLayerProvider;
  const brainCostProvider = observerProvidersUsed?.brainCostProvider;
  const observerOf = () =>
    (observation ??= createLiveObserver({
      root: runtime.journal.rootDir,
      ...(moneyFlowProvider === undefined ? {} : { moneyFlowProvider }),
      ...(brainLayerProvider === undefined ? {} : { brainLayerProvider }),
      ...(brainCostProvider === undefined ? {} : { brainCostProvider }),
    }));
  let report: { readonly revision: number; readonly value: unknown } | undefined;
  const webAssets = new Map<string, ObserverAsset>();
  for (const asset of options.webAssets ?? []) webAssets.set(asset.path, asset);
  const indexAsset =
    webAssets.get('/ui/society') ??
    webAssets.get('/ui/society/') ??
    webAssets.get('/ui/') ??
    webAssets.get('/ui');
  if (indexAsset !== undefined) {
    webAssets.set('/ui/society', indexAsset);
    webAssets.set('/ui/society/', indexAsset);
  }
  const handler: RequestListener = (request, response) => {
    void (async () => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/observer.js')) {
        response.writeHead(200, {
          'content-type':
            url.pathname === '/' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8',
          'content-security-policy':
            "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        response.end(url.pathname === '/' ? OBSERVER_HTML : OBSERVER_JS);
        return;
      }
      // The built microscope is public static content, served before the credential scope check.
      // It is not a write route and carries the offline observer's strict CSP.
      if (url.pathname === '/ui' || url.pathname.startsWith('/ui/')) {
        if (request.method !== 'GET') {
          respond(response, 405, { error: 'observer-read-only', allowed: ['GET'] });
          return;
        }
        const asset = webAssets.get(url.pathname);
        if (asset === undefined) {
          respond(response, 404, { error: 'not-found' });
          return;
        }
        response.writeHead(200, {
          'content-type': asset.contentType,
          'cache-control': asset.cacheControl ?? 'no-store',
          'x-content-type-options': 'nosniff',
          'content-security-policy': OBSERVER_HTML_CSP,
        });
        response.end(asset.body);
        return;
      }
      const bearer = request.headers.authorization?.replace(/^Bearer /, '') ?? '';
      const admin = equal(bearer, credentials.admin);
      const actor = credentials.actor(bearer);
      const observer = credentials.observer !== undefined && equal(bearer, credentials.observer);
      if (isObserverPath(url.pathname)) {
        if (!observer) {
          respond(response, admin || actor !== undefined ? 403 : 401, {
            error: admin || actor !== undefined ? 'observer-required' : 'unauthorized',
          });
          return;
        }
        try {
          serveObserverRequest({
            observer: observerOf(),
            method: request.method ?? 'GET',
            url,
            respond: (status, value) => respond(response, status, value),
          });
        } catch (error) {
          if (error instanceof ObserverRequestError) {
            respond(response, error.status, { error: error.message });
            return;
          }
          throw error;
        }
        return;
      }
      if (observer) {
        respond(response, 403, { error: 'observer-scope' });
        return;
      }
      if (!admin && actor === undefined) {
        respond(response, 401, { error: 'unauthorized' });
        return;
      }
      if (url.pathname.startsWith('/admin/')) {
        if (!admin) {
          respond(response, 403, { error: 'admin-required' });
          return;
        }
        // Complete private facts are infrastructure data, never a resident capability.
        if (request.method === 'GET' && url.pathname === '/admin/replication/manifest') {
          respond(response, 200, runtime.manifest);
          return;
        }
        if (request.method === 'GET' && url.pathname === '/admin/replication/commits') {
          const sequence = url.searchParams.get('sequence');
          const hash = url.searchParams.get('hash');
          const limit = url.searchParams.get('limit') ?? '32';
          if (sequence === null || !/^\d+$/.test(sequence) || hash === null || !/^\d+$/.test(limit))
            throw Error('invalid-delivery-query');
          respond(
            response,
            200,
            readSocietyCommitPage(
              runtime.journal,
              { sequence: Number(sequence), hash },
              Number(limit),
            ),
          );
          return;
        }
        if (request.method === 'GET' && url.pathname === '/admin/resources') {
          try {
            respond(response, 200, readAdminResources(runtime, url.searchParams));
          } catch (error) {
            if (!(error instanceof AdminResourceQueryError)) throw error;
            respond(response, error.status, { error: error.message });
          }
          return;
        }
        // Reads for a running town: never a scan of the journal from genesis.
        const observation = (read: () => unknown) => {
          try {
            respond(response, 200, read());
          } catch (error) {
            if (!(error instanceof AdminQueryError)) throw error;
            respond(response, error.status, { error: error.message });
          }
        };
        if (request.method === 'GET' && url.pathname === '/admin/health') {
          observation(() => adminHealth(runtime));
          return;
        }
        if (request.method === 'GET' && url.pathname === '/admin/summary') {
          observation(() => adminSummary(runtime));
          return;
        }
        if (request.method === 'GET' && url.pathname === '/admin/commits') {
          observation(() => adminCommits(runtime, url.searchParams));
          return;
        }
        if (request.method === 'GET' && url.pathname === '/admin/documents') {
          observation(() => adminDocuments(runtime, url.searchParams));
          return;
        }
        if (request.method === 'GET' && url.pathname.startsWith('/admin/residents/')) {
          observation(() => {
            let id: string;
            try {
              id = decodeURIComponent(url.pathname.slice('/admin/residents/'.length));
            } catch {
              throw new AdminQueryError(400, 'invalid-admin-query');
            }
            if (id === '' || id.includes('/')) throw new AdminQueryError(404, 'unknown-resident');
            return adminResident(runtime, id);
          });
          return;
        }
        // The full report reads every commit and every resident's history on the server's only
        // thread: for a stopped or quiet town. While this server's runner has residents awake
        // it is refused, so a refresh cannot stall their calls; the result is reused until the
        // town changes.
        if (request.method === 'GET' && url.pathname === '/admin/report') {
          if (options.ownsScheduling && activeTurns(runtime) > 0) {
            respond(response, 409, {
              error: 'full-report-while-residents-run',
              use: ['/admin/summary', '/admin/commits', '/admin/residents/<id>'],
            });
            return;
          }
          if (report?.revision !== runtime.state.revision)
            report = { revision: runtime.state.revision, value: residentReport(runtime) };
          respond(response, 200, report.value);
          return;
        }
        if (request.method === 'POST') {
          if (
            options.ownsScheduling &&
            ['/admin/start', '/admin/finish', '/admin/advance'].includes(url.pathname)
          ) {
            respond(response, 409, { error: 'daemon-owns-scheduling' });
            return;
          }
          const value = await body(request);
          if (url.pathname === '/admin/start') {
            respond(response, 200, runtime.beginTurn(string(value.actorId)));
            return;
          }
          if (url.pathname === '/admin/finish') {
            respond(
              response,
              200,
              runtime.finishTurn(string(value.actorId), { summary: string(value.summary) }),
            );
            return;
          }
          if (url.pathname === '/admin/advance') {
            if (typeof value.deltaMs !== 'number') throw new Error('expected-number');
            respond(response, 200, runtime.advanceTime(value.deltaMs, string(value.requestId)));
            return;
          }
        }
      } else if (actor !== undefined) {
        // Phase-1 memory shadow read side: only the caller's own viewer-scoped projection and
        // current-permission detail lookup. Never accepts a viewer id from the request.
        if (request.method === 'GET' && url.pathname === '/memory/shadow') {
          const state = runtime.state;
          const manifest = runtime.manifest;
          const projection = buildAuthorizedFactProjection(state, manifest, actor);
          // The ordinary-wake necessary facts of the same committed state, for the brief's
          // facts column (memory architecture phase 2): one read, one revision.
          const necessary = queryNecessaryFacts({
            state,
            manifest,
            viewerId: actor,
            decisionType: '普通醒来',
          });
          respond(response, 200, {
            version: 'memory-shadow-v1',
            townId: manifest.simulationId,
            simTime: state.world.clock.now,
            revision: state.revision,
            projection,
            necessary,
          });
          return;
        }
        // The same necessary-facts query for one decision (decision type and an optional
        // counterparty by ID), always for the caller; used before a high-risk action commits.
        if (request.method === 'POST' && url.pathname === '/memory/necessary') {
          const value = await body(request);
          if (Object.keys(value).some((key) => key !== 'decisionType' && key !== 'counterpartyId'))
            throw new Error('unknown-request-field');
          if (
            typeof value.decisionType !== 'string' ||
            !Object.hasOwn(NECESSARY_DECISION_CATEGORIES, value.decisionType)
          )
            throw new HttpRequestError(400, 'invalid-decision-type');
          if (
            value.counterpartyId !== undefined &&
            (typeof value.counterpartyId !== 'string' ||
              value.counterpartyId.trim() === '' ||
              value.counterpartyId.length > 200)
          )
            throw new HttpRequestError(400, 'invalid-counterparty-id');
          const state = runtime.state;
          respond(response, 200, {
            version: 'memory-necessary-v1',
            townId: runtime.manifest.simulationId,
            simTime: state.world.clock.now,
            revision: state.revision,
            result: queryNecessaryFacts({
              state,
              manifest: runtime.manifest,
              viewerId: actor,
              decisionType: value.decisionType as NecessaryDecisionType,
              ...(typeof value.counterpartyId === 'string'
                ? { counterpartyId: value.counterpartyId }
                : {}),
            }),
          });
          return;
        }
        if (request.method === 'POST' && url.pathname === '/memory/shadow-detail') {
          const value = await body(request);
          if (Object.keys(value).some((key) => key !== 'originalRef'))
            throw new Error('unknown-request-field');
          if (typeof value.originalRef !== 'string' || value.originalRef.length > 2_000)
            throw new HttpRequestError(400, 'invalid-original-ref');
          const originalRef = string(value.originalRef);
          if (originalRef.trim() === '') throw new HttpRequestError(400, 'invalid-original-ref');
          const detail = lookupAuthorizedFactDetail({
            state: runtime.state,
            manifest: runtime.manifest,
            viewerId: actor,
            originalRef,
          });
          respond(response, 200, { detail: detail ?? null });
          return;
        }
        // Phase-2 pre-commit check (lane B): the caller's own call, resolved read-only, and the
        // necessary facts about whom it binds them to. Nothing is written or run.
        if (request.method === 'POST' && url.pathname === '/memory/action-check') {
          const value = await body(request);
          if (
            Object.keys(value).some(
              (key) => !['name', 'arguments', 'seenLines', 'dailyIncomeCents'].includes(key),
            )
          )
            throw new Error('unknown-request-field');
          const name = string(value.name);
          const args = value.arguments;
          if (args === null || typeof args !== 'object' || Array.isArray(args))
            throw new HttpRequestError(400, 'invalid-arguments');
          const seenLines = value.seenLines;
          if (
            seenLines !== undefined &&
            (!Array.isArray(seenLines) || seenLines.some((line) => typeof line !== 'string'))
          )
            throw new HttpRequestError(400, 'invalid-seen-lines');
          const income = value.dailyIncomeCents;
          if (income !== undefined && (typeof income !== 'number' || !Number.isFinite(income)))
            throw new HttpRequestError(400, 'invalid-daily-income');
          respond(
            response,
            200,
            runtime.highRiskActionCheck(
              actor,
              {
                name,
                arguments: args as Record<string, unknown>,
                requestId: 'memory-action-check',
                ...(seenLines === undefined ? {} : { seenLines: seenLines as string[] }),
              },
              income === undefined ? {} : { residentDailyIncomeCents: income },
            ),
          );
          return;
        }
        if (request.method === 'GET' && url.pathname === '/context') {
          respond(response, 200, runtime.context(actor));
          return;
        }
        // The same town-wide text for every resident; nothing about the caller is in it.
        if (request.method === 'GET' && url.pathname === '/reference') {
          respond(response, 200, runtime.townReference());
          return;
        }
        if (request.method === 'GET' && url.pathname === '/capabilities') {
          respond(response, 200, runtime.discover(url.searchParams.get('query') ?? ''));
          return;
        }
        if (request.method === 'POST' && url.pathname === '/invoke') {
          const value = await body(request);
          if (
            Object.keys(value).some(
              (key) => !['name', 'arguments', 'requestId', 'seenLines'].includes(key),
            )
          )
            throw new Error('unknown-request-field');
          const seenLines =
            value.seenLines === undefined
              ? undefined
              : Array.isArray(value.seenLines) &&
                  value.seenLines.every((line) => typeof line === 'string' && line.length <= 1_000)
                ? (value.seenLines as string[]).slice(0, 1_000)
                : undefined;
          if (value.seenLines !== undefined && seenLines === undefined)
            throw new Error('invalid-seen-lines');
          respond(
            response,
            200,
            runtime.invoke(actor, {
              name: string(value.name),
              arguments: record(value.arguments),
              requestId: string(value.requestId),
              ...(seenLines === undefined ? {} : { seenLines }),
            }),
          );
          return;
        }
      }
      respond(response, 404, { error: 'not-found' });
    })().catch((error: unknown) => {
      const status = httpStatusOf(error);
      if (status >= 500)
        process.stderr.write(
          `${JSON.stringify({
            event: 'resident-server-error',
            method: request.method,
            path: new URL(request.url ?? '/', 'http://127.0.0.1').pathname,
            error: error instanceof Error ? error.message : String(error),
          })}\n`,
        );
      if (response.headersSent) response.destroy();
      else respond(response, status, httpErrorBody(error, status));
    });
  };
  const server = options.tls ? createHttpsServer(options.tls, handler) : createServer(handler);
  server.requestTimeout = 15_000;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, listener.host, resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('invalid-listen-address');
  return {
    url: `${listener.protocol}://${listener.advertised}:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
  };
}
