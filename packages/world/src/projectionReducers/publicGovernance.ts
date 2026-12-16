import { floorCents } from '@aivilization/economy';
import { applyPremisesProjection } from './premises';
import type { PrincipalCollectivePort } from '../principalCollectivePort';
import { applyMaterialsProjection } from './materials';
import { applyWorldPrincipalControl } from '../resourcePrincipals';
import { applyPublicHousingActivation, applyApprovedHousing } from '../publicHousing';
import {
  PUBLIC_GOVERNANCE_POLICY,
  createPublicGovernanceState,
  applyPublicGovernanceEvent,
  liveThreshold,
  officeActAuthorization,
  officeChecksOf,
  officePaidWithinDay,
  officePaymentBenefitsHolder,
  publicEqual,
  type PublicGovernanceEvent,
  type PublicOfficeAct,
  type PublicProposal,
} from '@aivilization/governance';
import { assertValidTownGovernancePolicy } from '@aivilization/society';
import type { WorldProjection } from '../projection';
import type { WorldEvent, GovernancePolicyChangedPayload } from '../events';
import { publicPolicyCommand } from '../publicPolicyAction';
import { applyEnactedGovernancePolicy } from './governance';
import { applyPublicEmploymentActivation, applyApprovedEmployment } from '../publicEmployment';
import { applyPublicPayment } from '../publicPayment';
import {
  applyImmigrationAction,
  applyPublicBankAction,
  officeActRestoration,
  standingSetting,
} from '../publicOffices';
import { invalidatedOfficeAct, publicOfficeActContext } from '../residentPublicGovernance';
import { applyReliefAction } from '../publicRelief';
import { readW2bProjection, writeW2bProjection } from '../w2bSidecar';
import { applyStateOwnedGovernanceTerms } from '../stateOwned';
import { writeTownRule } from '../townRules';
import { applyTransitAction } from '../publicTransit';
import { applyServicesAction } from '../publicServices';
import { applyLogisticsAction } from '../residentLogistics';
import { applyCourtRulingEffect, applyCourtsAction } from '../publicCourts';

export function applyResidentPublicGovernanceProjection(
  w: WorldProjection,
  e: WorldEvent,
  collective?: PrincipalCollectivePort,
): WorldProjection | undefined {
  const activation = applyPublicHousingActivation(w, e) ?? applyPublicEmploymentActivation(w, e);
  if (activation) return activation;
  if (e.type === 'ResidentPublicGovernanceEnabled') {
    if (
      w.publicGovernance ||
      !publicEqual(e.payload.policy, PUBLIC_GOVERNANCE_POLICY) ||
      e.payload.grant.residents.some((id) => !w.agents[id])
    )
      throw Error('invalid-public-governance-activation');
    assertValidTownGovernancePolicy(e.payload.institutionPolicy);
    return {
      ...w,
      publicGovernance: {
        authority: createPublicGovernanceState(e.payload.grant, e.payload.procedure),
        institutionPolicy: structuredClone(e.payload.institutionPolicy),
      },
    };
  }
  if (e.type !== 'ResidentPublicGovernanceCommitted') return undefined;
  const current = w.publicGovernance;
  if (
    !current ||
    e.payload.policyVersion !== PUBLIC_GOVERNANCE_POLICY.version ||
    !e.payload.events.length ||
    e.payload.events.length > 2
  )
    throw Error('invalid-public-governance-commit');
  const [first, second] = e.payload.events;
  if (!first) throw Error('empty-public-governance-commit');
  const noticeInForce = first.type === 'PublicOfficeNoticeEnded' && first.outcome === 'in-force';
  const executes =
    first.type === 'PublicDecisionExecuted' ||
    (first.type === 'PublicOfficeActed' && first.act.status === 'in-force') ||
    noticeInForce;
  if (
    !executes &&
    (second ||
      e.payload.materialCommit ||
      e.payload.premisesCommit ||
      e.payload.principalChange ||
      e.payload.policyChange ||
      e.payload.employmentChange ||
      e.payload.housingChange ||
      e.payload.publicPayment ||
      e.payload.bankChange ||
      e.payload.immigrationChange ||
      e.payload.reliefChange ||
      e.payload.transitChange ||
      e.payload.servicesChange ||
      e.payload.logisticsChange ||
      e.payload.courtsChange ||
      e.payload.courtRuling)
  )
    throw Error('unapproved-public-effects');
  if ((first.type === 'PublicOfficeActed' || first.type === 'PublicOfficeNoticeEnded') && second)
    throw Error('unapproved-public-effects');
  // public-electorate-live-v1: a live proposal's snapshot and result are world facts. Recompute
  // them from the agents before the commit so a tampered snapshot or `approved` is refused.
  const liveFacts = (authority: typeof current.authority, event: PublicGovernanceEvent): void => {
    if (event.type === 'PublicProposalOpened' && event.proposal.procedure.electorateRule) {
      // The electorate is the residents in town, or (a household town) one living member per
      // household: either way sorted, without repeats, and only people in town.
      const snapshot = event.proposal.procedure.electorate;
      const sorted = [...snapshot].sort();
      if (
        snapshot.length === 0 ||
        !publicEqual(snapshot, sorted) ||
        new Set(snapshot).size !== snapshot.length ||
        !snapshot.every((id) => Object.hasOwn(w.agents, id))
      )
        throw Error('public-electorate-snapshot-mismatch');
    }
    if (event.type === 'PublicBallotClosed') {
      const proposal = authority.proposals[event.proposalId];
      const rule = proposal?.procedure.electorateRule;
      if (!proposal || !rule) return;
      const living = { yes: 0, no: 0, abstain: 0 };
      for (const vote of Object.values(proposal.votes))
        if (Object.hasOwn(w.agents, vote.actorId)) living[vote.choice]++;
      const electorate = proposal.procedure.electorate.filter((id) =>
        Object.hasOwn(w.agents, id),
      ).length;
      const turnout = living.yes + living.no + living.abstain;
      const approved =
        turnout >= liveThreshold(rule.turnoutShare, electorate) &&
        living.yes >= liveThreshold(rule.yesShare, electorate);
      if (
        !event.living ||
        !publicEqual(event.living, { electorate, counts: living }) ||
        event.approved !== approved
      )
        throw Error('public-ballot-live-result-mismatch');
    }
  };
  let checked = current.authority;
  for (const event of e.payload.events) {
    liveFacts(checked, event);
    checked = applyPublicGovernanceEvent(checked, event);
  }
  let next = w;
  if (executes) {
    let decided: PublicProposal | undefined;
    if (first.type === 'PublicDecisionExecuted')
      decided = current.authority.proposals[first.proposalId];
    else if (first.type === 'PublicOfficeActed')
      decided = officeActAuthorization(current.authority, first.act);
    else if (first.type === 'PublicOfficeNoticeEnded') {
      const pending = current.authority.offices?.acts[first.actId];
      if (!pending) throw Error('public-office-notice-target-missing');
      if (first.outcome === 'in-force') {
        // Every published act takes effect only on the world at its deadline: the holder must
        // still hold that seat, strictly inside the term. This covers setting acts as well as pay.
        if (!current.authority.offices) throw Error('public-office-notice-holder-mismatch');
        const office = current.authority.offices;
        const seat = office.seats[pending.officeId];
        if (
          !seat?.holder ||
          seat.holder.residentId !== pending.holderId ||
          !Object.hasOwn(w.agents, pending.holderId) ||
          !(seat.holder.since <= first.at && first.at < seat.holder.until)
        )
          throw Error('public-office-notice-holder-mismatch');
      }
      if (first.outcome === 'in-force' && pending.action.kind === 'pay') {
        // A published payment is a new decision on the world at its deadline: the current
        // beneficiary relation must be clear and the actual 24h payments must leave room.
        const office = current.authority.offices;
        if (!office) throw Error('public-office-notice-holder-mismatch');
        const checks = officeChecksOf(office.policy);
        if (!checks) throw Error('public-office-notice-checks-missing');
        const context = publicOfficeActContext(
          {
            projection: w,
            ...(collective?.members ? { memberCollectives: collective.members } : {}),
          },
          pending.holderId,
        );
        if (officePaymentBenefitsHolder(pending.holderId, pending.action.recipient, context))
          throw Error('public-office-notice-beneficiary-mismatch');
        const cap = floorCents(checks.maxDailyPayShare * Math.max(0, context.treasury));
        if (officePaidWithinDay(office, pending.officeId, first.at) + pending.action.amount > cap)
          throw Error('public-office-notice-daily-limit');
      }
      decided = officeActAuthorization(current.authority, pending);
    }
    // Invalidating an office act carries the restoring effect of the setting it replaced.
    const act =
      first.type === 'PublicDecisionExecuted' && decided?.action.kind === 'invalidate-decision'
        ? invalidatedOfficeAct(current.authority, decided.action.proposalId)
        : undefined;
    const restoration = act && officeActRestoration(w, act);
    if (restoration && !restoration.accepted) throw Error('public-office-restoration-mismatch');
    if (
      act &&
      (second?.type !== 'PublicOfficeActInvalidated' || second.byProposalId !== decided!.id)
    )
      throw Error('public-procedure-effect-kind-mismatch');
    const p =
      decided && restoration?.accepted && restoration.action
        ? { ...decided, action: restoration.action }
        : decided;
    // A recorded act must be the act its effects were decided for.
    if (
      first.type === 'PublicOfficeActed' &&
      (first.act.at !== first.at ||
        (!publicEqual(first.act.replaced, standingSetting(w, first.act.action.kind)?.action) &&
          !standingSettingFromSeed(w, first.act)))
    )
      throw Error('public-office-act-replaced-mismatch');
    if (
      first.type === 'PublicOfficeNoticeEnded' &&
      first.outcome === 'in-force' &&
      first.replaced
    ) {
      const pending = current.authority.offices!.acts[first.actId]!;
      if (
        !publicEqual(first.replaced, standingSetting(w, pending.action.kind)?.action) &&
        !standingSettingFromSeed(w, { ...pending, replaced: first.replaced })
      )
        throw Error('public-office-act-replaced-mismatch');
    }
    const actorId = 'actorId' in first ? first.actorId : (p?.authorId ?? '');
    const effectSecond = act ? undefined : second;
    if (e.payload.premisesCommit && p?.action.kind !== 'manage-resource')
      throw Error('unapproved-public-premises-effect');
    if (e.payload.materialCommit && p?.action.kind !== 'manage-resource')
      throw Error('unapproved-public-material-effect');
    if (e.payload.principalChange && p?.action.kind !== 'control-resource')
      throw Error('unapproved-public-principal-effect');
    if (e.payload.housingChange && p?.action.kind !== 'set-housing')
      throw Error('unapproved-public-housing-effect');
    if (e.payload.employmentChange && p?.action.kind !== 'set-employment')
      throw Error('unapproved-public-employment-effect');
    if (!!e.payload.publicPayment !== (p?.action.kind === 'pay'))
      throw Error('unapproved-public-payment-effect');
    if (!!e.payload.bankChange !== (p?.action.kind === 'set-bank'))
      throw Error('unapproved-public-bank-effect');
    if (!!e.payload.immigrationChange !== (p?.action.kind === 'set-immigration'))
      throw Error('unapproved-public-immigration-effect');
    if (!!e.payload.reliefChange !== (p?.action.kind === 'set-relief'))
      throw Error('unapproved-public-relief-effect');
    if (!!e.payload.transitChange !== (p?.action.kind === 'set-transit'))
      throw Error('unapproved-public-transit-effect');
    if (!!e.payload.servicesChange !== (p?.action.kind === 'set-services'))
      throw Error('unapproved-public-services-effect');
    if (!!e.payload.logisticsChange !== (p?.action.kind === 'set-logistics'))
      throw Error('unapproved-public-logistics-effect');
    if (!!e.payload.courtsChange !== (p?.action.kind === 'set-courts'))
      throw Error('unapproved-public-courts-effect');
    if (!!e.payload.courtRuling !== (p?.action.kind === 'rule-case'))
      throw Error('unapproved-court-ruling-effect');
    const effectIds =
      first.type === 'PublicOfficeActed'
        ? first.act.effectIds
        : first.type === 'PublicOfficeNoticeEnded'
          ? [e.id]
          : first.effectIds;
    if (!p || first.at !== w.clock.now || !publicEqual(effectIds, [e.id]))
      throw Error('public-effect-proof-mismatch');
    const command = publicPolicyCommand(current.authority.grant.id, p, actorId);
    if (p.action.kind === 'manage-resource') {
      if (
        effectSecond ||
        e.payload.policyChange ||
        e.payload.housingChange ||
        e.payload.employmentChange ||
        e.payload.principalChange ||
        !e.payload.materialCommit === !e.payload.premisesCommit
      )
        throw Error('public-material-effect-mismatch');
      const execution = { proposalId: p.id, proposalRevision: p.revision };
      if (e.payload.premisesCommit) {
        const receipts = e.payload.premisesCommit.events.filter(
            (v) => v.type === 'PremisesPrincipalOperationRecorded',
          ),
          proof =
            receipts[0]?.type === 'PremisesPrincipalOperationRecorded'
              ? receipts[0].receipt.authorization
              : undefined;
        if (
          receipts.length !== 1 ||
          !proof ||
          proof.actorId !== actorId ||
          proof.source.kind !== 'public' ||
          proof.source.proposalId !== p.id ||
          !publicEqual(proof.request, p.action.request)
        )
          throw Error('public-premises-proof-mismatch');
        const applied = applyPremisesProjection(
          w,
          { ...e, type: 'ResidentPremisesCommitted', payload: e.payload.premisesCommit },
          execution,
          collective,
        );
        if (!applied) throw Error('missing-public-premises-effects');
        next = applied;
      } else if (e.payload.materialCommit) {
        const receipts = e.payload.materialCommit.events.filter(
          (v) => v.type === 'MaterialReceiptRecorded',
        );
        const proof =
          receipts[0]?.type === 'MaterialReceiptRecorded'
            ? receipts[0].receipt.principalAuthorization
            : undefined;
        if (
          receipts.length !== 1 ||
          !proof ||
          proof.actorId !== actorId ||
          proof.source.kind !== 'public' ||
          proof.source.proposalId !== p.id ||
          !publicEqual(proof.request, p.action.request)
        )
          throw Error('public-material-proof-mismatch');
        const applied = applyMaterialsProjection(
          w,
          { ...e, type: 'ResidentMaterialsCommitted', payload: e.payload.materialCommit },
          execution,
          collective,
        );
        if (!applied) throw Error('missing-public-material-effects');
        next = applied;
      }
    } else if (p.action.kind === 'control-resource') {
      if (
        effectSecond ||
        e.payload.policyChange ||
        e.payload.housingChange ||
        e.payload.employmentChange ||
        !e.payload.principalChange ||
        !publicEqual(e.payload.principalChange.request, p.action.request)
      )
        throw Error('public-principal-effect-mismatch');
      next = applyWorldPrincipalControl(
        w,
        actorId,
        e.payload.principalChange,
        {
          proposalId: p.id,
          proposalRevision: p.revision,
        },
        collective,
      );
    } else if (p.action.kind === 'set-housing') {
      if (
        effectSecond ||
        e.payload.policyChange ||
        e.payload.employmentChange ||
        !e.payload.housingChange
      )
        throw Error('public-housing-effect-mismatch');
      next = applyApprovedHousing(w, p, actorId, e.payload.housingChange);
    } else if (p.action.kind === 'pay') {
      if (
        effectSecond ||
        e.payload.policyChange ||
        e.payload.housingChange ||
        e.payload.employmentChange ||
        e.payload.principalChange ||
        e.payload.materialCommit ||
        e.payload.premisesCommit ||
        !e.payload.publicPayment ||
        e.payload.publicPayment.transaction.transactionId !== e.id
      )
        throw Error('public-payment-effect-mismatch');
      next = applyPublicPayment(w, p, actorId, e.payload.publicPayment);
    } else if (p.action.kind === 'set-bank') {
      if (effectSecond || e.payload.policyChange || !e.payload.bankChange)
        throw Error('public-bank-effect-mismatch');
      next = applyPublicBankAction(w, p, actorId, e.payload.bankChange);
    } else if (p.action.kind === 'set-immigration') {
      if (effectSecond || e.payload.policyChange || !e.payload.immigrationChange)
        throw Error('public-immigration-effect-mismatch');
      next = applyImmigrationAction(w, p, actorId, e.payload.immigrationChange);
    } else if (p.action.kind === 'set-relief') {
      if (effectSecond || e.payload.policyChange || !e.payload.reliefChange)
        throw Error('public-relief-effect-mismatch');
      next = applyReliefAction(w, p, actorId, e.payload.reliefChange);
    } else if (p.action.kind === 'set-transit') {
      if (effectSecond || e.payload.policyChange || !e.payload.transitChange)
        throw Error('public-transit-effect-mismatch');
      next = applyTransitAction(w, p, actorId, e.payload.transitChange);
    } else if (p.action.kind === 'set-services') {
      if (effectSecond || e.payload.policyChange || !e.payload.servicesChange)
        throw Error('public-services-effect-mismatch');
      next = applyServicesAction(w, p, actorId, e.payload.servicesChange);
    } else if (p.action.kind === 'set-logistics') {
      if (effectSecond || e.payload.policyChange || !e.payload.logisticsChange)
        throw Error('public-logistics-effect-mismatch');
      next = applyLogisticsAction(w, p, actorId, e.payload.logisticsChange);
    } else if (p.action.kind === 'set-courts') {
      if (effectSecond || e.payload.policyChange || !e.payload.courtsChange)
        throw Error('public-courts-effect-mismatch');
      next = applyCourtsAction(w, p, actorId, e.payload.courtsChange);
    } else if (p.action.kind === 'rule-case') {
      if (effectSecond || e.payload.policyChange || !e.payload.courtRuling)
        throw Error('court-ruling-effect-mismatch');
      next = applyCourtRulingEffect(w, p, actorId, e.payload.courtRuling, e);
    } else if (p.action.kind === 'set-employment') {
      if (effectSecond || e.payload.policyChange || !e.payload.employmentChange)
        throw Error('public-employment-effect-mismatch');
      next = applyApprovedEmployment(w, p, actorId, e.payload.employmentChange);
    } else if (p.action.kind === 'set-sector-tax' || p.action.kind === 'set-land-tenure') {
      // These settings are facts in the committed proposal itself; no second state is written.
      if (effectSecond || e.payload.policyChange) throw Error('public-parameter-effect-mismatch');
    } else if (p.action.kind === 'set-commons-rules') {
      if (effectSecond || e.payload.policyChange) throw Error('public-parameter-effect-mismatch');
      const sidecar = readW2bProjection(w) ?? {};
      const commons = sidecar.commons;
      if (commons !== undefined) {
        const t = p.action.terms;
        next = writeW2bProjection(w, {
          ...sidecar,
          commons: {
            ...commons,
            rules: {
              ...(commons.rules ?? {}),
              [t.parcelId]: {
                version: 'metered-access-v1',
                parcelId: t.parcelId,
                mode: t.mode,
                quota: t.quota,
                fee: t.fee,
                deposit: t.deposit,
                periodDays: t.periodDays,
                setBy: actorId,
                setAt: first.at,
              },
            },
          },
        });
      }
    } else if (p.action.kind === 'set-town-rule') {
      if (effectSecond || e.payload.policyChange) throw Error('public-parameter-effect-mismatch');
      next = writeTownRule(next, p.action.terms, first.at, actorId);
    } else if (p.action.kind === 'set-state-owned') {
      if (effectSecond || e.payload.policyChange) throw Error('public-parameter-effect-mismatch');
      next = applyStateOwnedGovernanceTerms(w, p.action.terms, first.at, actorId);
    } else if (command && 'expectedRevision' in p.action) {
      const common = {
        governancePolicyVersion: current.institutionPolicy.policyVersion,
        governanceRevision: p.action.expectedRevision + 1,
        reason: command.reason,
        authority: command.authority,
        changedAt: first.at,
      };
      const expected: GovernancePolicyChangedPayload =
        command.type === 'SetTaxPolicy'
          ? { ...common, policyKind: 'tax', taxPolicy: command.policy }
          : command.type === 'SetPublicBudget'
            ? { ...common, policyKind: 'public-budget', publicBudgetPolicy: command.policy }
            : { ...common, policyKind: 'subsidy', subsidyPolicy: command.policy };
      if (effectSecond || !publicEqual(e.payload.policyChange, expected))
        throw Error('public-policy-terms-do-not-match-approved-proposal');
      next = applyEnactedGovernancePolicy(w, expected);
    } else if (act) {
      // An act with nothing to restore (a payment, a control handover) is only marked invalidated.
      if (e.payload.policyChange) throw Error('public-office-restoration-mismatch');
    } else {
      if (e.payload.policyChange || !second) throw Error('missing-public-procedure-effect');
      if (
        (second.type === 'PublicProcedureChanged' && second.proposalId !== p.id) ||
        (second.type === 'PublicDecisionInvalidated' && second.byProposalId !== p.id) ||
        (second.type === 'PublicOfficerRemoved' && second.byProposalId !== p.id)
      )
        throw Error('public-procedure-effect-source-mismatch');
      if (
        (p.action.kind === 'set-procedure' && second.type !== 'PublicProcedureChanged') ||
        (p.action.kind === 'invalidate-decision' && second.type !== 'PublicDecisionInvalidated') ||
        (p.action.kind === 'remove-officer' && second.type !== 'PublicOfficerRemoved') ||
        !['set-procedure', 'invalidate-decision', 'remove-officer'].includes(p.action.kind)
      )
        throw Error('public-procedure-effect-kind-mismatch');
    }
  } else if (
    first.type === 'PublicProcedureChanged' ||
    first.type === 'PublicDecisionInvalidated' ||
    first.type === 'PublicOfficeActInvalidated' ||
    first.type === 'PublicOfficerRemoved'
  )
    throw Error('public-procedure-effect-needs-execution');
  // Attribution must refer to a real resident, and direct commits cannot invent other clock instants.
  for (const event of e.payload.events) {
    const actor =
      event.type === 'PublicProposalOpened'
        ? event.proposal.authorId
        : event.type === 'PublicVoteRecorded'
          ? event.vote.actorId
          : event.type === 'PublicObjectionRecorded'
            ? event.objection.actorId
            : 'actorId' in event
              ? event.actorId
              : undefined;
    const at =
      event.type === 'PublicProposalOpened'
        ? event.proposal.createdAt
        : event.type === 'PublicVoteRecorded'
          ? event.vote.at
          : event.type === 'PublicObjectionRecorded'
            ? event.objection.at
            : 'at' in event
              ? event.at
              : undefined;
    if ((actor && !w.agents[actor]) || (at !== undefined && at !== w.clock.now))
      throw Error('public-event-world-facts-mismatch');
  }
  const authority = e.payload.events.reduce(applyPublicGovernanceEvent, current.authority);
  return { ...next, publicGovernance: { ...current, authority } };
}

/**
 * The first public change of a tax, budget or subsidy replaces the town seed's policy, which the
 * projection does not hold; the act then records it and replay cannot recompute it. It must still
 * be a valid action of the same kind (checked when the act is applied).
 */
function standingSettingFromSeed(w: WorldProjection, act: PublicOfficeAct): boolean {
  const k = act.action.kind;
  const seeded =
    (k === 'set-tax' && !w.governance?.tax) ||
    (k === 'set-budget' && !w.governance?.publicBudget) ||
    (k === 'set-subsidy' && !w.governance?.subsidy);
  return (
    seeded &&
    act.replaced?.kind === k &&
    'expectedRevision' in act.replaced &&
    act.replaced.expectedRevision === (w.governance?.revision ?? 0)
  );
}
