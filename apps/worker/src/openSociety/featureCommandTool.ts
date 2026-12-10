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

export type FeatureOperation = {
  readonly name: string;
  /** The W1 feature key or W2a feature key that enables this operation. */
  readonly feature: string;
  readonly description: string;
};

/**
 * Every operation the shared entry knows, with the mechanism that enables it. The runtime uses
 * this both for dispatch and for the per-town `features.operations` context the resident CLI
 * reads, so a town sees exactly what it enabled and a v0 town sees nothing.
 */
export const FEATURE_OPERATIONS: readonly FeatureOperation[] = [
  {
    name: 'standing-order.set',
    feature: 'standing-orders-v1',
    description: 'Create or amend your own standing order.',
  },
  {
    name: 'standing-order.pause',
    feature: 'standing-orders-v1',
    description: 'Pause one of your standing orders.',
  },
  {
    name: 'standing-order.cancel',
    feature: 'standing-orders-v1',
    description: 'Cancel one of your standing orders.',
  },
  {
    name: 'pledge.register',
    feature: 'secured-credit-v1',
    description: 'Register a pledge over your own asset.',
  },
  {
    name: 'pledge.release',
    feature: 'secured-credit-v1',
    description: 'Release a pledge you registered.',
  },
  {
    name: 'loan.issue',
    feature: 'secured-credit-v1',
    description: 'Issue a bilateral secured loan.',
  },
  { name: 'loan.repay', feature: 'secured-credit-v1', description: 'Repay a bilateral loan.' },
  { name: 'port.trade', feature: 'outside-port-v3', description: 'Trade through the county port.' },
  { name: 'lease.sign', feature: 'land-tenure-v1', description: 'Sign or grant a land lease.' },
  {
    name: 'report.period',
    feature: 'enterprise-reports-v1',
    description: 'Close and read a report period.',
  },
  {
    name: 'attributes.reveal',
    feature: 'attribute-space-v1',
    description: 'Inspect a batch and reveal its hidden attributes.',
  },
  { name: 'charter.grant', feature: 'charter-kernel-v1', description: 'Issue a charter grant.' },
  {
    name: 'directive.issue',
    feature: 'employment-directive-v1',
    description: 'Issue an in-scope manager directive.',
  },
  {
    name: 'built-stock.complete',
    feature: 'built-stock-v1',
    description: 'Complete a built-stock process.',
  },
  {
    name: 'birth.agree',
    feature: 'life-course-v2',
    description: "Start a pregnancy with both partners' consent.",
  },
  {
    name: 'guardianship.list',
    feature: 'life-course-v2',
    description: 'Read the guardianships you are part of.',
  },
  {
    name: 'skill.practice',
    feature: 'skill-tiers-v2',
    description: 'Record practice hours toward a five-tier certificate.',
  },
  {
    name: 'skill.apprenticeship',
    feature: 'skill-tiers-v2',
    description: 'Agree an apprenticeship with a master.',
  },
  {
    name: 'skill.training',
    feature: 'skill-tiers-v2',
    description: 'Complete a vocational classroom session.',
  },
  {
    name: 'partnership.form',
    feature: 'partnership-v1',
    description: 'Form a partnership under the charter.',
  },
  {
    name: 'partnership.distribute',
    feature: 'partnership-v1',
    description: 'Distribute partnership surplus by shares.',
  },
  {
    name: 'guarantee.give',
    feature: 'credit-guarantee-v1',
    description: 'Give a guarantee on a loan.',
  },
  {
    name: 'presence.reserve',
    feature: 'presence-service-v2',
    description: 'Reserve a presence service slot.',
  },
  {
    name: 'presence.release',
    feature: 'presence-service-v2',
    description: 'Release your presence reservation.',
  },
  {
    name: 'durable.repair',
    feature: 'household-durables-v1',
    description: 'Repair one of your household durables.',
  },
  {
    name: 'interrupt.preferences',
    feature: 'interrupt-filter-v1',
    description: 'Read or change your sleep-wake exception list.',
  },
  {
    name: 'utility.connect',
    feature: 'utility-network-v1',
    description: 'Open or read a utility network connection.',
  },
  {
    name: 'waste.collect',
    feature: 'waste-stock-v1',
    description: 'Collect or process waste at a place.',
  },
  {
    name: 'subsidy.read',
    feature: 'sector-tax-v2',
    description: 'Read the county subsidy schedule.',
  },
];

/** The operations a manifest's enabled W1/W2a keys expose, in registry order. */
export function enabledFeatureOperations(enabled: readonly string[]): readonly FeatureOperation[] {
  const set = new Set(enabled);
  return FEATURE_OPERATIONS.filter((operation) => set.has(operation.feature));
}

/** The operation names for the tool description, or the baseline four when nothing is enabled. */
export function featureOperationNames(enabled: readonly string[]): readonly string[] {
  const names = enabledFeatureOperations(enabled).map((operation) => operation.name);
  return names.length === 0
    ? ['standing-order.set', 'pledge.register', 'port.trade', 'attributes.reveal']
    : names;
}
