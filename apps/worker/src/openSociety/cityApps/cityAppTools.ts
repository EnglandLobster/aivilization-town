import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 2 city app tools (`city-apps-v2`). Empty in Wave 0; Track T4 adds the six facade entries
 * (query/act/review) and their aliases here, spreading them through `cityAppCatalog.ts`. Every act
 * must route to the existing capability and produce identical events.
 *
 * Evidence level: `脚本`.
 */
export const CITY_APP_TOOLS: readonly OpenToolDefinition[] = [];
