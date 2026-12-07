import type { SignpostLine, SignpostProvider, SignpostQuery } from './cityAppTypes';

/**
 * Signpost line providers (`city-apps-v2`). One registry, read-only at runtime: Track T4 appends its
 * provider here and the whole town's wake signpost is assembled by `signpostLinesFor`. A provider
 * may only count what the resident can already read; it never ranks, recommends, wakes or reveals
 * private state (D8, §4.5).
 *
 * Wave 0: the registry is empty, so no line is produced and the existing signposts are unchanged.
 * Evidence level: `脚本`.
 */
export const SIGNPOST_PROVIDERS: readonly SignpostProvider[] = [
  // [STAGE2-T4-ANCHOR] Track T4 only: append the six app providers (and only those).
];

export function signpostLinesFor(query: SignpostQuery): readonly SignpostLine[] {
  return SIGNPOST_PROVIDERS.flatMap((provider) => provider(query));
}
