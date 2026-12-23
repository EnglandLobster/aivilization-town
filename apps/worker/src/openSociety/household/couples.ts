/**
 * Two people become a couple, have a child, or part. Each takes both: the first one's word is an
 * offer, and the other's yes does it (`consentGate`). Nobody is matched, and nothing is scored.
 */
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import type { FeatureOperationContext, FeatureOperationOutcome } from '../featureOperations';
import { consentGate, sequenced } from '../featureOperations';
import { lifeCourseV2PolicyOf } from '../lifeCourse/policy';
import { legalCapacityOf } from '../lifeCourse/legalCapacity';
import { startPregnancy } from '../lifeCourse/service';
import type { OpenSocietyState } from '../types';
import { bloodRelativesOf, lineageOf } from './family';
import { activePartnershipsOf, kinIdsOf, sortedPair } from './householdRegistry';
import type { HouseholdEvent, HouseholdPartnership } from './householdTypes';

const refuse = (reason: RefusalReason): FeatureOperationOutcome => ({ kind: 'refused', reason });
const living = (state: OpenSocietyState, id: string) =>
  state.residents[id] !== undefined && state.world.agents[id] !== undefined;

/** Couples of this person: with somebody living, and with somebody who is gone. */
function couplesOf(state: OpenSocietyState, id: string) {
  const all = state.households === undefined ? [] : activePartnershipsOf(state.households, id);
  const present = (couple: HouseholdPartnership) =>
    couple.memberIds.every((member) => living(state, member));
  return { now: all.find(present), over: all.filter((couple) => !present(couple)) };
}

const coupleOf = (state: OpenSocietyState, a: string, b: string) => {
  const { now } = couplesOf(state, a);
  return now?.memberIds.includes(b) === true ? now : undefined;
};

/** The other one, as the offer names them. */
function otherOf({ state, actorId, payload }: FeatureOperationContext): string | undefined {
  const { partnerId } = payload;
  return typeof partnerId === 'string' && partnerId !== actorId && living(state, partnerId)
    ? partnerId
    : undefined;
}

export function marry(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId } = context;
  const other = otherOf(context);
  if (other === undefined || state.households === undefined)
    return refuse(refusal('agreement:unknown-resident'));
  const pair = sortedPair(actorId, other);
  if (pair.some((id) => legalCapacityOf(state, id) !== 'full'))
    return refuse(refusal('couple:adults-only'));
  const married = pair.find((id) => couplesOf(state, id).now !== undefined);
  if (married !== undefined) return refuse(refusal('couple:already', { personId: married }));
  if (
    bloodRelativesOf(state, actorId).includes(other) ||
    kinIdsOf(state.households, actorId).includes(other)
  )
    return refuse(refusal('couple:relatives'));
  const gate = consentGate(context, 'couple.marry', other, { pair });
  if (!gate.ready) return gate.outcome;
  const at = state.world.clock.now;
  const events: HouseholdEvent[] = [
    // Whoever lost their partner is free again.
    ...pair.flatMap((id) =>
      couplesOf(state, id).over.map(
        (couple): HouseholdEvent => ({
          type: 'HouseholdPartnershipEnded',
          partnershipId: couple.id,
          at,
        }),
      ),
    ),
    {
      type: 'HouseholdPartnershipStarted',
      partnership: {
        id: `couple:${context.requestId}`,
        memberIds: pair,
        since: at,
        status: 'active',
      },
    },
  ];
  return {
    kind: 'commit',
    capability: 'feature.couple-marry',
    effects: { householdEvents: events },
    data: { couple: pair },
  };
}

export function part(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId } = context;
  const other = otherOf(context);
  const couple = other === undefined ? undefined : coupleOf(state, actorId, other);
  if (other === undefined || couple === undefined) return refuse(refusal('couple:not-one'));
  const gate = consentGate(context, 'couple.part', other, { couple: couple.id });
  if (!gate.ready) return gate.outcome;
  return {
    kind: 'commit',
    capability: 'feature.couple-part',
    effects: {
      householdEvents: [
        {
          type: 'HouseholdPartnershipEnded',
          partnershipId: couple.id,
          at: state.world.clock.now,
        },
      ],
    },
    data: { parted: couple.memberIds },
  };
}

export function haveChild(context: FeatureOperationContext): FeatureOperationOutcome {
  const { state, actorId } = context;
  const lifeCourse = state.lifeCourse;
  const policy = lifeCourseV2PolicyOf(context.definition);
  if (lifeCourse === undefined || policy === undefined || state.households === undefined)
    return refuse(refusal('feature-not-enabled'));
  const other = otherOf(context);
  const couple = other === undefined ? undefined : coupleOf(state, actorId, other);
  if (other === undefined || couple === undefined) return refuse(refusal('couple:not-one'));
  const partnerIds = couple.memberIds;
  const { genderOf } = lineageOf(state);
  // Past the working age nobody bears a child any more.
  const mothers = partnerIds.filter(
    (id) => genderOf(id) === 'female' && state.world.agents[id]!.lifeStage !== 'elderly',
  );
  const [mother] = mothers;
  if (mother === undefined || mothers.length > 1) return refuse(refusal('child:no-mother'));
  if (
    Object.values(lifeCourse.pregnancies).some(
      (one) => one.status === 'expecting' && one.carryingPartnerId === mother,
    )
  )
    return refuse(refusal('child:already-expecting'));
  const gate = consentGate(context, 'couple.child', other, { couple: couple.id, mother });
  if (!gate.ready) return gate.outcome;
  const at = state.world.clock.now;
  const started = startPregnancy({
    policy,
    state: lifeCourse,
    registry: state.households,
    command: {
      householdId: couple.id,
      partnerIds,
      carryingPartnerId: mother,
      consents: [gate.own, gate.other].map((consent) => ({
        consentId: consent.key,
        residentId: consent.actorId,
        at: consent.at,
        decision: 'consent' as const,
      })),
      at,
      pregnancyId: `pregnancy-${context.requestId}`,
      simulationId: context.manifest.simulationId,
      requestId: `${context.requestId}:pregnancy`,
      nextSequence: state.worldSequence + 1,
    },
  });
  if (!started.accepted) return refuse(started.reason);
  const { dueAt } = started.event.payload as { readonly dueAt: number };
  return {
    kind: 'commit',
    capability: 'feature.couple-child',
    effects: { worldEvents: sequenced(context, [started.event]) },
    data: { mother, dueAt },
  };
}
