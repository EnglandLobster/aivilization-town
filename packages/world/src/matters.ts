/**
 * Versioned social-matters policy.
 * Opt-in via the social-matters switch: without the policy every matter
 * command is rejected and no matter state or events exist.
 *
 * ACTIVE WHEN OPTED IN: routing,
 * adjudication, the agent-relevant decision-context view, obligation salience,
 * autonomous objective candidates, and canonical social-matter proposals are
 * wired end to end. Without this policy the context and proposer stay absent.
 */
export type SocialMattersPolicy = {
  readonly policyVersion: string;
  /** Default lifetime (simulation ms) before an unresolved matter expires. */
  readonly defaultExpiryMs: number;
};
