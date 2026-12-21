/**
 * `outside-port` feature policy. The mechanism is off unless a town explicitly enables it; the
 * policy carries only the version, so a town that does not use the port keeps the same catalog,
 * Skill pages and state bytes.
 */
export const OUTSIDE_PORT_POLICY_VERSION = 'outside-port' as const;

export type OutsidePortPolicy = {
  readonly version: typeof OUTSIDE_PORT_POLICY_VERSION;
};

export const OUTSIDE_PORT_POLICY = {
  version: OUTSIDE_PORT_POLICY_VERSION,
} as const satisfies OutsidePortPolicy;

export function assertOutsidePortPolicy(policy: OutsidePortPolicy): void {
  if (policy === null || typeof policy !== 'object') throw new Error('invalid-outside-port-policy');
  if (policy.version !== OUTSIDE_PORT_POLICY_VERSION)
    throw new Error('invalid-outside-port-policy');
}
