import { REVIEW_TOOLS, REVIEW_TOOLS_V1 } from './reviewTools';

/**
 * The review capability catalogue. `REVIEW_CAPABILITY_TOOLS` stays empty so
 * `OPEN_SOCIETY_TOOLS` and `open-capabilities-v90` are unchanged; `REVIEW_CAPABILITY_TOOLS_V1` is
 * the complete set Wave 2 spreads into v91. Runtime dispatch for `reviews.*` is already wired at the
 * Track T3 anchor, as the stage 1 body tools were before their catalog wave.
 */
export const REVIEW_CAPABILITY_TOOLS: readonly (typeof REVIEW_TOOLS)[number][] = REVIEW_TOOLS;
export const REVIEW_CAPABILITY_TOOLS_V1 = REVIEW_TOOLS_V1;
