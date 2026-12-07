import { REVIEW_TOOLS } from './reviewTools';

/**
 * The review capability catalogue. Wave 0 leaves it empty so `OPEN_SOCIETY_TOOLS` and
 * `open-capabilities-v90` are unchanged; Track T3 adds its tools in `reviewTools.ts` only.
 */
export const REVIEW_CAPABILITY_TOOLS: readonly (typeof REVIEW_TOOLS)[number][] = REVIEW_TOOLS;
