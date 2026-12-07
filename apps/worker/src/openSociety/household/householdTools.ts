import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 2 household tools (`household-registry-v1`). Empty in Wave 0; Track T5 adds propose,
 * accept, end and the agreement tools here, spreading them through `householdCatalog.ts`. Every
 * membership change needs both sides (or one side ending), never an automatic link.
 *
 * Evidence level: `脚本`.
 */
export const HOUSEHOLD_TOOLS: readonly OpenToolDefinition[] = [];
