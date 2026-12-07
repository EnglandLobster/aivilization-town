import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 2 unified review tools (`attested-reviews-v1`). Wave 0 keeps this empty: Wave 1 Track T3
 * adds `reviews.list`, `reviews.attach` and `reviews.reply` here and spreads them through
 * `reviewCatalog.ts`. Execution stays in `reviewTools.ts`, the domain decision in
 * `@aivilization/information`.
 *
 * Evidence level: `脚本`.
 */
export const REVIEW_TOOLS: readonly OpenToolDefinition[] = [];
