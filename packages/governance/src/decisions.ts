import { refusal } from '@aivilization/sim-core';
import {
  livePublicProposals,
  isServingMayor,
  publicObjectionsOn,
  PUBLIC_GOVERNANCE_POLICY,
  type PublicGovernanceState,
  type PublicJurisdictionGrant,
  type PublicProcedure,
  type PublicCommand,
  type PublicDecision,
  type PublicProposal,
  type PublicGovernanceEvent,
  type PublicAction,
} from './model';
import {
  assertPublicAction,
  assertPublicGrant,
  assertPublicProcedure,
  publicEqual,
  publicId,
  publicText,
  publicTime,
} from './validation';
import { liveThreshold, type PublicResidency } from './electorate';
const no = (reason: string): PublicDecision => ({ accepted: false, reason });
const yes = (...events: PublicGovernanceEvent[]): PublicDecision => ({
  accepted: true,
  events: structuredClone(events),
});

/** Trusted scenario grant only; resident adapters must never expose this as a resident command. */
export function createPublicGovernanceState(
  grant: PublicJurisdictionGrant,
  procedure: PublicProcedure,
): PublicGovernanceState {
  assertPublicGrant(grant);
  assertPublicProcedure(procedure, grant);
  return {
    policy: { ...PUBLIC_GOVERNANCE_POLICY },
    grant: structuredClone(grant),
    procedure: structuredClone(procedure),
    procedureRevision: 1,
    proposals: {},
    objections: {},
  };
}
export function decidePublicCommand(
  s: PublicGovernanceState,
  actorId: string,
  at: number,
  c: PublicCommand,
  /** Whether a listed resident is alive; absent: everyone listed is. */
  alive: (id: string) => boolean = () => true,
  /**
   * public-electorate-live-v1: the residents actually present. Required by a live procedure;
   * absent for a fixed-roster town, whose behavior is unchanged.
   */
  residency?: PublicResidency,
): PublicDecision {
  const procedure =
    c.type === 'propose' || c.type === 'object'
      ? s.procedure
      : Object.hasOwn(s.proposals, c.id)
        ? s.proposals[c.id]!.procedure
        : undefined;
  const live = procedure?.electorateRule !== undefined;
  if (!publicTime(at) || !publicId(actorId)) return no(refusal('public-resident-required'));
  if (live) {
    if (!residency) return no(refusal('public-residency-required'));
    if (!residency.isResident(actorId)) return no(refusal('public-resident-required'));
  } else if (!s.grant.residents.includes(actorId)) return no(refusal('public-resident-required'));
  if (!publicId(c.id)) return no('invalid-public-id');
  if (c.type === 'propose') {
    const proposingLive = s.procedure.electorateRule !== undefined;
    if (c.action?.kind === 'town-borrow' && !isServingMayor(s, actorId, at))
      return no(refusal('public-office-holder-required'));
    if (proposingLive ? !residency!.isResident(actorId) : !s.procedure.electorate.includes(actorId))
      return no(refusal('public-proposer-not-eligible'));
    if (c.expectedProcedureRevision !== s.procedureRevision)
      return no(refusal('public-procedure-revision-conflict'));
    if (Object.hasOwn(s.proposals, c.id)) return no('public-proposal-id-exists');
    if (livePublicProposals(s, at) >= s.policy.maxLiveProposals)
      return no(refusal('public-proposal-limit'));
    try {
      assertPublicAction(c.action, s.grant);
    } catch {
      return no(refusal('public-action-outside-grant-or-invalid'));
    }
    if (
      !publicText(c.text) ||
      !publicTime(c.closesAt) ||
      c.closesAt - at < s.procedure.minimumVotingMs ||
      c.closesAt - at > s.procedure.maximumVotingMs ||
      !publicTime(c.closesAt + s.procedure.executionWindowMs)
    )
      return no('invalid-public-voting-window');
    if (c.action.kind === 'set-procedure' && c.action.expectedRevision !== s.procedureRevision)
      return no(refusal('public-procedure-revision-conflict'));
    if (c.action.kind === 'invalidate-decision' && !invalidationTargetCurrent(s, c.action))
      return no('public-invalidation-target-not-current');
    if (c.action.kind === 'remove-officer' && !officerCurrent(s, c.action))
      return no('public-officer-not-current');
    if (s.offices && c.id.startsWith('office-act-')) return no('public-proposal-id-reserved');
    const proposal: PublicProposal = {
      id: c.id,
      revision: 1,
      authorId: actorId,
      text: c.text,
      action: structuredClone(c.action),
      procedureRevision: s.procedureRevision,
      procedure: structuredClone(
        proposingLive
          ? {
              ...s.procedure,
              electorate: [...new Set(residency!.residents())].sort(),
            }
          : s.procedure,
      ),
      createdAt: at,
      closesAt: c.closesAt,
      expiresAt: c.closesAt + s.procedure.executionWindowMs,
      votes: {},
      voteChanges: {},
      status: 'voting',
    };
    return yes({ type: 'PublicProposalOpened', proposal });
  }
  if (c.type === 'object') {
    if (!publicId(c.proposalId) || at < (s.proposals[c.proposalId]?.createdAt ?? Infinity))
      return no('public-objection-needs-existing-proposal-and-text');
    if (!s.proposals[c.proposalId] || !publicText(c.text))
      return no('public-objection-needs-existing-proposal-and-text');
    if (Object.hasOwn(s.objections, c.id)) return no('public-objection-id-exists');
    if (publicObjectionsOn(s, c.proposalId) >= s.policy.maxObjectionsPerProposal)
      return no(refusal('public-objection-limit'));
    return yes({
      type: 'PublicObjectionRecorded',
      objection: { id: c.id, proposalId: c.proposalId, actorId, text: c.text, at },
    });
  }
  const p = s.proposals[c.id];
  if (!p) return no(refusal('public-proposal-not-found'));
  if (p.revision !== c.expectedRevision) return no(refusal('public-proposal-revision-conflict'));
  if (at < p.createdAt) return no('invalid-public-time');
  if (p.status !== 'voting') return no(refusal('public-voting-closed'));
  if (c.type === 'withdraw') {
    if (actorId !== p.authorId) return no(refusal('public-author-required'));
    if (at >= p.closesAt) return no(refusal('public-withdrawal-deadline-passed'));
    return yes({
      type: 'PublicProposalWithdrawn',
      proposalId: p.id,
      previousRevision: p.revision,
      actorId,
      at,
    });
  }
  if (c.type === 'vote') {
    if (at < (p.votes[actorId]?.at ?? p.createdAt)) return no('invalid-public-time');
    if (!p.procedure.electorate.includes(actorId)) return no(refusal('public-voter-not-eligible'));
    if (p.procedure.electorateRule && !residency?.isResident(actorId))
      return no(refusal('public-voter-not-eligible'));
    if (at >= p.closesAt) return no(refusal('public-voting-deadline-passed'));
    if (!['yes', 'no', 'abstain'].includes(c.choice)) return no(refusal('invalid-public-vote'));
    if (p.votes[actorId] && !p.procedure.allowVoteChanges)
      return no(refusal('public-vote-change-disabled'));
    if ((p.voteChanges[actorId] ?? 0) >= s.policy.maxVoteChanges)
      return no(refusal('public-vote-change-limit'));
    return yes({
      type: 'PublicVoteRecorded',
      proposalId: p.id,
      previousRevision: p.revision,
      vote: {
        actorId,
        choice: c.choice,
        at,
        ...(c.castBy === undefined ? {} : { castBy: c.castBy }),
      },
    });
  }
  if (at < p.closesAt) return no(refusal('public-voting-still-open'));
  const counts = { yes: 0, no: 0, abstain: 0 },
    living = { yes: 0, no: 0, abstain: 0 };
  const rule = p.procedure.electorateRule;
  if (rule) {
    if (!residency) return no(refusal('public-residency-required'));
    for (const v of Object.values(p.votes)) {
      counts[v.choice]++;
      if (residency.isResident(v.actorId)) living[v.choice]++;
    }
    const electorate = p.procedure.electorate.filter((id) => residency.isResident(id)).length;
    const turnout = living.yes + living.no + living.abstain;
    return yes({
      type: 'PublicBallotClosed',
      proposalId: p.id,
      previousRevision: p.revision,
      actorId,
      at,
      approved:
        turnout >= liveThreshold(rule.turnoutShare, electorate) &&
        living.yes >= liveThreshold(rule.yesShare, electorate),
      counts,
      living: { electorate, counts: living },
    });
  }
  for (const v of Object.values(p.votes)) {
    counts[v.choice]++;
    if (alive(v.actorId)) living[v.choice]++;
  }
  // The dead stop counting: their ballots on an open question, and their place in the electorate.
  // A threshold the living can no longer reach is lowered to their number (at least 1).
  const electorate = p.procedure.electorate.filter(alive).length;
  const anyDead = electorate !== p.procedure.electorate.length;
  const cap = (n: number) => (anyDead ? Math.max(1, Math.min(n, electorate)) : n);
  return yes({
    type: 'PublicBallotClosed',
    proposalId: p.id,
    previousRevision: p.revision,
    actorId,
    at,
    approved:
      living.yes + living.no + living.abstain >= cap(p.procedure.minimumTurnout) &&
      living.yes >= cap(p.procedure.minimumYes),
    counts,
    ...(anyDead ? { living: { electorate, counts: living } } : {}),
  });
}

/** No effects yet: application must check current target revision and commit its real effect atomically with completion. */
export function preparePublicExecution(
  s: PublicGovernanceState,
  actorId: string,
  at: number,
  id: string,
  expectedRevision: number,
  /** public-electorate-live-v1: with a residency fact, the 'electorate' executor set is the snapshot still in town. */
  residency?: PublicResidency,
) {
  const p = s.proposals[id];
  const rejected = (reason: string) => ({ accepted: false as const, reason });
  if (!p || p.revision !== expectedRevision)
    return rejected(refusal('public-proposal-revision-conflict'));
  if (!publicTime(at) || at < (p.closedAt ?? p.closesAt) || at >= p.expiresAt)
    return rejected('public-decision-outside-execution-window');
  if (p.status !== 'approved') return rejected('public-decision-not-approved');
  if (p.procedureRevision !== s.procedureRevision)
    return rejected('public-decision-procedure-superseded');
  const executors =
    p.procedure.executors === 'electorate'
      ? p.procedure.electorateRule && residency
        ? p.procedure.electorate.filter((voter) => residency.isResident(voter))
        : p.procedure.electorate
      : p.procedure.executors;
  if (!executors.includes(actorId)) return rejected('public-executor-not-authorized');
  return {
    accepted: true as const,
    proposal: structuredClone(p),
    action: structuredClone(p.action),
  };
}
export function completePublicExecution(
  s: PublicGovernanceState,
  actorId: string,
  at: number,
  id: string,
  expectedRevision: number,
  effectIds: readonly string[],
  residency?: PublicResidency,
): PublicDecision {
  const ready = preparePublicExecution(s, actorId, at, id, expectedRevision, residency);
  if (!ready.accepted) return ready;
  if (
    !effectIds.length ||
    effectIds.length > 32 ||
    new Set(effectIds).size !== effectIds.length ||
    !effectIds.every(publicId)
  )
    return no('public-execution-effects-required');
  const a = ready.action;
  const effects: PublicGovernanceEvent[] = [
    {
      type: 'PublicDecisionExecuted',
      proposalId: id,
      previousRevision: expectedRevision,
      actorId,
      at,
      effectIds,
    },
  ];
  if (a.kind === 'set-procedure') {
    if (a.expectedRevision !== s.procedureRevision)
      return no(refusal('public-procedure-revision-conflict'));
    if (publicEqual(a.terms, s.procedure)) return no(refusal('public-procedure-unchanged'));
    effects.push({
      type: 'PublicProcedureChanged',
      proposalId: id,
      previousRevision: s.procedureRevision,
      procedure: a.terms,
    });
  }
  if (a.kind === 'invalidate-decision') {
    if (!invalidationTargetCurrent(s, a)) return no('public-invalidation-target-not-current');
    const act = s.offices?.acts[a.proposalId];
    effects.push(
      act && !Object.hasOwn(s.proposals, a.proposalId)
        ? {
            type: 'PublicOfficeActInvalidated',
            actId: act.id,
            previousRevision: act.revision,
            byProposalId: id,
          }
        : {
            type: 'PublicDecisionInvalidated',
            proposalId: a.proposalId,
            previousRevision: a.expectedRevision,
            byProposalId: id,
          },
    );
  }
  if (a.kind === 'remove-officer') {
    if (!officerCurrent(s, a)) return no('public-officer-not-current');
    const seat = s.offices!.seats[a.officeId]!;
    effects.push({
      type: 'PublicOfficerRemoved',
      officeId: a.officeId,
      holderId: a.holderId,
      byProposalId: id,
      at,
      previousSeatRevision: seat.revision,
      electionClosesAt: Math.min(seat.electionClosesAt, at + s.offices!.policy.vacancyCloseAfterMs),
    });
  }
  return yes(...effects);
}
/** An approved, unused voted decision, or an office act still in force (public-offices-v1). */
function invalidationTargetCurrent(
  s: PublicGovernanceState,
  a: Extract<PublicAction, { kind: 'invalidate-decision' }>,
): boolean {
  const target = Object.hasOwn(s.proposals, a.proposalId) ? s.proposals[a.proposalId] : undefined;
  if (target) return target.status === 'approved' && target.revision === a.expectedRevision;
  const act =
    s.offices && Object.hasOwn(s.offices.acts, a.proposalId)
      ? s.offices.acts[a.proposalId]
      : undefined;
  return (
    !!act &&
    (act.status === 'in-force' || act.status === 'pending-notice') &&
    act.revision === a.expectedRevision
  );
}
function officerCurrent(
  s: PublicGovernanceState,
  a: Extract<PublicAction, { kind: 'remove-officer' }>,
): boolean {
  const seat =
    s.offices && Object.hasOwn(s.offices.seats, a.officeId)
      ? s.offices.seats[a.officeId]
      : undefined;
  return seat?.holder?.residentId === a.holderId;
}
