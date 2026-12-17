import { perspectives, validResidentKey } from '../observation/perspectives';
import type { TownObserver, ObservationQuery } from '@aivilization/worker/observation';

/** The one prefix the observer credential may read. */
export const OBSERVER_PREFIX = '/observer/v1/';

/**
 * Every observer endpoint is a GET. This table is the public route list: a test enumerates it and
 * proves that no write verb and no `/invoke`, `/admin` or `/partition` path is reachable from it.
 */
export const OBSERVER_ROUTES = [
  { method: 'GET', path: '/observer/v1/health' },
  { method: 'GET', path: '/observer/v1/timeline' },
  { method: 'GET', path: '/observer/v1/document' },
  { method: 'GET', path: '/observer/v1/observation' },
  { method: 'GET', path: '/observer/v1/overview' },
  { method: 'GET', path: '/observer/v1/atlas' },
  { method: 'GET', path: '/observer/v1/perspectives' },
  { method: 'GET', path: '/observer/v1/day' },
  { method: 'GET', path: '/observer/v1/stats' },
  { method: 'GET', path: '/observer/v1/frame' },
  { method: 'GET', path: '/observer/v1/places' },
  { method: 'GET', path: '/observer/v1/money-flow' },
  { method: 'GET', path: '/observer/v1/brains' },
  { method: 'GET', path: '/observer/v1/residents' },
  { method: 'GET', path: '/observer/v1/residents/:residentId' },
  { method: 'GET', path: '/observer/v1/resident/:residentId' },
] as const;

export const OBSERVER_WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;

export type ObserverResponse = (status: number, body: unknown) => void;

export class ObserverRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function queryOf(url: URL): ObservationQuery {
  const commit = url.searchParams.get('commit');
  const at = url.searchParams.get('at');
  if (commit !== null && at !== null)
    throw new ObserverRequestError(400, 'observer-query-commit-and-at');
  const integer = (value: string, name: string) => {
    if (!/^\d+$/.test(value)) throw new ObserverRequestError(400, `observer-query-invalid-${name}`);
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed))
      throw new ObserverRequestError(400, `observer-query-invalid-${name}`);
    return parsed;
  };
  return {
    ...(commit === null ? {} : { commit: integer(commit, 'commit') }),
    ...(at === null ? {} : { at: integer(at, 'at') }),
  };
}

function residentIdOf(pathname: string): string | undefined {
  const prefix = pathname.startsWith('/observer/v1/residents/')
    ? '/observer/v1/residents/'
    : pathname.startsWith('/observer/v1/resident/')
      ? '/observer/v1/resident/'
      : undefined;
  if (prefix === undefined) return undefined;
  const raw = pathname.slice(prefix.length);
  if (raw === '' || raw.includes('/')) return undefined;
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new ObserverRequestError(400, 'observer-resident-id-invalid');
  }
}

/**
 * Serves one authenticated observer request. Authentication (the observer token and its
 * three-way separation) happens in the HTTP adapters; this function only dispatches GET reads and
 * rejects every other verb.
 */
export function serveObserverRequest(input: {
  readonly observer: TownObserver;
  readonly method: string;
  readonly url: URL;
  readonly respond: ObserverResponse;
}): void {
  const { observer, method, url, respond } = input;
  if (method !== 'GET') {
    respond(405, {
      error: 'observer-read-only',
      method,
      allowed: ['GET'],
    });
    return;
  }
  const query = queryOf(url);
  // A pinned prefix already in memory is immutable. Scrubbing must not rescan a live journal.
  const atlas = url.pathname === '/observer/v1/atlas';
  const day = url.pathname === '/observer/v1/day';
  const lens = url.pathname === '/observer/v1/perspectives';
  if (
    !(atlas || day || lens) ||
    query.commit === undefined ||
    query.commit > observer.history.revision
  )
    observer.refresh();
  if (query.commit !== undefined && query.commit > observer.status.commits)
    throw new ObserverRequestError(400, 'observer-query-commit-out-of-range');
  const pathname = url.pathname;
  const respondWith = (body: unknown) =>
    respond(200, {
      ...(typeof body === 'object' && body !== null && !Array.isArray(body)
        ? body
        : { value: body }),
      revision: observer.status.commits,
      simulationTime: observer.status.simulationTime,
    });
  if (pathname === '/observer/v1/health')
    respond(200, {
      readOnly: true,
      ...observer.status,
    });
  else if (lens) {
    const ids = url.searchParams.getAll('resident');
    if (
      ids.length < 1 ||
      ids.length > 3 ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !validResidentKey(id)) ||
      url.searchParams.getAll('commit').length > 1 ||
      url.searchParams.getAll('at').length > 1
    )
      throw new ObserverRequestError(400, 'observer-perspectives-invalid');
    const commit =
      query.at === undefined
        ? (query.commit ?? observer.history.revision)
        : observer.history.commitAt(query.at);
    const view = perspectives(observer.history, commit, ids);
    if (view) respond(200, view);
    else respond(404, { error: 'observer-resident-not-found' });
  } else if (day) {
    const params = url.searchParams;
    const resident = params.get('resident'),
      parcel = params.get('parcel'),
      location = params.get('location');
    if (params.get('view') === 'history') {
      const commit =
        query.at === undefined
          ? (query.commit ?? observer.history.revision)
          : observer.history.commitAt(query.at);
      if (
        resident !== null ||
        params.getAll('parcel').length + params.getAll('location').length !== 1 ||
        !(parcel || location)
      )
        throw new ObserverRequestError(400, 'observer-day-query-invalid');
      respond(
        200,
        observer.history.lotHistory(parcel ? { parcel } : { location: location! }, commit),
      );
      return;
    }
    const n = Number(params.get('day'));
    if (
      !/^\d+$/.test(params.get('day') ?? '') ||
      !Number.isSafeInteger(n) ||
      n < 1 ||
      params.getAll('day').length !== 1 ||
      params.getAll('parcel').length + params.getAll('resident').length !== 1 ||
      !(resident || parcel)
    )
      throw new ObserverRequestError(400, 'observer-day-query-invalid');
    const commit =
      query.at === undefined
        ? (query.commit ?? observer.history.revision)
        : observer.history.commitAt(query.at);
    const result = observer.history.day(resident ? { resident } : { parcel: parcel! }, n, commit);
    if (params.get('view') === 'steps') {
      respond(200, {
        ...result,
        entries: undefined,
        steps: [...new Set(result.entries.map((e) => e.commit))],
      });
    } else respond(200, result);
  } else if (atlas) {
    const layer = url.searchParams.get('layer');
    if (layer !== null && layer !== 'homes' && layer !== 'shops' && layer !== 'money')
      throw new ObserverRequestError(400, 'observer-atlas-layer-invalid');
    respond(
      200,
      observer.atlas(query, url.searchParams.get('resident') ?? undefined, layer ?? undefined),
    );
  } else if (pathname === '/observer/v1/timeline') respond(200, observer.timeline());
  else if (pathname === '/observer/v1/document') respond(200, observer.document(query));
  else if (pathname === '/observer/v1/observation') {
    // The web client's single data route: a GET-only alias of `/document`, with an explicit mode.
    // `live` is the latest committed state; `replay` returns the keyframes for local scrubbing.
    const requested = url.searchParams.get('mode');
    if (requested !== null && requested !== 'live' && requested !== 'replay')
      throw new ObserverRequestError(400, 'observer-query-invalid-mode');
    const mode =
      requested ?? (query.commit === undefined && query.at === undefined ? 'live' : 'replay');
    respond(200, observer.document(query, { mode }));
  } else if (pathname === '/observer/v1/overview') respondWith(observer.overview(query));
  else if (pathname === '/observer/v1/stats')
    respondWith({ townStats: observer.townStats(query) ?? null });
  else if (pathname === '/observer/v1/frame') respondWith(observer.frame(query));
  else if (pathname === '/observer/v1/places') respondWith({ places: observer.places(query) });
  else if (pathname === '/observer/v1/money-flow') respondWith(observer.moneyFlow(query));
  else if (pathname === '/observer/v1/brains') respondWith(observer.brains(query));
  else if (pathname === '/observer/v1/residents') {
    const residents = observer.residents(query);
    respond(200, {
      revision: observer.status.commits,
      simulationTime: observer.status.simulationTime,
      residents,
    });
  } else {
    const residentId = residentIdOf(pathname);
    if (residentId !== undefined) {
      const resident = observer.resident(residentId, query);
      if (resident === undefined) respond(404, { error: 'observer-resident-not-found' });
      else
        respond(200, {
          revision: observer.status.commits,
          simulationTime: observer.status.simulationTime,
          resident,
        });
      return;
    }
    respond(404, { error: 'observer-not-found' });
  }
}

/** Small helper for the standalone adapter: does this path belong to the observer surface? */
export function isObserverPath(pathname: string): boolean {
  return pathname.startsWith(OBSERVER_PREFIX);
}
