/**
 * The civilization observatory routes, `GET /api/civ/*` (W5 block Ⅱ, RFC W5 §5, §6 S13).
 * Read-only: `civilization-observatory-v1` over the towns' committed records and the civilization
 * ledger, never a town's write path.
 *
 * - `GET /api/civ/observe` — the comparison (`?scorecard=1` adds `civ-scorecard-v1`).
 *
 * The civilization root is the one the observer was given (`civRoot`), or the civilization the
 * observed town belongs to (`<civ>/towns/<townId>`); an observer of a town outside any civilization
 * answers every path with a named 404.
 */
import { observeCivilization } from '@aivilization/worker';
import { join } from 'node:path';
import {
  countyMembers,
  createTownObserver,
  readCountyAtlas,
  createCountyReader,
  type TownObserver,
} from '@aivilization/worker/observation';
import { serveObserverRequest, type ObserverResponse } from './routes';

// Keep at most one additional town in memory per server, even for a large replay.
export function memberAtlasReader(main: TownObserver) {
  let cached: TownObserver | undefined;
  return (path: string) => {
    if (main.history.root === path) return main;
    if (cached?.history.root !== path)
      cached = createTownObserver({
        root: path,
        keyframeEveryCommits: main.history.keyframeEveryCommits,
      });
    return cached;
  };
}

// The cache lifetime is that of the standalone observer, never a simulation.
const counties = new WeakMap<
  ReturnType<typeof memberAtlasReader>,
  { root: string; read: ReturnType<typeof createCountyReader> }
>();
export const CIV_OBSERVER_PREFIX = '/api/civ/';

export function isCivObserverPath(pathname: string): boolean {
  return pathname.startsWith(CIV_OBSERVER_PREFIX);
}

export function serveCivObserverRequest(input: {
  readonly method: string;
  readonly url: URL;
  readonly respond: ObserverResponse;
  /** The civilization directory; absent when the observed town belongs to none. */
  readonly root?: string;
  readonly member?: ReturnType<typeof memberAtlasReader>;
}): void {
  if (input.method !== 'GET') {
    input.respond(405, { error: 'observer-read-only', allowed: ['GET'] });
    return;
  }
  if (input.root === undefined) {
    input.respond(404, { error: 'civ-observer-root-not-wired' });
    return;
  }
  if (input.url.pathname === '/api/civ/county') {
    if (!input.member) input.respond(200, readCountyAtlas(input.root));
    else {
      let reader = counties.get(input.member);
      if (reader?.root !== input.root) {
        reader = { root: input.root, read: createCountyReader(input.root) };
        counties.set(input.member, reader);
      }
      input.respond(200, reader.read());
    }
    return;
  }
  if (
    ['/api/civ/atlas', '/api/civ/day', '/api/civ/perspectives'].includes(input.url.pathname) &&
    input.member
  ) {
    const id = countyMembers.find((t) => t === input.url.searchParams.get('town'));
    if (!id) {
      input.respond(404, { error: 'county-member-unknown' });
      return;
    }
    const url = new URL(input.url);
    url.pathname = '/observer/v1/' + url.pathname.split('/').at(-1);
    serveObserverRequest({ ...input, url, observer: input.member(join(input.root, 'towns', id)) });
    return;
  }
  if (input.url.pathname === `${CIV_OBSERVER_PREFIX}observe`) {
    try {
      input.respond(
        200,
        observeCivilization(input.root, {
          scorecard: input.url.searchParams.get('scorecard') === '1',
        }),
      );
    } catch (error) {
      input.respond(500, {
        error: 'civ-observe-failed',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
    return;
  }
  input.respond(404, { error: 'civ-observer-path-unknown' });
}
