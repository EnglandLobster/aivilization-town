import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 1 body capabilities (`body.plan`, `body.preview`, `body.status`, `body.cancel`,
 * `body.stop`). Wave 0 ships the empty catalog so the overall tool list and capability catalog
 * version (`open-capabilities-v89`) stay byte-for-byte unchanged; Track 1 fills it.
 */
export const BODY_TOOLS: readonly OpenToolDefinition[] = [];
