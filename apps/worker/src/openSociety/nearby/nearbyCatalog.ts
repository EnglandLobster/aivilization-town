import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { NEARBY_TOOLS, NEARBY_TOOLS_BY_NAME } from './nearbyTools';

/**
 * The presence capability catalogue. `NEARBY_CAPABILITY_TOOLS_V1` is what Track T1 ships; the live
 * `NEARBY_CAPABILITY_TOOLS` stays empty so the shared catalog remains `open-capabilities-v90` and
 * every snapshot is unchanged. Wave 2 spreads the V1 array into the catalog and bumps the version.
 * The runtime resolves the V1 definitions directly (like the stage 1 body tools).
 */
export const NEARBY_CAPABILITY_TOOLS_V1: readonly OpenToolDefinition[] = NEARBY_TOOLS;
export const NEARBY_CAPABILITY_TOOLS: readonly OpenToolDefinition[] = [];
export { NEARBY_TOOLS_BY_NAME };
