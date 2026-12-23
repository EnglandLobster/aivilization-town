/**
 * v2: no fixed member count (a charter must still fit one read, maxObjectChars); the founder quota
 * counts pending and active charters; only open decisions are capped.
 */
import { type RefusalReason } from '@aivilization/sim-core';
export const COLLECTIVES_POLICY = {
  version: 'resident-collectives-v2',
  maxCollectivesPerFounder: 20,
  maxOpenDecisions: 20,
  maxText: 8000,
  maxActionChars: 12000,
  maxObjectChars: 20000,
  maxHorizonMs: 30 * 86_400_000,
} as const;
export type CollectivesPolicy = { readonly version: 'resident-collectives-v2' } & {
  readonly [K in Exclude<keyof typeof COLLECTIVES_POLICY, 'version'>]: number;
};
export type CollectiveConfiguration = {
  readonly title: string;
  readonly terms: string;
  readonly members: readonly string[];
  readonly voters: readonly string[];
  readonly threshold: number;
  readonly quorum: number;
  readonly timing: 'deadline' | 'early';
  readonly revote: boolean;
  /**
   * public-registries-v1: the members list this collective in the town's association directory
   * (name, purpose as written, member count, founding time, how to apply). Absent: unlisted.
   */
  readonly listed?: true;
};
export type CollectiveCharter = CollectiveConfiguration & {
  readonly id: string;
  readonly founderId: string;
  readonly revision: number;
  readonly version: number;
  readonly consents: Readonly<
    Record<
      string,
      { readonly version: number; readonly accepted: boolean; readonly decisionId?: string }
    >
  >;
  readonly authorityDecisionId?: string;
  readonly status: 'pending' | 'active' | 'rejected' | 'withdrawn' | 'expired';
  readonly at: number;
  readonly expiresAt: number;
};
export type CollectiveAction =
  | { readonly kind: 'statement' }
  | { readonly kind: 'amend'; readonly configuration: CollectiveConfiguration }
  | {
      readonly kind: 'resource';
      readonly capability: string;
      readonly resourceId: string;
      readonly arguments: Readonly<Record<string, unknown>>;
    };
export type CollectiveDecision = {
  readonly id: string;
  readonly collectiveId: string;
  readonly authorId: string;
  readonly terms: string;
  readonly action: CollectiveAction;
  readonly charterVersion: number;
  readonly voters: readonly string[];
  readonly threshold: number;
  readonly quorum: number;
  readonly timing: CollectiveConfiguration['timing'];
  readonly revote: boolean;
  readonly votes: Readonly<Record<string, 'yes' | 'no' | 'abstain'>>;
  readonly joinConsents: Readonly<Record<string, boolean>>;
  readonly invitedMembers: readonly string[];
  readonly status: 'open' | 'passed' | 'rejected' | 'executed' | 'expired';
  readonly revision: number;
  readonly at: number;
  readonly closesAt: number;
  readonly executeBefore: number;
  readonly decidedAt?: number;
  readonly executedAt?: number;
  readonly executedBy?: string;
};
/**
 * public-registries-v1: a non-member's request, in their own words, to be admitted to a listed
 * collective. It grants nothing: admission is still an amendment the voters pass and the applicant
 * joins. One per applicant and collective; applying again replaces the text (next revision).
 */
export type CollectiveApplication = {
  readonly collectiveId: string;
  readonly applicantId: string;
  readonly content: string;
  readonly revision: number;
  readonly at: number;
};
export type CollectivesState = {
  readonly policy: CollectivesPolicy;
  readonly charters: Readonly<Record<string, CollectiveCharter>>;
  readonly charterHistory: Readonly<Record<string, readonly CollectiveCharter[]>>;
  readonly decisions: Readonly<Record<string, CollectiveDecision>>;
  readonly decisionHistory: Readonly<Record<string, readonly CollectiveDecision[]>>;
  /** By collective, then applicant; absent until the first application. */
  readonly applications?: Readonly<Record<string, Readonly<Record<string, CollectiveApplication>>>>;
};
export type CollectiveEvent =
  | { readonly type: 'CollectivesEnabled'; readonly policy: CollectivesPolicy }
  | { readonly type: 'CollectiveCharterChanged'; readonly charter: CollectiveCharter }
  | { readonly type: 'CollectiveDecisionChanged'; readonly decision: CollectiveDecision }
  | { readonly type: 'CollectiveApplicationChanged'; readonly application: CollectiveApplication };
export type CollectiveResult =
  | { accepted: true; events: readonly CollectiveEvent[] }
  | { accepted: false; reason: RefusalReason };
export type CollectiveResourceAction = Extract<CollectiveAction, { kind: 'resource' }>;
export const collectiveId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[A-Za-z0-9][A-Za-z0-9_:-]{0,95}$/.test(v) &&
  !Object.hasOwn(Object.prototype, v);
export const collectiveOperable = (c: CollectiveCharter) =>
  c.status === 'active' && c.voters.length >= c.quorum && c.voters.length >= c.threshold;
export const canReadCollectiveDecision = (
  s: CollectivesState,
  d: CollectiveDecision,
  actorId: string,
) =>
  d.authorId === actorId ||
  d.voters.includes(actorId) ||
  d.invitedMembers.includes(actorId) ||
  !!s.charters[d.collectiveId]?.members.includes(actorId);
export function assertCollectivesPolicy(p: CollectivesPolicy) {
  if (
    p.version !== 'resident-collectives-v2' ||
    Object.keys(COLLECTIVES_POLICY).some(
      (k) =>
        k !== 'version' &&
        (!Number.isSafeInteger(p[k as keyof CollectivesPolicy]) ||
          Number(p[k as keyof CollectivesPolicy]) < 1),
    )
  )
    throw new Error('invalid-collectives-policy');
}
export function emptyCollectivesState(
  policy: CollectivesPolicy = COLLECTIVES_POLICY,
): CollectivesState {
  assertCollectivesPolicy(policy);
  return { policy, charters: {}, charterHistory: {}, decisions: {}, decisionHistory: {} };
}
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
const keys = (v: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(v).length === expected.length && expected.every((k) => Object.hasOwn(v, k));
