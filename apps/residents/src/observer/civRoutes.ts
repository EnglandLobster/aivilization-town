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
import type { ObserverResponse } from './routes';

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
}): void {
  if (input.method !== 'GET') {
    input.respond(405, { error: 'observer-read-only', allowed: ['GET'] });
    return;
  }
  if (input.root === undefined) {
    input.respond(404, { error: 'civ-observer-root-not-wired' });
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
