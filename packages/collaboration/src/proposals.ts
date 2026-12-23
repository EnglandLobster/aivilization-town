import { refusal } from '@aivilization/sim-core';
export const COLLABORATION_POLICY = {
  version: 'collaboration-v1',
  maxParticipants: 20,
  maxText: 8000,
} as const;
export type CollaborationPolicy = {
  version: 'collaboration-v1';
  maxParticipants: number;
  maxText: number;
};
export function assertCollaborationPolicy(p: CollaborationPolicy) {
  if (
    p.version !== 'collaboration-v1' ||
    [p.maxParticipants, p.maxText].some((n) => !Number.isSafeInteger(n) || n < 2)
  )
    throw new Error('invalid-collaboration-policy');
}
export type Proposal = {
  id: string;
  authorId: string;
  participants: readonly string[];
  terms: string;
  revision: number;
  termsRevision: number;
  consents: Readonly<Record<string, boolean>>;
  status: 'open' | 'accepted' | 'rejected' | 'withdrawn' | 'expired';
  at: number;
  expiresAt: number;
};
export type CommitmentStatement = {
  id: string;
  proposalId: string;
  authorId: string;
  kind: 'fulfilled' | 'disputed' | 'released';
  content: string;
  at: number;
};
export type CollaborationState = {
  policy: CollaborationPolicy;
  proposals: Readonly<Record<string, Proposal>>;
  history: Readonly<Record<string, readonly Proposal[]>>;
  statements: Readonly<Record<string, CommitmentStatement>>;
};
export type CollaborationEvent =
  | { type: 'CollaborationEnabled'; policy: CollaborationPolicy }
  | { type: 'ProposalChanged'; proposal: Proposal }
  | { type: 'CommitmentStatementRecorded'; statement: CommitmentStatement };
export function emptyCollaborationState(
  policy: CollaborationPolicy = COLLABORATION_POLICY,
): CollaborationState {
  assertCollaborationPolicy(policy);
  return { policy, proposals: {}, history: {}, statements: {} };
}
export function expireProposals(s: CollaborationState, at: number): CollaborationEvent[] {
  return Object.values(s.proposals)
    .filter((p) => p.status === 'open' && p.expiresAt <= at)
    .sort((a, b) => a.expiresAt - b.expiresAt || a.id.localeCompare(b.id, 'en'))
    .map((p) => ({
      type: 'ProposalChanged',
      proposal: { ...p, status: 'expired', revision: p.revision + 1 },
    }));
}
export function applyCollaborationEvent(
  s: CollaborationState | undefined,
  e: CollaborationEvent,
): CollaborationState {
  if (e.type === 'CollaborationEnabled') {
    if (s) throw new Error('collaboration-already-enabled');
    return emptyCollaborationState(e.policy);
  }
  if (!s) throw new Error('collaboration-not-enabled');
  if (e.type === 'CommitmentStatementRecorded')
    return { ...s, statements: { ...s.statements, [e.statement.id]: e.statement } };
  if (e.proposal.revision !== (s.proposals[e.proposal.id]?.revision ?? 0) + 1)
    throw new Error('proposal-revision-gap');
  return {
    ...s,
    proposals: { ...s.proposals, [e.proposal.id]: e.proposal },
    history: { ...s.history, [e.proposal.id]: [...(s.history[e.proposal.id] ?? []), e.proposal] },
  };
}
