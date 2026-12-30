import { refusal } from '@aivilization/sim-core';
import {
  assertPublicAction,
  assertPublicActionForTown,
  publicActionNeedsCatalogs,
  type PublicAction,
} from '@aivilization/governance';
import {
  mayVote,
  publicTermsCatalogsOf,
  residentPublicGovernanceCommand,
  type ResidentPublicGovernanceCommand,
  type WorldCommandPolicies,
} from '@aivilization/world';
import { officeNotFound, officeStepAdvice } from './publicOfficesView';
import type { OpenSocietyState, OpenSocietyManifest } from './types';
import type { ToolExecution } from './informationTools';
import { stringArg, numberArg, ToolRefusal } from './arguments';
import { digest } from './journal';
import { householdVoting, officeRefusal } from './gen2/townVoice';
import { issueCertificate, nextCertificateId } from '@aivilization/agreements';
import { RESIDENT_LENDER, townBondUnits } from '@aivilization/credit';
import { residentIdentity } from './residentIdentity';
export function executePublicGovernanceTool(
  s: OpenSocietyState,
  m: OpenSocietyManifest,
  policies: WorldCommandPolicies,
  actorId: string,
  name: string,
  args: Record<string, unknown>,
  requestId: string,
): ToolExecution {
  const state = s.world.publicGovernance;
  if (!state) throw new ToolRefusal('public-governance-not-enabled');
  const a = state.authority,
    at = s.world.clock.now,
    result = (data: unknown): ToolExecution => ({ data, effects: {} });
  const id = stringArg(args, 'id');
  let command: ResidentPublicGovernanceCommand;
  // town-voice-v1: one ballot per household, held by its first living adult, whoever of the
  // household casts it. What somebody proposes or objects to, stands for or does in office is theirs.
  const voice =
    m.townDefinition?.gen2?.governance === undefined ? undefined : householdVoting(s, m);
  let actor = actorId;
  if (voice !== undefined) {
    if (name === 'governance.stand') {
      const why = officeRefusal(s, actorId);
      if (why !== undefined)
        throw new ToolRefusal(refusal('public-office-hard-condition', { why }));
    } else if (name !== 'governance.act' && name !== 'governance.withdraw-candidacy') {
      const voter = voice.voterOf(actorId);
      if (voter === undefined)
        throw new ToolRefusal(
          refusal(mayVote(s.world, actorId) ? 'public-voter-not-eligible' : 'vote-not-yet'),
        );
      if (name !== 'governance.propose' && name !== 'governance.object') actor = voter;
    }
  }
  const castBy = actor === actorId ? {} : { castBy: actorId };
  const office = () => stringArg(args, 'office');
  const catalogs = publicTermsCatalogsOf(policies);
  if (name === 'governance.stand')
    command = { type: 'stand', officeId: office(), statement: stringArg(args, 'statement') };
  else if (name === 'governance.withdraw-candidacy')
    command = { type: 'withdraw-candidacy', officeId: office() };
  else if (name === 'governance.elect')
    command = {
      type: 'elect',
      officeId: office(),
      candidateId: stringArg(args, 'candidate'),
      ...castBy,
    };
  else if (name === 'governance.act') {
    const action = args.action;
    if (!action || typeof action !== 'object' || Array.isArray(action))
      throw new ToolRefusal(refusal('public-action-outside-grant-or-invalid'));
    // Validated in preparePublicOfficeAct: assertPublicAction checks every nested field and the grant.
    command = {
      type: 'act',
      officeId: office(),
      action: action as PublicAction,
      ...(args.text === undefined ? {} : { text: stringArg(args, 'text') }),
    };
  } else if (name === 'governance.propose') {
    // Validated envelope boundary: assertPublicAction checks every nested field, shape and grant.
    const action = args.action as PublicAction;
    try {
      assertPublicAction(action, a.grant);
      // Terms naming occupations or goods must name the town's (refused here as before).
      if (catalogs && publicActionNeedsCatalogs(action))
        assertPublicActionForTown(action, catalogs, a.grant);
    } catch {
      throw new ToolRefusal(refusal('public-action-outside-grant-or-invalid'));
    }
    command = {
      type: 'propose',
      id,
      text: stringArg(args, 'text'),
      action,
      closesAt: numberArg(args, 'closesAt'),
      expectedProcedureRevision: numberArg(args, 'expectedProcedureRevision'),
    };
  } else if (name === 'governance.object')
    command = {
      type: 'object',
      id,
      proposalId: stringArg(args, 'proposalId'),
      text: stringArg(args, 'text'),
    };
  else {
    const expectedRevision = numberArg(args, 'expectedRevision');
    if (name === 'governance.vote') {
      const choice = stringArg(args, 'choice');
      if (choice !== 'yes' && choice !== 'no' && choice !== 'abstain')
        throw new ToolRefusal('invalid-public-vote');
      command = { type: 'vote', id, expectedRevision, choice, ...castBy };
    } else if (name === 'governance.close') command = { type: 'close', id, expectedRevision };
    else if (name === 'governance.execute') command = { type: 'execute', id, expectedRevision };
    else throw new ToolRefusal('unknown-public-capability');
  }
  const d = residentPublicGovernanceCommand({
    projection: s.world,
    standingPolicies: policies,
    ...(catalogs === undefined ? {} : { catalogs }),
    ...(m.townDefinition?.gen2?.townRules === undefined
      ? {}
      : { townRules: m.townDefinition.gen2.townRules }),
    ...(m.townDefinition === undefined
      ? {}
      : { publicBorrowing: m.townDefinition.credit.publicBorrowing }),
    actorId: actor,
    command,
    ...(voice === undefined ? {} : { voters: voice.voters }),
    requestId: `public-${digest([actorId, requestId]).slice(0, 32)}`,
    simulationId: m.simulationId,
    nextSequence: s.worldSequence + 1,
  });
  if (!d.accepted) {
    if (d.reason === 'public-office-parameter-step-too-large' && command.type === 'act') {
      const advice = officeStepAdvice(s.world, policies, command.action);
      throw new ToolRefusal(d.reason, advice === undefined ? undefined : { stepAdvice: advice });
    }
    const advice: Record<string, unknown> = {};
    if (d.reason === 'public-proposal-revision-conflict' && 'id' in command) {
      const proposal = a.proposals[command.id];
      if (proposal !== undefined) advice.currentRevision = proposal.revision;
    } else if (
      d.reason === 'public-office-candidate-not-standing' &&
      command.type === 'elect' &&
      a.offices !== undefined
    ) {
      const seat = a.offices.seats[command.officeId];
      if (seat !== undefined)
        advice.candidates = Object.values(seat.candidates)
          .sort((l, r) => l.order - r.order)
          .map((c) => ({
            id: c.residentId,
            name: residentIdentity(s, m, c.residentId)?.displayName ?? c.residentId,
          }));
    }
    throw new ToolRefusal(
      d.reason === 'public-office-not-found' && a.offices ? officeNotFound(a.offices) : d.reason,
      Object.keys(advice).length === 0 ? undefined : advice,
    );
  }
  const loan =
    d.events[0]?.type === 'ResidentPublicGovernanceCommitted'
      ? d.events[0].payload.townBorrow?.borrowing
      : undefined;
  const publish = () => {
    if (loan?.lenderKind !== RESIDENT_LENDER) return {};
    if (!s.agreements) throw new ToolRefusal('agreements-not-enabled');
    const units = townBondUnits(loan.principalCents, loan.monthlyPaymentCents);
    const issue = issueCertificate({
      state: s.agreements,
      at,
      id: nextCertificateId(s.agreements.certificates),
      issuerId: 'public',
      kind: 'bond',
      priceCents: loan.principalCents / units,
      repayCents: loan.monthlyPaymentCents / units,
      unitsTotal: units,
      depositCents: 0,
      offerUntil: at + loan.monthLengthMs / 2,
      dueAt: loan.nextPaymentAt,
      text: loan.purpose.slice(0, 400),
      purpose: loan.project,
      billId: loan.proposalId!,
    });
    if (!issue.ok) throw new ToolRefusal(issue.reason);
    return { agreementEvents: issue.events };
  };
  const acted =
    d.events[0]?.type === 'ResidentPublicGovernanceCommitted'
      ? d.events[0].payload.events[0]
      : undefined;
  return {
    data: {
      id: acted?.type === 'PublicOfficeActed' ? acted.act.id : id || office(),
      // Announced, or waiting for its turn: when it takes effect.
      ...(acted?.type === 'PublicOfficeActed' && acted.act.effectiveAt !== undefined
        ? { effectiveAt: acted.act.effectiveAt }
        : {}),
      events: d.events.map((e) => ({ id: e.id, type: e.type })),
    },
    effects: { worldEvents: d.events, ...publish() },
  };
}
