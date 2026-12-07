import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 2 presence tools (`resident-nearby-v1`). Wave 0 keeps this empty; Track T1 adds
 * `nearby.look` and the face-to-face statement tool here and spreads them via `nearbyCatalog.ts`.
 * A face-to-face statement is an information-space fact, not a direct message.
 *
 * Evidence level: `脚本`.
 */
export const NEARBY_TOOLS: readonly OpenToolDefinition[] = [];
