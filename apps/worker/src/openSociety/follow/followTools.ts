import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 2 follow tools (`resident-follow-v1`). Empty in Wave 0; Track T1 adds follow/unfollow and
 * the by-time read here, spreading them through `followCatalog.ts`.
 *
 * Evidence level: `脚本`.
 */
export const FOLLOW_TOOLS: readonly OpenToolDefinition[] = [];
