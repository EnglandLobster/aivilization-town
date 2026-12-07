import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { FOLLOW_TOOLS, FOLLOW_TOOLS_BY_NAME } from './followTools';

/**
 * The follow capability catalogue. `FOLLOW_CAPABILITY_TOOLS_V1` is Track T1's tool set; the live
 * `FOLLOW_CAPABILITY_TOOLS` stays empty so the shared catalog remains `open-capabilities-v90` and
 * every snapshot is unchanged. Wave 2 spreads the V1 array into the catalog and bumps the version.
 */
export const FOLLOW_CAPABILITY_TOOLS_V1: readonly OpenToolDefinition[] = FOLLOW_TOOLS;
export const FOLLOW_CAPABILITY_TOOLS: readonly OpenToolDefinition[] = [];
export { FOLLOW_TOOLS_BY_NAME };
