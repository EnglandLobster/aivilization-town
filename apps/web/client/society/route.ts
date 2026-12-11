/**
 * The one route decision the canonical app delegates: `/ui/society` is the microscope, everything
 * else is the town view. A `#society` hash is accepted as a fallback for hosts that only serve the
 * SPA entry (`/ui/`), so the preview is reachable before the gateway route is wired.
 */
const SOCIETY_ROUTE = '/ui/society';

export function isSocietyPath(pathname: string, hash = ''): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === SOCIETY_ROUTE) return true;
  return hash.replace(/^#\/?/, '') === 'society';
}

// W5 Wave 0 (RFC W5 §6 S13): `?civ=1` selects the multi-town view (block Ⅱ's `civ/`).
export { isCivSocietyView } from './civ';
