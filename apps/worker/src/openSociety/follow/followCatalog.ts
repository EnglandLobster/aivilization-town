import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { FOLLOW_TOOLS, FOLLOW_TOOLS_BY_NAME } from './followTools';

/**
 * The follow capability catalogue. `FOLLOW_CAPABILITY_TOOLS_V1` is Track T1's tool set and, from
 * Wave 2 (catalogue `open-capabilities-v91`), the live array the shared catalog spreads in.
 */
export const FOLLOW_CAPABILITY_TOOLS_V1: readonly OpenToolDefinition[] = FOLLOW_TOOLS;
export const FOLLOW_CAPABILITY_TOOLS: readonly OpenToolDefinition[] = FOLLOW_TOOLS;
export { FOLLOW_TOOLS_BY_NAME };
