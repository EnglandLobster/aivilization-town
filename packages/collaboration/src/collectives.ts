import { refusal, type RefusalReason } from '@aivilization/sim-core';
import {
  assertCollectivesPolicy,
  canReadCollectiveDecision,
  collectiveId,
  collectiveOperable,
  emptyCollectivesState,
  type CollectiveApplication,
  type CollectiveCharter,
  type CollectiveConfiguration,
  type CollectiveDecision,
  type CollectiveEvent,
  type CollectiveResourceAction,
  type CollectiveResult,
  type CollectivesState,
} from './collectiveModel';
const no = (reason: RefusalReason): CollectiveResult => ({ accepted: false, reason });
const yes = (...events: CollectiveEvent[]): CollectiveResult => ({ accepted: true, events });
const decisionEvent = (decision: CollectiveDecision): CollectiveEvent => ({
  type: 'CollectiveDecisionChanged',
  decision,
});
export function collectiveTally(d: CollectiveDecision) {
  const votes = d.voters.map((id) => d.votes[id]).filter((v) => v !== undefined);
  const yes = votes.filter((v) => v === 'yes').length;
  return {
    responses: votes.length,
    yes,
    no: votes.filter((v) => v === 'no').length,
    abstain: votes.filter((v) => v === 'abstain').length,
    passed: votes.length >= d.quorum && yes >= d.threshold,
  };
}
export function settleCollectiveDecision(
  d: CollectiveDecision,
  at: number,
): CollectiveDecision | undefined {
  if (d.status !== 'open') return undefined;
  const tally = collectiveTally(d);
  if (
    at < d.closesAt &&
    (d.timing === 'deadline' || (!tally.passed && tally.responses !== d.voters.length))
  )
    return undefined;
  return {
    ...d,
    status: tally.passed ? 'passed' : 'rejected',
    decidedAt: Math.min(at, d.closesAt),
    revision: d.revision + 1,
  };
}
export function collectiveExecutionRefusal(
  s: CollectivesState,
  d: CollectiveDecision,
  actorId: string,
  at: number,
): string | undefined {
  const c = s.charters[d.collectiveId];
  if (!c || c.status !== 'active') return 'collective-not-active';
  if (!c.members.includes(actorId) && !d.voters.includes(actorId))
    return 'collective-participant-required';
  if (d.status !== 'passed') return 'passed-decision-required';
  if (at >= d.executeBefore) return 'decision-execution-expired';
  if (c.version !== d.charterVersion) return 'collective-authority-version-changed';
  return undefined;
}
export function consumedCollectiveDecision(
  d: CollectiveDecision,
  actorId: string,
  at: number,
): CollectiveEvent {
  return decisionEvent({
    ...d,
    status: 'executed',
    revision: d.revision + 1,
    executedAt: at,
    executedBy: actorId,
  });
}
/** Only returns a proposed consumption event; the application commits it with the resource effect. */
export function authorizeCollectiveResourceExecution(input: {
  state: CollectivesState;
  actorId: string;
  id: string;
  expectedRevision: number;
  at: number;
}):
  | { accepted: false; reason: RefusalReason }
  | {
      accepted: true;
      collectiveId: string;
      action: CollectiveResourceAction;
      event: CollectiveEvent;
    } {
  const { state: s, actorId, id, expectedRevision, at } = input;
  const d = collectiveId(id) && Object.hasOwn(s.decisions, id) ? s.decisions[id] : undefined;
  if (!d || !canReadCollectiveDecision(s, d, actorId))
    return { accepted: false, reason: 'decision-not-found' };
  if (d.revision !== expectedRevision)
    return { accepted: false, reason: refusal('revision-conflict') };
  if (!Number.isSafeInteger(at) || at < 0) return { accepted: false, reason: 'invalid-time' };
  const reason = collectiveExecutionRefusal(s, d, actorId, at);
  if (reason) return { accepted: false, reason };
  if (d.action.kind !== 'resource')
    return { accepted: false, reason: 'resource-decision-required' };
  return {
    accepted: true,
    collectiveId: d.collectiveId,
    action: d.action,
    event: consumedCollectiveDecision(d, actorId, at),
  };
}
export function applyCollectiveEvent(
  s: CollectivesState | undefined,
  e: CollectiveEvent,
): CollectivesState {
  if (e.type === 'CollectivesEnabled') {
    if (s) throw new Error('collectives-already-enabled');
    return emptyCollectivesState(e.policy);
  }
  if (!s) throw new Error('collectives-not-enabled');
  if (e.type === 'CollectiveCharterChanged') {
    const c = e.charter;
    if (c.revision !== (s.charters[c.id]?.revision ?? 0) + 1)
      throw new Error('collective-revision-gap');
    return {
      ...s,
      charters: { ...s.charters, [c.id]: c },
      charterHistory: { ...s.charterHistory, [c.id]: [...(s.charterHistory[c.id] ?? []), c] },
    };
  }
  if (e.type === 'CollectiveApplicationChanged') {
    const p = e.application;
    const own = s.applications?.[p.collectiveId];
    if (p.revision !== (own?.[p.applicantId]?.revision ?? 0) + 1)
      throw new Error('collective-application-revision-gap');
    return {
      ...s,
      applications: { ...s.applications, [p.collectiveId]: { ...own, [p.applicantId]: p } },
    };
  }
  const d = e.decision;
  if (d.revision !== (s.decisions[d.id]?.revision ?? 0) + 1)
    throw new Error('collective-decision-revision-gap');
  return {
    ...s,
    decisions: { ...s.decisions, [d.id]: d },
    decisionHistory: { ...s.decisionHistory, [d.id]: [...(s.decisionHistory[d.id] ?? []), d] },
  };
}
