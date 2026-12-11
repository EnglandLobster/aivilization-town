/**
 * The civilization observatory routes, `GET /api/civ/*` (RFC W5 §5, §6 S13). Block Ⅱ owns this
 * file. Read-only: towns' v7 facts and the civilization ledger, never a town's write path. Wave 0
 * answers every path with a named 404, so mounting it changes nothing a town observer serves.
 */
import type { ObserverResponse } from './routes';

export const CIV_OBSERVER_PREFIX = '/api/civ/';

export function isCivObserverPath(pathname: string): boolean {
  return pathname.startsWith(CIV_OBSERVER_PREFIX);
}

export function serveCivObserverRequest(input: {
  readonly method: string;
  readonly url: URL;
  readonly respond: ObserverResponse;
}): void {
  if (input.method !== 'GET') {
    input.respond(405, { error: 'observer-read-only', allowed: ['GET'] });
    return;
  }
  input.respond(404, { error: 'civ-observer-not-wired' });
}
