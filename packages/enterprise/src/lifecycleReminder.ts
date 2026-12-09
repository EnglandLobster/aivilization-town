/**
 * `enterprise-lifecycle-reminder-v1` contract (W2a.1): the closed "remind only" lifecycle mode.
 *
 * A county-v2 enterprise policy may omit `solvency`, so code never declares a firm dead on a cash
 * threshold (RFC §4 D18). In `remind-only` mode the mechanism only produces a private low-cash fact
 * visible to the owner; it has no public effect and no closure. Debt exits stay negotiation,
 * guarantee recourse, court and voluntary closure.
 */

export const ENTERPRISE_LIFECYCLE_REMINDER_VERSION = 'enterprise-lifecycle-reminder-v1' as const;
export type EnterpriseLifecycleReminderVersion = typeof ENTERPRISE_LIFECYCLE_REMINDER_VERSION;

/** Lifecycle modes. `auto-close` is the legacy threshold behaviour; `remind-only` is W2a. */
export const ENTERPRISE_LIFECYCLE_MODES = ['auto-close', 'remind-only'] as const;
export type EnterpriseLifecycleMode = (typeof ENTERPRISE_LIFECYCLE_MODES)[number];

/** A private reminder fact: only the owner sees it, and nothing follows from it. */
export type LowCashReminderPolicy = {
  readonly version: EnterpriseLifecycleReminderVersion;
  readonly mode: 'remind-only';
  /** The threshold that produces a reminder. It never closes the firm. */
  readonly threshold: number;
  readonly visibleTo: 'owner-only';
  readonly consequences: 'none';
};

const isRecord = <T>(value: T): value is T =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** True when `value` is a frozen lifecycle mode. */
export function isEnterpriseLifecycleMode(value: unknown): value is EnterpriseLifecycleMode {
  return (ENTERPRISE_LIFECYCLE_MODES as readonly unknown[]).includes(value);
}

/** Throws `invalid-low-cash-reminder:<detail>`. */
export function assertLowCashReminderPolicy(policy: LowCashReminderPolicy): void {
  if (!isRecord(policy)) throw new Error('invalid-low-cash-reminder:shape');
  if (policy.version !== ENTERPRISE_LIFECYCLE_REMINDER_VERSION)
    throw new Error(`invalid-low-cash-reminder:version:${String(policy.version)}`);
  if (policy.mode !== 'remind-only') throw new Error('invalid-low-cash-reminder:mode');
  if (
    typeof policy.threshold !== 'number' ||
    !Number.isFinite(policy.threshold) ||
    policy.threshold < 0
  )
    throw new Error('invalid-low-cash-reminder:threshold');
  if (policy.visibleTo !== 'owner-only') throw new Error('invalid-low-cash-reminder:visibility');
  if (policy.consequences !== 'none') throw new Error('invalid-low-cash-reminder:consequences');
}
