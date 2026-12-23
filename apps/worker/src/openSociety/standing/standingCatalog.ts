import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { tool } from '../capabilitySchema';

/**
 * `town mine` (resident-standing-v1): one read for everyone, answered for the caller. It lists the
 * roles committed facts give them beyond an ordinary resident (seat, office, bank seat, grant,
 * enterprise), what each governs and the town groups that hold its operations.
 */
export const STANDING_TOOLS: readonly OpenToolDefinition[] = [];
