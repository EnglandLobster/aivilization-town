/**
 * The enterprise lifecycle "remind-only" mechanism (W2a Track H, RFC §4 D18).
 *
 * A county-v2 enterprise policy omits `solvency`, so no cadence ever closes a firm on a cash
 * threshold. This mechanism produces a private low-cash fact instead: the owner sees it, nobody
 * else does, and nothing follows from it. The legacy `auto-close` policy and its byte-for-byte
 * behaviour are untouched; this file is a separate branch that only runs when a town carries the
 * frozen `remind-only` policy.
 *
 * Pure: no I/O, no wall clock, no randomness.
 */
import type { EnterpriseState } from './model';
import { assertLowCashReminderPolicy, type LowCashReminderPolicy } from './lifecycleReminder';

/** One private reminder fact; only the owner may see it. */
export type LowCashReminder = {
  readonly enterpriseId: string;
  readonly ownerAgentId: string;
  readonly at: number;
  readonly balance: number;
  readonly threshold: number;
};

/**
 * Evaluate one enterprise at one instant. It never changes status, balance or any other state:
 * below the threshold it returns a reminder, otherwise `undefined`. A reminder already written at
 * or after `at` is not written again, so a repeated scan at the same instant is idempotent.
 */
export function evaluateLowCashReminder(input: {
  readonly enterprise: EnterpriseState;
  readonly policy: LowCashReminderPolicy;
  readonly at: number;
  readonly lastRemindedAt?: number;
}): LowCashReminder | undefined {
  assertLowCashReminderPolicy(input.policy);
  if (input.policy.mode !== 'remind-only') return undefined;
  if (!Number.isSafeInteger(input.at) || input.at < 0) return undefined;
  if (input.enterprise.status === 'bankrupt' || input.enterprise.status === 'closed')
    return undefined;
  if (input.enterprise.balance >= input.policy.threshold) return undefined;
  if (input.lastRemindedAt !== undefined && input.at <= input.lastRemindedAt) return undefined;
  return {
    enterpriseId: input.enterprise.enterpriseId,
    ownerAgentId: input.enterprise.ownerAgentId,
    at: input.at,
    balance: input.enterprise.balance,
    threshold: input.policy.threshold,
  };
}

/** True only for the owner. The reminder is never public. */
export function lowCashReminderVisibleTo(reminder: LowCashReminder, viewerId: string): boolean {
  return reminder.ownerAgentId === viewerId;
}
