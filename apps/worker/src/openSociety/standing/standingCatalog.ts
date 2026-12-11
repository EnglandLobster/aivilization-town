import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { tool } from '../capabilitySchema';

/**
 * `town mine` (resident-standing-v1): one read for everyone, answered for the caller. It lists the
 * roles committed facts give them beyond an ordinary resident (seat, office, bank seat, grant,
 * enterprise), what each governs and the town groups that hold its operations.
 */
export const STANDING_TOOLS: readonly OpenToolDefinition[] = [
  tool(
    'city.mine',
    'List your own roles beyond an ordinary resident, from committed facts: public seats, district offices, commercial-bank seats, charter grants and enterprises you own, each with what it governs, since when, and the town groups (and this town’s operations) it works through. The answer differs by who asks; the operation is the same for everyone.',
    false,
    {},
    [],
  ),
];
