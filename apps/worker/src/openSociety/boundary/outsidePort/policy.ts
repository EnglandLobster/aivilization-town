/**
 * `outside-port-v3` feature policy (Track D). The mechanism is off unless a town explicitly
 * enables it; the policy carries only the version, so a town that does not use the port keeps the
 * same catalog, Skill pages and state bytes.
 */
export const OUTSIDE_PORT_V3_POLICY_VERSION = 'outside-port-v3' as const;

export type OutsidePortV3Policy = {
  readonly version: typeof OUTSIDE_PORT_V3_POLICY_VERSION;
};

export const OUTSIDE_PORT_V3_POLICY = {
  version: OUTSIDE_PORT_V3_POLICY_VERSION,
} as const satisfies OutsidePortV3Policy;

export function assertOutsidePortV3Policy(policy: OutsidePortV3Policy): void {
  if (policy === null || typeof policy !== 'object')
    throw new Error('invalid-outside-port-v3-policy');
  if (policy.version !== OUTSIDE_PORT_V3_POLICY_VERSION)
    throw new Error('invalid-outside-port-v3-policy');
}
