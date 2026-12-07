import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { NEARBY_TOOLS, NEARBY_TOOLS_BY_NAME } from './nearbyTools';

/**
 * The presence capability catalogue. `NEARBY_CAPABILITY_TOOLS_V1` is Track T1's tool set and, from
 * Wave 2 (catalogue `open-capabilities-v91`), the live array the shared catalog spreads in.
 */
export const NEARBY_CAPABILITY_TOOLS_V1: readonly OpenToolDefinition[] = NEARBY_TOOLS;
export const NEARBY_CAPABILITY_TOOLS: readonly OpenToolDefinition[] = NEARBY_TOOLS;
export { NEARBY_TOOLS_BY_NAME };
