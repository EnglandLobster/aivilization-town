/**
 * The shared resident entry for enabled W1/W2a mechanisms (integration wiring).
 *
 * It is not part of the baseline catalog and not a general fragment tool: the runtime appends it
 * only when the town enabled at least one mechanism, so a v0 town's tool table stays exactly the
 * baseline. It is an ordinary tree operation, not a direct function tool.
 */
import type { OpenToolDefinition } from '@aivilization/agent-runtime';
import { tool, text } from './capabilitySchema';

export const FEATURE_COMMAND_TOOL: OpenToolDefinition = tool(
  'feature.invoke',
  'Invoke an enabled versioned mechanism by operation name. Operations: standing-order.set, pledge.register, port.trade, attributes.reveal. The payload is the mechanism command as JSON; availability and permission are checked per call.',
  true,
  {
    operation: text(
      'Mechanism operation: standing-order.set | pledge.register | port.trade | attributes.reveal',
      96,
    ),
    payload: text('The operation command as a JSON object', 4000),
  },
  ['operation'],
);
