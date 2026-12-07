import { NEARBY_TOOLS } from './nearbyTools';

/**
 * The presence capability catalogue. Empty in Wave 0 so the live catalog stays
 * `open-capabilities-v90`; Track T1 adds tools in `nearbyTools.ts` only.
 */
export const NEARBY_CAPABILITY_TOOLS: readonly (typeof NEARBY_TOOLS)[number][] = NEARBY_TOOLS;
