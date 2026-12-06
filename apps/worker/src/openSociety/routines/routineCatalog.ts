import type { OpenToolDefinition } from '@aivilization/agent-runtime';

/**
 * Stage 1 routine capabilities (`routines.set`, `routines.confirm`, `routines.pause`,
 * `routines.resume`, `routines.cancel`, `routines.list`, `routines.reflection`). Wave 0 ships the
 * empty catalog so the overall tool list and capability catalog version stay unchanged; Track 3
 * fills it.
 */
export const ROUTINE_TOOLS: readonly OpenToolDefinition[] = [];
