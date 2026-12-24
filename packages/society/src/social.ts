import type { AgentId } from '@aivilization/sim-core';

export type SocialRelationLabel =
  | 'hostile'
  | 'strained'
  | 'acquaintance'
  | 'friend'
  | 'close-friend'
  | 'best-friend';

export type SocialRelationState = {
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly relationScore: number;
  readonly attitudeScore: number;
  readonly relationLabel: SocialRelationLabel;
  readonly interactionCount: number;
  readonly lastInteractionSummary: string | null;
};

export type SocialRelationKey = `${string}->${string}`;
export const SOCIAL_RELATION_DECAY_POLICY_VERSION = 'social-relation-decay-v1';
export const RESOURCE_TRANSFER_SOCIAL_OUTCOME_POLICY_VERSION =
  'resource-transfer-social-outcome-v1';

const SOCIAL_RELATION_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1_000;
const SOCIAL_ATTITUDE_HALF_LIFE_MS = 2 * 24 * 60 * 60 * 1_000;

export type DirectionalSocialOutcome = {
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly relationDelta: number;
  readonly attitudeDelta: number;
  readonly signals: readonly string[];
  /**
   * Present only under the severity-weighted policy (conversation-outcome-v3): the severity each
   * counted signal was applied with, in the same order as `signals`.
   */
  readonly signalSeverities?: readonly {
    readonly signal: string;
    readonly severity: number;
  }[];
};

export function decaySocialRelation(
  relation: SocialRelationState,
  elapsedMs: number,
): SocialRelationState {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) {
    throw new Error('social relation elapsedMs must be non-negative finite');
  }
  if (elapsedMs === 0) {
    return relation;
  }
  const relationScore = decayScore(relation.relationScore, elapsedMs, SOCIAL_RELATION_HALF_LIFE_MS);
  const attitudeScore = decayScore(relation.attitudeScore, elapsedMs, SOCIAL_ATTITUDE_HALF_LIFE_MS);
  return {
    ...relation,
    relationScore,
    attitudeScore,
    relationLabel: classifyRelation(relationScore),
  };
}

export function evaluateResourceTransferSocialOutcome(input: {
  readonly recipientAgentId: AgentId;
  readonly providerAgentId: AgentId;
  readonly quantity: number;
}): DirectionalSocialOutcome & {
  readonly policyVersion: typeof RESOURCE_TRANSFER_SOCIAL_OUTCOME_POLICY_VERSION;
} {
  if (input.recipientAgentId === input.providerAgentId) {
    throw new Error('resource transfer participants must differ');
  }
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) {
    throw new Error('resource transfer quantity must be positive finite');
  }
  const scale = Math.log2(1 + input.quantity);
  return {
    policyVersion: RESOURCE_TRANSFER_SOCIAL_OUTCOME_POLICY_VERSION,
    sourceAgentId: input.recipientAgentId,
    targetAgentId: input.providerAgentId,
    relationDelta: Number(Math.min(0.12, 0.03 + 0.02 * scale).toFixed(6)),
    attitudeDelta: Number(Math.min(0.15, 0.04 + 0.025 * scale).toFixed(6)),
    signals: ['resource-help-received'],
  };
}

export function applySocialInteraction(input: {
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
  readonly current?: SocialRelationState;
  readonly relationDelta: number;
  readonly attitudeDelta: number;
  readonly summary: string;
}): SocialRelationState {
  createDirectedSocialRelationKey(input);
  assertBoundedDelta(input.relationDelta, 'relationDelta');
  assertBoundedDelta(input.attitudeDelta, 'attitudeDelta');

  const summary = input.summary.trim();
  if (summary.length === 0) {
    throw new Error('social interaction summary must not be empty');
  }

  const relationScore = clampScore((input.current?.relationScore ?? 0) + input.relationDelta);
  const attitudeScore = clampScore((input.current?.attitudeScore ?? 0) + input.attitudeDelta);

  return {
    sourceAgentId: input.sourceAgentId,
    targetAgentId: input.targetAgentId,
    relationScore,
    attitudeScore,
    relationLabel: classifyRelation(relationScore),
    interactionCount: (input.current?.interactionCount ?? 0) + 1,
    lastInteractionSummary: summary,
  };
}

export function classifyRelation(relationScore: number): SocialRelationLabel {
  assertFiniteNumber(relationScore, 'relationScore');
  if (relationScore <= -0.5) {
    return 'hostile';
  }
  if (relationScore < 0) {
    return 'strained';
  }
  if (relationScore < 0.3) {
    return 'acquaintance';
  }
  if (relationScore < 0.6) {
    return 'friend';
  }
  if (relationScore < 0.85) {
    return 'close-friend';
  }
  return 'best-friend';
}

export function createDirectedSocialRelationKey(input: {
  readonly sourceAgentId: AgentId;
  readonly targetAgentId: AgentId;
}): SocialRelationKey {
  if (input.sourceAgentId === input.targetAgentId) {
    throw new Error('social relation target must differ from source');
  }
  return `${input.sourceAgentId}->${input.targetAgentId}`;
}

function clampScore(value: number): number {
  assertFiniteNumber(value, 'score');
  return Math.max(-1, Math.min(1, value));
}

function decayScore(score: number, elapsedMs: number, halfLifeMs: number): number {
  assertFiniteNumber(score, 'social relation score');
  return Number((score * 2 ** (-elapsedMs / halfLifeMs)).toFixed(12));
}

function assertBoundedDelta(value: number, name: string): void {
  if (!Number.isFinite(value) || value < -1 || value > 1) {
    throw new Error(`${name} must be within [-1, 1]`);
  }
}

function assertFiniteNumber(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new Error(`${name} must be finite`);
  }
}
