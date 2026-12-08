import type { OpenAgentPolicy } from '@aivilization/agent-runtime';

/**
 * The Town G hotfix tier (`resident-interrupts-v1` optional fields). It is on only when a town
 * explicitly recorded one of the two social settings; every manifest founded before the hotfix —
 * and every plain `--body` town — keeps the historical interrupt path byte for byte.
 */
export function socialWakePolicyEnabled(policy: OpenAgentPolicy): boolean {
  const interrupts = policy.interrupts;
  return (
    interrupts !== undefined &&
    (interrupts.deferRemoteMessagesDuringSleep === true ||
      interrupts.maxSocialWakesPerDay !== undefined)
  );
}

/**
 * A remote private message must pass through the interrupt hook whenever the hotfix tier is on,
 * even without `resident-addressed-wake-v1`; otherwise sleep deferral and the social cap would be
 * silently bypassed by the historical direct-wake path.
 */
export function remoteMessagesUseInterruptHook(policy: OpenAgentPolicy): boolean {
  return socialWakePolicyEnabled(policy);
}
