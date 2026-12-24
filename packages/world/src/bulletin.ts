/**
 * Versioned town-bulletin policy. Settlement is event-sourced (BulletinScheduled /
 * BulletinPosted); the policy only versions the rules and tunes the
 * high-priority preemption reaction. Opt-in via the town-bulletin switch:
 * without the policy the post/issue commands are rejected and no bulletin
 * state or events exist.
 */
export type TownBulletinPolicy = {
  readonly policyVersion: string;
  /** ScheduledIntention priority used for high-priority bulletin preemption. */
  readonly highPriorityIntentionPriority: number;
  /** Reaction window (wall ms) for the high-priority bulletin intention. */
  readonly highPriorityReactionWindowMs: number;
};
