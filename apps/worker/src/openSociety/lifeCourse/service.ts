/**
 * The `life-course-v2` decision service (Track P).
 *
 * Two commands and one checkpoint. `startPregnancy` can only pass through the domain's
 * both-partner consent decision; `checkpoint` derives the deterministic age laws (stage, brain
 * threshold, retirement) and returns the world events a commit must journal. The service never
 * decides a birth, a death or an inheritance — it turns an already-decided fact into the next
 * event. No clock, no randomness, no I/O.
 */
import { asAgentId, createEventEnvelope } from '@aivilization/sim-core';
import {
  birthResidentId,
  decidePregnancy,
  decideRetirement,
  pensionScheduleTriggeredAt,
  residentAgeDays,
  residentBrainProfile,
  residentStage,
  retirementDue,
  stageForAge,
  type BirthConsent,
  type LifeCourseState,
} from '@aivilization/society';
import {
  isAtHomeHere,
  visitorsHomeOf,
  type WorldEvent,
  type WorldProjection,
} from '@aivilization/world';
import { activePartnersOf } from '../household/householdRegistry';
import type { HouseholdRegistryState } from '../household/householdTypes';
import { applyLifeCourseWorldEvent } from './ledger';
import type { PensionSchedulePort, PensionTransfer } from './pensionPort';
import type { LifeCourseV2Policy } from './policy';

type StartPregnancyCommand = {
  readonly householdId: string;
  readonly partnerIds: readonly [string, string];
  readonly carryingPartnerId: string;
  readonly consents: readonly BirthConsent[];
  readonly at: number;
  readonly pregnancyId: string;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
};

type PregnancyDecision =
  | {
      readonly accepted: true;
      readonly event: WorldEvent;
      readonly state: LifeCourseState;
    }
  | { readonly accepted: false; readonly reason: string };

/** Starts a pregnancy only when both registered partners consented to the same proposal. */
export function startPregnancy(input: {
  readonly policy: LifeCourseV2Policy;
  readonly state: LifeCourseState;
  readonly registry: HouseholdRegistryState;
  readonly command: StartPregnancyCommand;
}): PregnancyDecision {
  const decision = decidePregnancy({
    terms: input.policy.terms,
    policy: input.policy.birth,
    intent: {
      householdId: input.command.householdId,
      partnerIds: input.command.partnerIds,
      carryingPartnerId: input.command.carryingPartnerId,
      consents: input.command.consents,
      at: input.command.at,
    },
    pregnancyId: input.command.pregnancyId,
    dayLengthMs: input.policy.aging.dayLengthMs,
    registeredPartners: (a, b) => activePartnersOf(input.registry, a).includes(b),
  });
  if (!decision.accepted) return decision;
  for (const partnerId of input.command.partnerIds)
    if (input.state.residents[partnerId] === undefined)
      return { accepted: false, reason: `birth-unknown-partner:${partnerId}` };
  const pregnancy = decision.pregnancy;
  const event = createEventEnvelope({
    id: input.command.requestId,
    simulationId: input.command.simulationId,
    sequence: input.command.nextSequence,
    occurredAt: input.command.at,
    type: 'PregnancyStarted' as const,
    payload: {
      pregnancyId: pregnancy.pregnancyId,
      householdId: pregnancy.householdId,
      partnerIds: pregnancy.partnerIds,
      carryingPartnerId: pregnancy.carryingPartnerId,
      at: pregnancy.startedAt,
      dueAt: pregnancy.dueAt,
      gestationDays: pregnancy.gestationDays,
      dailyCost: pregnancy.dailyCost,
      laborCapacityMultiplier: pregnancy.laborCapacityMultiplier,
    },
  });
  return {
    accepted: true,
    event,
    state: applyLifeCourseWorldEvent(input.state, event),
  };
}

type LifeCourseCheckpointInput = {
  readonly policy: LifeCourseV2Policy;
  readonly state: LifeCourseState;
  readonly world: WorldProjection;
  readonly now: number;
  readonly simulationId: string;
  readonly requestId: string;
  readonly nextSequence: number;
  readonly pension: PensionSchedulePort;
  /**
   * A measured age for a resident whose birth precedes simulation time 0 (a founded elder). Absent
   * keeps the ledger's own `bornAtMs` derivation.
   */
  readonly measuredAgeDaysOf?: (residentId: string) => number | undefined;
};

type LifeCourseCheckpointOutcome = {
  readonly state: LifeCourseState;
  readonly events: readonly WorldEvent[];
  readonly pensionDue: readonly PensionTransfer[];
  readonly birthsDue: readonly {
    readonly pregnancyId: string;
    readonly residentId: string;
    readonly householdId: string;
    readonly partnerIds: readonly [string, string];
    readonly guardianId: string;
    readonly at: number;
  }[];
};

/**
 * Settles age laws at one instant. A resident is only processed while alive in the world; the
 * brain threshold and stage are emitted in law order, and retirement emits once. Pregnancies that
 * reached their due instant are reported so the birth procedure can complete them with the
 * guardian the family register names; a child is born where its mother lives, and not without her.
 */
export function checkpointLifeCourse(
  input: LifeCourseCheckpointInput,
): LifeCourseCheckpointOutcome {
  let state = input.state;
  const events: WorldEvent[] = [];
  const pensionDue: PensionTransfer[] = [];
  const append = (event: WorldEvent) => {
    events.push(event);
    state = applyLifeCourseWorldEvent(state, event);
  };
  const living = (residentId: string) => input.world.agents[residentId] !== undefined;
  const atHome = (residentId: string) =>
    living(residentId) && isAtHomeHere(input.world, residentId);
  for (const residentId of Object.keys(state.residents).sort()) {
    if (!living(residentId)) continue;
    const ageDays =
      input.measuredAgeDaysOf?.(residentId) ?? residentAgeDays(state, residentId, input.now);
    const currentStage = residentStage(state, residentId);
    const lawStage = stageForAge(state.terms, ageDays);
    if (residentBrainProfile(state, residentId) === 'none') {
      const threshold = state.terms.brainThreshold.ageDays;
      if (ageDays >= threshold && ageDays < adultAge(state)) {
        append(
          createEventEnvelope({
            id: `${input.requestId}:brain:${residentId}`,
            simulationId: input.simulationId,
            sequence: input.nextSequence + events.length,
            occurredAt: input.now,
            type: 'ResidentReachedBrainThreshold' as const,
            payload: {
              residentId,
              at: input.now,
              change: 'brain-threshold' as const,
              profile: 'light' as const,
            },
          }),
        );
      }
    }
    if (lawStage !== currentStage) {
      append(
        createEventEnvelope({
          id: `${input.requestId}:stage:${residentId}`,
          simulationId: input.simulationId,
          sequence: input.nextSequence + events.length,
          occurredAt: input.now,
          type: 'ResidentLifeStageChanged' as const,
          payload: {
            residentId,
            at: input.now,
            change: 'stage-changed' as const,
            stage: lawStage,
          },
        }),
      );
    }
    // Retired once, in the town they live in, which pays the pension from then on.
    if (
      retirementDue(state.terms, ageDays) &&
      state.retirements[residentId] === undefined &&
      atHome(residentId) &&
      visitorsHomeOf(input.world, residentId) === undefined
    ) {
      const retirement = decideRetirement({
        terms: state.terms,
        residentId,
        ageDays,
        at: input.now,
        alreadyRetired: false,
      });
      if (retirement.accepted) {
        // A retiree leaves the firms that employ them: the job ends with the membership, so the
        // firm's roster does not keep a place for someone who no longer works (loop audit).
        const job = input.world.agents[residentId]?.job ?? null;
        for (const firm of Object.values(input.world.enterprises)
          .filter(
            (e) =>
              e.status !== 'closed' &&
              (e.employeeAgentIds as readonly string[]).includes(residentId),
          )
          .sort((a, b) => (a.enterpriseId < b.enterpriseId ? -1 : 1)))
          append(
            createEventEnvelope({
              id: `${input.requestId}:retire-leave:${residentId}:${firm.enterpriseId}`,
              simulationId: input.simulationId,
              sequence: input.nextSequence + events.length,
              occurredAt: input.now,
              type: 'EnterpriseEmployeeLeft' as const,
              payload: {
                enterpriseId: firm.enterpriseId,
                agentId: asAgentId(residentId),
                occupationName: job ?? firm.occupationName,
                previousJob: job,
              },
            }),
          );
        append(
          createEventEnvelope({
            id: `${input.requestId}:retire:${residentId}`,
            simulationId: input.simulationId,
            sequence: input.nextSequence + events.length,
            occurredAt: input.now,
            type: 'ResidentRetired' as const,
            payload: {
              residentId,
              at: input.now,
              change: 'retired' as const,
              ageDays,
              pensionScheduleId: retirement.record.pensionScheduleId,
            },
          }),
        );
        pensionDue.push(
          ...input.pension.dueTransfers(
            state.retirements[residentId]!,
            pensionScheduleTriggeredAt(state.retirements[residentId]!),
          ),
        );
      }
    }
  }
  const birthsDue = Object.values(state.pregnancies)
    .filter(
      ({ status, dueAt, carryingPartnerId }) =>
        status === 'expecting' && input.now >= dueAt && atHome(carryingPartnerId),
    )
    .sort((a, b) => (a.pregnancyId < b.pregnancyId ? -1 : a.pregnancyId > b.pregnancyId ? 1 : 0))
    .map((pregnancy) => ({
      pregnancyId: pregnancy.pregnancyId,
      residentId: birthResidentId(pregnancy.pregnancyId),
      householdId: pregnancy.householdId,
      partnerIds: pregnancy.partnerIds,
      // The first of the two who lives here: its mother does.
      guardianId: pregnancy.partnerIds.find(atHome)!,
      at: pregnancy.dueAt,
    }));
  return { state, events, pensionDue, birthsDue };
}

function adultAge(state: LifeCourseState): number {
  const adult = state.terms.stages.find((stage) => stage.stage === 'adult');
  if (adult === undefined) throw Error('invalid-life-course:missing-adult-stage');
  return adult.minAgeDays;
}
