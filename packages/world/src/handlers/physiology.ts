import { getInventoryQuantity, resolveInventoryRequest } from '@aivilization/economy';
import { type CommandEnvelope, refusal } from '@aivilization/sim-core';
import { satietyOf, type UseSpaceConfig } from '@aivilization/industry';
import {
  applyHealthRecovery,
  applyServiceQuality,
  evaluateMedicalTreatmentCost,
  dietTierFromSatietyPerUnit,
  type ClinicTerms,
  type MedicalTreatmentCostPolicy,
  type ResidentMoodPolicy,
  type ResidentialPhysiologyCapPolicy,
  medicalReimbursementCents,
  type SocialInsuranceTerms,
} from '@aivilization/society';
import { assertAgentEatPayload, assertAgentSeeDoctorPayload } from '../commands';
import type { WorldEvent } from '../events';
import { goodCoordinates } from '../industryProjection';
import { clinicFeePayload } from '../clinicCare';
import { effectiveClinicCapacity } from '../publicInfra';
import type { WorldAgentState, WorldProjection } from '../projection';
import { applyWorldEvent, resolveAgentResidenceLocationId } from '../projection';
import { isSocialInsuranceInsured, socialInsuranceBenefitEvent } from '../socialInsurance';
import { readOutworkByAgent } from '../outwork';
import {
  makeAgentActivityTimeCommittedEvent,
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  rejectCommand,
  resolveCommandAgent,
  resolveRecoveryMaximum,
} from './shared';

/** Satiety one eaten unit restores, or undefined when the good is not food. */
export function commoditySatietyRecovery(
  projection: WorldProjection,
  satietyRecoveryByCommodity: Readonly<Record<string, number>>,
  commodityName: string,
  useSpace?: UseSpaceConfig,
): number | undefined {
  // What a unit holds is the food fact, for a good of the town's table and for one somebody made; a
  // good with a profile and no nutrition is not food, even if an old table names it.
  if (useSpace !== undefined) {
    if (useSpace.policy.notEatenAlone?.includes(commodityName) === true) return undefined;
    const coordinates = goodCoordinates(projection, useSpace.terms, commodityName);
    if (coordinates !== undefined) return satietyOf(useSpace.policy, coordinates);
  }
  return satietyRecoveryByCommodity[commodityName];
}

/** Whether it is food or goes into food. */
export const isFoodstuff = (
  projection: WorldProjection,
  policies: {
    readonly satietyRecoveryByCommodity: Readonly<Record<string, number>>;
    readonly useSpace?: UseSpaceConfig;
  },
  commodityName: string,
): boolean =>
  (goodCoordinates(projection, policies.useSpace?.terms, commodityName)?.['nutrition'] ??
    policies.satietyRecoveryByCommodity[commodityName] ??
    0) > 0;

export function handleAgentEatCommand(input: {
  readonly command: CommandEnvelope<'AgentEat', unknown>;
  readonly projection: WorldProjection;
  readonly satietyRecoveryByCommodity: Readonly<Record<string, number>>;
  readonly useSpace?: UseSpaceConfig;
  readonly maxSatiety: number;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  /** resident-mood-v1: record the actual meal (diet quality) as a private world fact. */
  readonly mood?: ResidentMoodPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentEatPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentEat', payloadResult.reason);
  }

  const payload = payloadResult.payload;
  const available = getInventoryQuantity(agent.inventory, payload.commodityName);
  const resolved = resolveInventoryRequest(available, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentEat',
      refusal('goods-short', {
        commodity: payload.commodityName,
        required: payload.quantity,
        available: available,
      }),
    );
  }

  const satietyRecovery = commoditySatietyRecovery(
    input.projection,
    input.satietyRecoveryByCommodity,
    payload.commodityName,
    input.useSpace,
  );
  if (satietyRecovery === undefined) {
    const goesIntoDishes =
      input.useSpace?.policy.notEatenAlone?.includes(payload.commodityName) === true;
    return rejectCommand(
      input,
      'AgentEat',
      refusal(goesIntoDishes ? 'not-eaten-alone' : 'not-edible'),
    );
  }
  if (!Number.isFinite(satietyRecovery) || satietyRecovery < 0) {
    return rejectCommand(input, 'AgentEat', 'satiety recovery must be non-negative');
  }
  const maxSatiety = resolveRecoveryMaximum({
    agent,
    policy: input.residentialPhysiologyCaps,
    fallback: input.maxSatiety,
    field: 'maxSatiety',
  });
  if (maxSatiety.status === 'rejected') {
    return rejectCommand(input, 'AgentEat', maxSatiety.reason);
  }

  const nextPhysiology = {
    ...agent.physiology,
    satiety: Math.min(
      maxSatiety.value,
      agent.physiology.satiety + satietyRecovery * resolved.quantity,
    ),
  };

  return [
    makeEvent(input, 0, 'InventoryChanged', {
      agentId: agent.agentId,
      itemName: payload.commodityName,
      delta: -resolved.quantity,
      ...(resolved.quantityResolution ? { quantityResolution: resolved.quantityResolution } : {}),
      reason: 'eat',
    }),
    makeEvent(input, 1, 'PhysiologyChanged', {
      agentId: agent.agentId,
      previous: agent.physiology,
      next: nextPhysiology,
      reason: 'eat',
    }),
    makeMemoryEvent(input, 2, {
      summary: `Ate ${resolved.quantity} ${payload.commodityName}.`,
      status: 'succeeded',
      tags: ['eat', payload.commodityName],
    }),
    ...(input.mood === undefined
      ? []
      : [
          makeEvent(input, 3, 'ResidentMealRecorded', {
            agentId: agent.agentId,
            commodityName: payload.commodityName,
            quantity: resolved.quantity,
            satietyPerUnit: satietyRecovery,
            dietTier: dietTierFromSatietyPerUnit(satietyRecovery),
            at: input.projection.clock.now,
            policyVersion: input.mood.version,
          }),
        ]),
  ];
}

/** Resolve the per-tier sleep energy recovery multiplier (defaults to 1 when unconfigured). */
export function resolveSleepRecoveryMultiplier(
  residentialTier: number,
  multipliers?: Readonly<Record<number, number>>,
): number {
  if (multipliers === undefined) return 1;
  const exact = multipliers[residentialTier];
  if (typeof exact === 'number' && Number.isFinite(exact) && exact > 0) return exact;
  let bestTier = 0;
  let best = 1;
  for (const [k, v] of Object.entries(multipliers)) {
    const t = Number(k);
    if (
      Number.isSafeInteger(t) &&
      t <= residentialTier &&
      t > bestTier &&
      typeof v === 'number' &&
      Number.isFinite(v) &&
      v > 0
    ) {
      bestTier = t;
      best = v;
    }
  }
  return best;
}

/**
 * town-clinic-v1: the staff on duty at the patient's clinic now (residents holding a staff
 * occupation who are there and not asleep), sorted; empty when the patient is not at a clinic.
 */
export function clinicStaffOnDuty(
  projection: WorldProjection,
  placeId: string | null | undefined,
  clinic: ClinicTerms,
): string[] {
  if (placeId === null || placeId === undefined) return [];
  if (projection.locations[placeId]?.kind !== 'healthcare') return [];
  const resting = projection.residentRest?.activeByActor ?? {};
  return Object.values(projection.agents)
    .filter(
      (a) =>
        a.locationId === placeId &&
        a.job !== null &&
        clinic.staffOccupations.includes(a.job) &&
        resting[a.agentId] === undefined &&
        projection.transitByAgent?.[a.agentId] === undefined,
    )
    .map((a) => a.agentId)
    .sort();
}

/**
 * town-clinic-v1: the living clinic establishment (doctors/nurses currently on payroll and not away
 * on outwork), sorted. When a town clinic has active establishment staff, rotating on-call/emergency
 * duty keeps healthcare accessible even if no staff member happens to be standing at the desk at
 * this exact instant; if all staff resign, depart, or go away on outwork, the clinic closes.
 */
export function clinicOnCallRoster(
  projection: WorldProjection,
  placeId: string | null | undefined,
  clinic: ClinicTerms,
): string[] {
  if (placeId === null || placeId === undefined) return [];
  if (projection.locations[placeId]?.kind !== 'healthcare') return [];
  const outwork = readOutworkByAgent(projection);
  return Object.values(projection.agents)
    .filter(
      (a) =>
        a.job !== null &&
        clinic.staffOccupations.includes(a.job) &&
        outwork?.[a.agentId] === undefined,
    )
    .map((a) => a.agentId)
    .sort();
}

function clinicRefusal(
  projection: WorldProjection,
  agentId: string,
  clinic: ClinicTerms,
): string | undefined {
  const here = projection.agents[agentId]?.locationId;
  if (here === null || here === undefined || projection.locations[here]?.kind !== 'healthcare')
    return refusal('see-doctor-not-at-a-clinic');
  if (
    clinicStaffOnDuty(projection, here, clinic).length === 0 &&
    clinicOnCallRoster(projection, here, clinic).length === 0
  )
    return refusal('see-doctor-no-staff-on-duty');
  const capacity = effectiveClinicCapacity(projection, here);
  if (capacity > 0) {
    const now = projection.clock.now;
    let activePatients = 0;
    for (const [id, activity] of Object.entries(projection.activityTimeByAgent)) {
      if (id === agentId) continue;
      if (
        activity !== undefined &&
        activity.commandType === 'AgentSeeDoctor' &&
        activity.availableAt > now &&
        projection.agents[id]?.locationId === here
      ) {
        activePatients += 1;
      }
    }
    if (activePatients >= capacity) return 'see-doctor-clinic-full';
  }
  return undefined;
}

export function handleAgentSeeDoctorCommand(input: {
  readonly command: CommandEnvelope<'AgentSeeDoctor', unknown>;
  readonly projection: WorldProjection;
  readonly healthRecoveryPerSecond: number;
  readonly maxHealth: number;
  readonly treatmentCost?: MedicalTreatmentCostPolicy;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  /** Latest settled regional healthcare quality; absent preserves legacy 1. */
  readonly serviceQuality?: number;
  /** resident-mood-v1: a paid consultation ends the running illness (the clinic's only extra job). */
  readonly mood?: ResidentMoodPolicy;
  /** town-clinic-v1: care only at a clinic with its staff there, the fee into the treasury. */
  readonly clinic?: ClinicTerms;
  /** Social insurance medical reimbursement terms (definition + committed decisions). */
  readonly socialInsurance?: SocialInsuranceTerms;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentSeeDoctorPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentSeeDoctor', payloadResult.reason);
  }
  if (input.clinic !== undefined) {
    const refused = clinicRefusal(input.projection, agent.agentId, input.clinic);
    if (refused !== undefined) return rejectCommand(input, 'AgentSeeDoctor', refused);
  }
  const maxHealth = resolveRecoveryMaximum({
    agent,
    policy: input.residentialPhysiologyCaps,
    fallback: input.maxHealth,
    field: 'maxHealth',
  });
  if (maxHealth.status === 'rejected') {
    return rejectCommand(input, 'AgentSeeDoctor', maxHealth.reason);
  }
  const treatmentCost =
    input.treatmentCost === undefined
      ? { status: 'uncharged' as const, reason: 'zero-cost' as const }
      : evaluateMedicalTreatmentCost({
          balance: agent.balance,
          durationSeconds: payloadResult.payload.durationSeconds,
          policy: input.treatmentCost,
        });
  if (treatmentCost.status === 'rejected') {
    return rejectCommand(input, 'AgentSeeDoctor', treatmentCost.detail);
  }

  const physiologyResult = parsePayload(() =>
    applyHealthRecovery({
      ...agent.physiology,
      durationSeconds: payloadResult.payload.durationSeconds,
      healthRecoveryPerSecond:
        input.serviceQuality === undefined
          ? input.healthRecoveryPerSecond
          : applyServiceQuality(input.healthRecoveryPerSecond, input.serviceQuality),
      maxHealth: maxHealth.value,
    }),
  );
  if (physiologyResult.status === 'invalid') {
    return rejectCommand(input, 'AgentSeeDoctor', physiologyResult.reason);
  }

  const events: WorldEvent[] = [];
  if (treatmentCost.status === 'charged' && input.clinic !== undefined) {
    // town-clinic-v1: the fee is the public clinic's income, into the treasury.
    const here = agent.locationId!;
    const fee = clinicFeePayload({
      projection: input.projection,
      eventId: `${input.command.id}:event:${events.length}`,
      patientId: agent.agentId,
      placeId: here,
      staffIds: clinicStaffOnDuty(input.projection, here, input.clinic),
      amount: treatmentCost.amount,
    });
    if (typeof fee === 'string') return rejectCommand(input, 'AgentSeeDoctor', fee);
    const feeEvent = makeEvent(input, events.length, 'ClinicFeeCharged', fee);
    events.push(feeEvent);
    const socialTerms = input.socialInsurance;
    if (
      socialTerms !== undefined &&
      socialTerms.medicalReimburseRate > 0 &&
      isSocialInsuranceInsured(input.projection, agent.agentId)
    ) {
      const benefitCents = medicalReimbursementCents(fee.amount, socialTerms);
      if (benefitCents > 0) {
        const afterFee = applyWorldEvent(input.projection, feeEvent);
        events.push(
          socialInsuranceBenefitEvent({
            world: afterFee,
            benefitId: `medical:${input.command.id}`,
            eventId: `${input.command.id}:event:${events.length}`,
            simulationId: input.command.simulationId,
            sequence: input.nextSequence + events.length,
            at: input.command.issuedAt,
            kind: 'medical',
            residentId: agent.agentId,
            benefitCents,
            commandId: input.command.id,
          }),
        );
      }
    }
  } else if (treatmentCost.status === 'charged') {
    events.push(
      makeEvent(input, events.length, 'MedicalTreatmentCharged', {
        agentId: agent.agentId,
        amount: treatmentCost.amount,
        previousBalance: treatmentCost.previousBalance,
        nextBalance: treatmentCost.nextBalance,
        reason: 'medical-treatment',
      }),
    );
  }
  events.push(
    makeEvent(input, events.length, 'PhysiologyChanged', {
      agentId: agent.agentId,
      previous: agent.physiology,
      next: physiologyResult.payload,
      reason: 'see-doctor',
    }),
  );
  const treatedIllness = input.projection.moodByAgent?.[agent.agentId]?.illness;
  if (input.mood !== undefined && treatedIllness !== undefined) {
    events.push(
      makeEvent(input, events.length, 'ResidentIllnessChanged', {
        agentId: agent.agentId,
        status: 'ended',
        previous: treatedIllness,
        policyVersion: input.mood.version,
        settledAt: input.projection.clock.now,
        reason: 'treated',
      }),
    );
  }
  events.push(
    makeAgentActivityTimeCommittedEvent(input, events.length, {
      agentId: agent.agentId,
      activity: 'healthcare',
      commandType: 'AgentSeeDoctor',
      durationSeconds: payloadResult.payload.durationSeconds,
    }),
  );
  events.push(
    makeMemoryEvent(input, events.length, {
      summary: `Saw doctor for ${payloadResult.payload.durationSeconds} seconds.`,
      status: 'succeeded',
      tags: ['see-doctor', 'health'],
      consolidationHint: {
        kind: 'habit',
        patternKey: 'see-doctor',
        statement: 'Sees a doctor to recover health.',
      },
    }),
  );

  return events;
}
