import { enterpriseRequiresManagement } from '@aivilization/enterprise';
import type { ControlAuthorizationPort } from '@aivilization/authority';
import { enterpriseMayOperate, enterpriseManagementAuthority } from '@aivilization/enterprise';
import { calculateLaborPay, type LaborPayPolicy } from '@aivilization/society';
import {
  formatYuan,
  getInventoryQuantity,
  planProduction,
  resolveInventoryRequest,
  type GoodsCatalog,
  type ProductionEfficiencyPolicy,
  type ProductionRecipeOverride,
  type RenewableResourcePolicy,
} from '@aivilization/economy';
import { createSeededRandom, type CommandEnvelope, refusal } from '@aivilization/sim-core';
import { residentProduct } from '@aivilization/materials';
import { decidePayWage, isEnterpriseOperational } from '@aivilization/enterprise';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  accumulateEducation,
  applyEnergyRecovery,
  applyHealthRecovery,
  applyLaborPhysiologyCost,
  applyServiceQuality,
  applyStudyEfficiency,
  deriveEducationLevel,
  evaluateEducationInvestment,
  evaluateIncomeTax,
  evaluateMedicalTreatmentCost,
  evaluateStudyCost,
  dietTierFromSatietyPerUnit,
  isIncapacitated,
  isCompulsoryLevel,
  type EducationInvestmentPolicy,
  type EducationSystemPolicy,
  type ClinicTerms,
  type MedicalTreatmentCostPolicy,
  type ResidentMoodPolicy,
  type ResidentialPhysiologyCapPolicy,
  type TaxPolicy,
} from '@aivilization/society';
import {
  assertAgentEatPayload,
  assertAgentProducePayload,
  assertAgentSeeDoctorPayload,
  assertAgentSleepPayload,
  assertAgentStudyPayload,
  assertAgentWorkPayload,
} from '../commands';
import type { WorldEvent } from '../events';
import { clinicFeePayload } from '../clinicCare';
import { effectiveClinicCapacity } from '../publicInfra';
import type { WorldAgentState, WorldProjection } from '../projection';
import { applyWorldEvent } from '../projection';
import { decideWorldPublicCare, publicCareChargedPayload } from '../publicServices';
import { evaluateWorldRenewableResourceProduction } from '../renewableResources';
import { facilityChargeEvent, serviceStationUse, townFacilitiesOn } from '../townFacilities';
import { agentMoodEfficiency } from '../mood';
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

/** resident-mood-v1: the owner's efficiency multiplier, 1 when the policy is off. */
function moodEfficiency(
  input: { readonly projection: WorldProjection; readonly mood?: ResidentMoodPolicy },
  agentId: string,
): number {
  return input.mood === undefined
    ? 1
    : agentMoodEfficiency({ projection: input.projection, agentId, policy: input.mood }).multiplier;
}

/** Satiety one eaten unit restores, or undefined when the good is not food. */
export function commoditySatietyRecovery(
  projection: WorldProjection,
  satietyRecoveryByCommodity: Readonly<Record<string, number>>,
  commodityName: string,
  useSpace?: UseSpaceConfig,
): number | undefined {
  // use-space-v1: a seed good's nutrition coordinate is the food fact; a good with a profile and
  // no nutrition is not food, even if an old table names it.
  if (useSpace !== undefined) {
    const point = useSpace.terms.points.find((entry) => entry.definitionId === commodityName);
    if (point !== undefined) {
      const nutrition = point.coordinates['nutrition'] ?? 0;
      return nutrition > 0
        ? Math.round(nutrition * useSpace.policy.nutritionToSatiety * 1e6) / 1e6
        : undefined;
    }
  }
  // A resident-defined product (resident-products-v1) carries the satiety its inputs supplied.
  const productSatiety = residentProduct(projection.materials, commodityName)?.effects.satiety;
  return satietyRecoveryByCommodity[commodityName] ?? (productSatiety ? productSatiety : undefined);
}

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
    return rejectCommand(input, 'AgentEat', refusal('not-edible'));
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

export function handleAgentStudyCommand(input: {
  readonly command: CommandEnvelope<'AgentStudy', unknown>;
  readonly projection: WorldProjection;
  readonly educationInvestment?: EducationInvestmentPolicy;
  /**
   * Discrete education-system policy (education-system-v2). Absent or disabled
   * keeps the legacy continuous-score path byte-for-byte: tuition comes from
   * `educationInvestment` and every level pays for itself.
   */
  readonly educationSystem?: EducationSystemPolicy;
  /** Latest settled regional education quality; absent preserves legacy 1. */
  readonly serviceQuality?: number;
  /** resident-mood-v1: mood/stress efficiency multiplies the learning rate. */
  readonly mood?: ResidentMoodPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentStudyPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentStudy', payloadResult.reason);
  }

  const educationSystem =
    input.educationSystem !== undefined && input.educationSystem.enabled
      ? input.educationSystem
      : undefined;

  if (educationSystem !== undefined) {
    return settleEducationSystemStudy({
      input,
      agent,
      payload: payloadResult.payload,
      policy: educationSystem,
    });
  }

  const investment =
    input.educationInvestment === undefined
      ? undefined
      : evaluateEducationInvestment({
          agent: {
            balance: agent.balance,
            inventory: agent.inventory,
          },
          studyDurationSeconds: payloadResult.payload.durationSeconds,
          policy: input.educationInvestment,
        });
  if (investment?.status === 'rejected') {
    return rejectCommand(input, 'AgentStudy', investment.detail);
  }

  const educationRatePerSecond =
    input.serviceQuality === undefined
      ? payloadResult.payload.educationRatePerSecond
      : applyServiceQuality(payloadResult.payload.educationRatePerSecond, input.serviceQuality);
  const nextEducationScore = accumulateEducation({
    currentEducationScore: agent.educationScore,
    educationRatePerSecond: educationRatePerSecond * moodEfficiency(input, agent.agentId),
    studyDurationSeconds: payloadResult.payload.durationSeconds,
  });

  const events: WorldEvent[] = [];
  if (investment !== undefined) {
    events.push(
      makeEvent(input, events.length, 'EducationInvestmentPaid', {
        agentId: agent.agentId,
        durationSeconds: payloadResult.payload.durationSeconds,
        currencyCost: investment.currencyCost,
        previousBalance: investment.previousBalance,
        nextBalance: investment.nextBalance,
        consumedInventory: investment.consumedInventory,
        reason: 'study-investment',
      }),
    );
  }
  events.push(
    makeEvent(input, events.length, 'EducationChanged', {
      agentId: agent.agentId,
      previousEducationScore: agent.educationScore,
      nextEducationScore,
      reason: 'study',
    }),
  );
  events.push(
    makeAgentActivityTimeCommittedEvent(input, events.length, {
      agentId: agent.agentId,
      activity: 'education',
      commandType: 'AgentStudy',
      durationSeconds: payloadResult.payload.durationSeconds,
    }),
  );
  events.push(
    makeMemoryEvent(input, events.length, {
      summary:
        investment === undefined
          ? `Studied for ${payloadResult.payload.durationSeconds} seconds.`
          : createStudyInvestmentSummary({
              durationSeconds: payloadResult.payload.durationSeconds,
              currencyCost: investment.currencyCost,
              consumedInventory: investment.consumedInventory,
            }),
      status: 'succeeded',
      tags: ['study'],
      consolidationHint: {
        kind: 'habit',
        patternKey: 'study',
        statement: 'Studies to improve education score.',
      },
    }),
  );
  return events;
}

/**
 * Education-system study settlement: tuition comes from the level's hourly
 * rate, compulsory levels are billed to the treasury (fallback to self-pay
 * when the treasury feature is off or short), later levels are self-funded,
 * and studying while employed accumulates score at the reduced efficiency.
 */
function settleEducationSystemStudy(input: {
  readonly input: Parameters<typeof handleAgentStudyCommand>[0];
  readonly agent: WorldAgentState;
  readonly payload: { readonly durationSeconds: number; readonly educationRatePerSecond: number };
  readonly policy: EducationSystemPolicy;
}): WorldEvent[] {
  const { agent, payload, policy } = input;
  const level = agent.educationLevel ?? deriveEducationLevel(agent.educationScore, policy);
  const cost = evaluateStudyCost({
    level,
    durationSeconds: payload.durationSeconds,
    balance: agent.balance,
    inventory: agent.inventory,
    treasuryBalance: input.input.projection.treasury ?? null,
    policy,
  });
  if (cost.status === 'rejected') {
    return rejectCommand(input.input, 'AgentStudy', cost.detail);
  }

  const employmentAdjustedEducationRatePerSecond = applyStudyEfficiency({
    educationRatePerSecond: payload.educationRatePerSecond,
    employed: agent.job !== null,
    policy,
  });
  const effectiveEducationRatePerSecond =
    (input.input.serviceQuality === undefined
      ? employmentAdjustedEducationRatePerSecond
      : applyServiceQuality(employmentAdjustedEducationRatePerSecond, input.input.serviceQuality)) *
    moodEfficiency(input.input, agent.agentId);
  const nextEducationScore = accumulateEducation({
    currentEducationScore: agent.educationScore,
    educationRatePerSecond: effectiveEducationRatePerSecond,
    studyDurationSeconds: payload.durationSeconds,
  });

  const events: WorldEvent[] = [];
  if (isCompulsoryLevel(level, policy)) {
    events.push(
      makeEvent(input.input, events.length, 'EducationCompulsoryFeeCovered', {
        agentId: agent.agentId,
        level,
        durationSeconds: payload.durationSeconds,
        coveredAmount: cost.treasuryCoveredCost,
        selfPaidAmount: cost.selfPayCost,
        reason: 'compulsory-education',
      }),
    );
  } else {
    events.push(
      makeEvent(input.input, events.length, 'EducationInvestmentPaid', {
        agentId: agent.agentId,
        durationSeconds: payload.durationSeconds,
        currencyCost: cost.selfPayCost,
        previousBalance: agent.balance,
        nextBalance: agent.balance - cost.selfPayCost,
        consumedInventory: cost.consumedInventory,
        reason: 'study-investment',
      }),
    );
  }
  events.push(
    makeEvent(input.input, events.length, 'EducationChanged', {
      agentId: agent.agentId,
      previousEducationScore: agent.educationScore,
      nextEducationScore,
      reason: 'study',
    }),
  );
  events.push(
    makeAgentActivityTimeCommittedEvent(input.input, events.length, {
      agentId: agent.agentId,
      activity: 'education',
      commandType: 'AgentStudy',
      durationSeconds: payload.durationSeconds,
    }),
  );
  events.push(
    makeMemoryEvent(input.input, events.length, {
      summary: createEducationSystemStudySummary({
        durationSeconds: payload.durationSeconds,
        level,
        compulsory: isCompulsoryLevel(level, policy),
        coveredAmount: cost.treasuryCoveredCost,
        selfPaidAmount: cost.selfPayCost,
        employed: agent.job !== null,
      }),
      status: 'succeeded',
      tags: ['study'],
      consolidationHint: {
        kind: 'habit',
        patternKey: 'study',
        statement: 'Studies to improve education score.',
      },
    }),
  );
  return events;
}

function createEducationSystemStudySummary(input: {
  readonly durationSeconds: number;
  readonly level: number;
  readonly compulsory: boolean;
  readonly coveredAmount: number;
  readonly selfPaidAmount: number;
  readonly employed: boolean;
}): string {
  const funding = input.compulsory
    ? `the town treasury covered ${formatYuan(input.coveredAmount)}${
        input.selfPaidAmount > 0
          ? ` and ${formatYuan(input.selfPaidAmount)} was paid from own balance`
          : ''
      }`
    : `${formatYuan(input.selfPaidAmount)} was paid from own balance`;
  const efficiency = input.employed ? ' while working (reduced study efficiency)' : '';
  return `Studied at education level ${input.level} for ${input.durationSeconds} seconds; ${funding}${efficiency}.`;
}

function createStudyInvestmentSummary(input: {
  readonly durationSeconds: number;
  readonly currencyCost: number;
  readonly consumedInventory: Readonly<Record<string, number>>;
}): string {
  const resourceSummary = Object.entries(input.consumedInventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity]) => `${quantity} ${itemName}`)
    .join(', ');
  const investmentSummary = [
    `${formatYuan(input.currencyCost)} currency`,
    ...(resourceSummary.length === 0 ? [] : [resourceSummary]),
  ].join(' and ');
  return `Studied for ${input.durationSeconds} seconds by investing ${investmentSummary}.`;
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

export function handleAgentSleepCommand(input: {
  readonly command: CommandEnvelope<'AgentSleep', unknown>;
  readonly projection: WorldProjection;
  readonly energyRecoveryPerSecond: number;
  readonly maxEnergy: number;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  readonly sleepRecoveryMultipliers?: Readonly<Record<number, number>>;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentSleepPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentSleep', payloadResult.reason);
  }
  const maxEnergy = resolveRecoveryMaximum({
    agent,
    policy: input.residentialPhysiologyCaps,
    fallback: input.maxEnergy,
    field: 'maxEnergy',
  });
  if (maxEnergy.status === 'rejected') {
    return rejectCommand(input, 'AgentSleep', maxEnergy.reason);
  }

  const recoveryMultiplier = resolveSleepRecoveryMultiplier(
    agent.residentialTier,
    input.sleepRecoveryMultipliers,
  );
  const physiologyResult = parsePayload(() =>
    applyEnergyRecovery({
      ...agent.physiology,
      durationSeconds: payloadResult.payload.durationSeconds,
      energyRecoveryPerSecond: input.energyRecoveryPerSecond * recoveryMultiplier,
      maxEnergy: maxEnergy.value,
    }),
  );
  if (physiologyResult.status === 'invalid') {
    return rejectCommand(input, 'AgentSleep', physiologyResult.reason);
  }

  return [
    makeEvent(input, 0, 'PhysiologyChanged', {
      agentId: agent.agentId,
      previous: agent.physiology,
      next: physiologyResult.payload,
      reason: 'sleep',
    }),
    makeAgentActivityTimeCommittedEvent(input, 1, {
      agentId: agent.agentId,
      activity: 'sleep',
      commandType: 'AgentSleep',
      durationSeconds: payloadResult.payload.durationSeconds,
    }),
    makeMemoryEvent(input, 2, {
      summary: `Slept for ${payloadResult.payload.durationSeconds} seconds.`,
      status: 'succeeded',
      tags: ['sleep'],
      consolidationHint: {
        kind: 'habit',
        patternKey: 'sleep',
        statement: 'Sleeps to restore energy.',
      },
    }),
  ];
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
  if (projection.treasury === undefined) return 'see-doctor-clinic-without-treasury';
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
  // town-facilities-v1: treatment happens at a free care station, at its posted price.
  const station = townFacilitiesOn(input.projection)
    ? serviceStationUse(
        input.projection,
        agent.agentId,
        'careStations',
        payloadResult.payload.durationSeconds,
      )
    : { accepted: true as const };
  if (!station.accepted) return rejectCommand(input, 'AgentSeeDoctor', station.reason);
  const stationCharge = station.charge && facilityChargeEvent(input, 0, station.charge);
  if (stationCharge && !stationCharge.accepted)
    return rejectCommand(input, 'AgentSeeDoctor', stationCharge.reason);
  // public-services-v1: the hospital's terms are the residents' setting; the healthcare account,
  // then the treasury, pay the public share; admissions per hour are finite.
  const care = input.projection.publicServices
    ? decideWorldPublicCare(
        stationCharge ? applyWorldEvent(input.projection, stationCharge.event) : input.projection,
        agent.agentId,
        payloadResult.payload.durationSeconds,
      )
    : undefined;
  if (care && !care.accepted) return rejectCommand(input, 'AgentSeeDoctor', care.reason);
  const treatmentCost =
    input.treatmentCost === undefined || care
      ? { status: 'uncharged' as const, reason: 'zero-cost' as const }
      : evaluateMedicalTreatmentCost({
          balance: agent.balance - (station.charge?.amount ?? 0),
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

  const events: WorldEvent[] = stationCharge ? [stationCharge.event] : [];
  if (care?.accepted) {
    const id = `${input.command.id}:event:${events.length}`;
    events.push(
      makeEvent(
        input,
        events.length,
        'PublicCareCharged',
        publicCareChargedPayload(id, agent.agentId, care.quote),
      ),
    );
  }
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
    events.push(makeEvent(input, events.length, 'ClinicFeeCharged', fee));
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

export function handleAgentWorkCommand(input: {
  readonly command: CommandEnvelope<'AgentWork', unknown>;
  readonly projection: WorldProjection;
  readonly wageCalculator: (occupationName: string) => number;
  readonly laborPay?: LaborPayPolicy;
  readonly laborCost: {
    readonly energyCostPerHour: number;
    readonly satietyCostPerHour: number;
  };
  readonly criticalThresholds: {
    readonly energy: number;
    readonly health: number;
  };
  /** resident-mood-v1: mood/stress efficiency multiplies the wage the work earns. */
  readonly mood?: ResidentMoodPolicy;
  readonly tax?: TaxPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentWorkPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentWork', payloadResult.reason);
  }

  const payload = payloadResult.payload;
  if (agent.job !== payload.occupationName) {
    return rejectCommand(
      input,
      'AgentWork',
      refusal('job-mismatch', { needed: payload.occupationName }),
    );
  }

  if (
    isIncapacitated({
      energy: agent.physiology.energy,
      health: agent.physiology.health,
      energyCriticalThreshold: input.criticalThresholds.energy,
      healthCriticalThreshold: input.criticalThresholds.health,
    })
  ) {
    return rejectCommand(input, 'AgentWork', 'agent is incapacitated');
  }

  const enterprise =
    payload.enterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.enterpriseId];
  if (payload.enterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise)) {
      return rejectCommand(input, 'AgentWork', 'enterprise is missing or closed');
    }
    if (!enterprise.employeeAgentIds.includes(agent.agentId)) {
      return rejectCommand(input, 'AgentWork', refusal('agent is not an enterprise employee'));
    }
    if (enterprise.occupationName !== payload.occupationName) {
      return rejectCommand(input, 'AgentWork', 'enterprise occupation does not match work');
    }
  }

  // Enterprise employees earn the contracted wage offer recorded at join time;
  // legacy members without an offer and non-enterprise work fall back to the
  // world wage regime.
  // Fixed standing wage: mood efficiency affects production/study output, not this accepted pay.
  const quote =
    enterprise?.employeeWageOffers?.[agent.agentId] ?? input.wageCalculator(payload.occupationName);
  const wageResult = parsePayload(() =>
    input.laborPay ? calculateLaborPay(quote, payload.laborSeconds, input.laborPay) : quote,
  );
  if (wageResult.status === 'invalid') return rejectCommand(input, 'AgentWork', wageResult.reason);
  const wage = wageResult.payload;
  if (!Number.isFinite(wage) || wage < 0) {
    return rejectCommand(input, 'AgentWork', 'wageCalculator must return a non-negative wage');
  }

  // Settle the wage against its funding source. Employer payroll follows the
  // enterprise wage decision: cash shortfalls accrue wage arrears instead of
  // rejecting the work, and later surpluses repay arrears first. Public wages
  // draw on the treasury when the fiscal feature is on; a short treasury pays
  // a discounted wage without recording public debt. Treasury-free runs keep
  // minting the wage (legacy behavior).
  let fundingSource: 'mint' | 'employer' | 'treasury';
  let paid: number;
  let arrearsBefore: number | undefined;
  let arrearsAfter: number | undefined;
  if (enterprise !== undefined) {
    const currentArrears = enterprise.wageArrears ?? 0;
    const payroll = parsePayload(() =>
      decidePayWage({ wage, balance: enterprise.balance, arrears: currentArrears }),
    );
    if (payroll.status === 'invalid') {
      return rejectCommand(input, 'AgentWork', payroll.reason);
    }
    fundingSource = 'employer';
    paid = payroll.payload.paid;
    arrearsBefore = currentArrears;
    arrearsAfter = payroll.payload.nextArrears;
  } else if (input.projection.treasury !== undefined) {
    fundingSource = 'treasury';
    paid = Math.min(wage, input.projection.treasury);
  } else {
    fundingSource = 'mint';
    paid = wage;
  }

  const nextPhysiology = applyLaborPhysiologyCost({
    ...agent.physiology,
    laborSeconds: payload.laborSeconds,
    energyCostPerHour: input.laborCost.energyCostPerHour,
    satietyCostPerHour: input.laborCost.satietyCostPerHour,
  });
  // Income tax applies to wages actually received; unpaid or discounted parts
  // are not taxable income.
  const incomeTax =
    input.tax === undefined || paid <= 0
      ? 0
      : evaluateIncomeTax({ wageAmount: paid, policy: input.tax });

  const events: WorldEvent[] = [];
  if (paid > 0) {
    events.push(
      makeEvent(input, events.length, 'WagePaid', {
        agentId: agent.agentId,
        occupationName: payload.occupationName,
        amount: paid,
        fundingSource,
        ...(input.laborPay
          ? { laborPayPolicy: input.laborPay, laborSeconds: payload.laborSeconds }
          : {}),
        ...(enterprise === undefined ? {} : { enterpriseId: enterprise.enterpriseId }),
      }),
    );
  }
  if (
    enterprise !== undefined &&
    arrearsBefore !== undefined &&
    arrearsAfter !== undefined &&
    arrearsAfter !== arrearsBefore
  ) {
    events.push(
      makeEvent(input, events.length, 'EnterpriseWageArrearsUpdated', {
        enterpriseId: enterprise.enterpriseId,
        agentId: agent.agentId,
        wageAmount: wage,
        paidAmount: paid,
        previousArrears: arrearsBefore,
        nextArrears: arrearsAfter,
      }),
    );
  }
  if (incomeTax > 0) {
    events.push(
      makeEvent(input, events.length, 'IncomeTaxCharged', {
        agentId: agent.agentId,
        occupationName: payload.occupationName,
        taxableAmount: paid,
        amount: incomeTax,
        previousBalance: agent.balance + paid,
        nextBalance: agent.balance + paid - incomeTax,
      }),
    );
  }
  events.push(
    makeEvent(input, events.length, 'PhysiologyChanged', {
      agentId: agent.agentId,
      previous: agent.physiology,
      next: nextPhysiology,
      reason: 'work',
    }),
  );
  events.push(
    makeAgentActivityTimeCommittedEvent(input, events.length, {
      agentId: agent.agentId,
      activity: 'labor',
      commandType: 'AgentWork',
      durationSeconds: payload.laborSeconds,
    }),
  );
  events.push(
    makeMemoryEvent(input, events.length, {
      summary: `Worked as ${payload.occupationName} for ${payload.laborSeconds} seconds.`,
      status: 'succeeded',
      tags: ['work', payload.occupationName],
      consolidationHint: {
        kind: 'habit',
        patternKey: `work:${payload.occupationName}`,
        statement: `Works as ${payload.occupationName} when conditions allow.`,
      },
    }),
  );
  if (enterprise !== undefined && paid < wage) {
    events.push(
      makeMemoryEvent(input, events.length, {
        summary: `Worked as ${payload.occupationName}, but ${formatYuan(wage - paid)} of the wage went unpaid by ${enterprise.name} (enterprise wage arrears now ${formatYuan(arrearsAfter ?? 0)}).`,
        status: 'succeeded',
        tags: ['work', payload.occupationName, 'wage-arrears', enterprise.enterpriseId],
      }),
    );
  }
  if (fundingSource === 'treasury' && paid < wage) {
    events.push(
      makeMemoryEvent(input, events.length, {
        summary: `Worked as ${payload.occupationName}, but the public treasury paid only ${formatYuan(paid)} of the ${formatYuan(wage)} wage.`,
        status: 'succeeded',
        tags: ['work', payload.occupationName, 'treasury-wage-discount'],
      }),
    );
  }
  return events;
}

export function handleAgentProduceCommand(input: {
  readonly command: CommandEnvelope<'AgentProduce', unknown>;
  readonly enterpriseAuthorization?: ControlAuthorizationPort;
  readonly projection: WorldProjection;
  readonly randomSeed?: string;
  /** The town's goods catalog; without one nothing is producible. */
  readonly goods?: GoodsCatalog;
  readonly recipeOverrides?: readonly ProductionRecipeOverride[];
  readonly productionEfficiency?: ProductionEfficiencyPolicy;
  readonly renewableResources?: RenewableResourcePolicy;
  readonly educationSystem?: EducationSystemPolicy;
  readonly criticalThresholds?: {
    readonly energy: number;
    readonly health: number;
  };
  readonly nextSequence: number;
}): WorldEvent[] {
  if (input.projection.materials?.extraction)
    return rejectCommand(
      input,
      'AgentProduce',
      'physical-production-required: use town production recipes; town sources list; town production create or gather, then start',
    );
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentProducePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentProduce', payloadResult.reason);
  }

  const payload = payloadResult.payload;
  const enterprise =
    payload.enterpriseId === undefined
      ? undefined
      : input.projection.enterprises[payload.enterpriseId];
  if (payload.enterpriseId !== undefined) {
    if (enterprise === undefined || !isEnterpriseOperational(enterprise)) {
      return rejectCommand(input, 'AgentProduce', 'enterprise is missing or closed');
    }
    if (
      !enterpriseMayOperate(enterprise, agent.agentId, 'produce', input.enterpriseAuthorization)
    ) {
      return rejectCommand(input, 'AgentProduce', refusal('enterprise-not-yours-to-trade'));
    }
  }
  if (
    input.criticalThresholds !== undefined &&
    isIncapacitated({
      energy: agent.physiology.energy,
      health: agent.physiology.health,
      energyCriticalThreshold: input.criticalThresholds.energy,
      healthCriticalThreshold: input.criticalThresholds.health,
    })
  ) {
    return rejectCommand(input, 'AgentProduce', 'agent is incapacitated');
  }

  // production-efficiency-v2: the education factor picks up the discrete-level
  // multiplier only when the education system is enabled; legacy
  // continuous-score runs (ablation pins it off) keep the un-multiplied factor.
  const educationLevel =
    input.educationSystem !== undefined && input.educationSystem.enabled
      ? (agent.educationLevel ?? deriveEducationLevel(agent.educationScore, input.educationSystem))
      : undefined;
  if (input.goods === undefined) {
    return rejectCommand(
      input,
      'AgentProduce',
      'commodity-not-producible: town has no goods catalog',
    );
  }
  const productionPlan = planProduction({
    commodityName: payload.commodityName,
    quantity: payload.quantity,
    agent: {
      residentialTier: agent.residentialTier,
      energy: agent.physiology.energy,
      satiety: agent.physiology.satiety,
      health: agent.physiology.health,
      availableLaborSeconds: payload.availableLaborSeconds,
      inventory: enterprise?.inventory ?? agent.inventory,
      educationScore: agent.educationScore,
      ...(educationLevel === undefined ? {} : { educationLevel }),
    },
    rng: createSeededRandom(createProductionRewardSeed({ input, payload, agent })),
    goods: input.goods,
    ...(input.recipeOverrides === undefined ? {} : { recipeOverrides: input.recipeOverrides }),
    ...(input.productionEfficiency === undefined
      ? {}
      : { productionEfficiency: input.productionEfficiency }),
  });

  if (productionPlan.status === 'rejected') {
    return rejectCommand(
      input,
      'AgentProduce',
      productionPlan.short === undefined
        ? `${productionPlan.reason}: ${productionPlan.detail}`
        : refusal('goods-short', productionPlan.short),
    );
  }

  const resourceSettlement =
    input.renewableResources === undefined
      ? undefined
      : evaluateWorldRenewableResourceProduction({
          projection: input.projection,
          agentLocationId: agent.locationId,
          commodityName: payload.commodityName,
          outputQuantity: productionPlan.produced[payload.commodityName] ?? payload.quantity,
          policy: input.renewableResources,
        });
  if (resourceSettlement?.extraction.status === 'rejected') {
    return rejectCommand(
      input,
      'AgentProduce',
      `insufficient-renewable-resource: ${payload.commodityName} requires ${resourceSettlement.extraction.requiredStock}, available ${resourceSettlement.extraction.availableStock}`,
    );
  }

  const events: WorldEvent[] = [];
  if (resourceSettlement !== undefined && resourceSettlement.extraction.status === 'accepted') {
    if (resourceSettlement.regeneration !== undefined) {
      events.push(
        makeEvent(input, events.length, 'RenewableResourceRegenerated', {
          regionId: resourceSettlement.regionId,
          commodityName: resourceSettlement.regeneration.commodityName,
          previousStock: resourceSettlement.regeneration.previousStock,
          nextStock: resourceSettlement.regeneration.nextStock,
          regeneratedStock: resourceSettlement.regeneration.regeneratedStock,
          carryingCapacity: resourceSettlement.regeneration.carryingCapacity,
          cadenceCount: resourceSettlement.cadenceCount,
          settledThrough: resourceSettlement.lastRegenerationAt,
          policyVersion: resourceSettlement.regeneration.policyVersion,
        }),
      );
    }
    events.push(
      makeEvent(input, events.length, 'RenewableResourceExtracted', {
        regionId: resourceSettlement.regionId,
        commodityName: resourceSettlement.extraction.commodityName,
        producerAgentId: agent.agentId,
        outputQuantity: resourceSettlement.extraction.outputQuantity,
        extractedStock: resourceSettlement.extraction.extractedStock,
        previousStock: resourceSettlement.extraction.previousStock,
        nextStock: resourceSettlement.extraction.nextStock,
        carryingCapacity: resourceSettlement.extraction.carryingCapacity,
        lastRegenerationAt: resourceSettlement.lastRegenerationAt,
        policyVersion: resourceSettlement.extraction.policyVersion,
        ...(enterprise === undefined ? {} : { enterpriseId: enterprise.enterpriseId }),
      }),
    );
  }
  events.push(
    makeEvent(input, events.length, 'CommodityProduced', {
      ...(enterprise && enterpriseRequiresManagement(enterprise)
        ? {
            managementAuthority: enterpriseManagementAuthority(
              enterprise,
              agent.agentId,
              'produce',
              input.enterpriseAuthorization,
            )!,
          }
        : {}),
      agentId: agent.agentId,
      produced: productionPlan.produced,
      consumedInputs: productionPlan.consumedInputs,
      energyCost: productionPlan.energyCost,
      satietyCost: productionPlan.satietyCost,
      laborSeconds: productionPlan.laborSeconds,
      ...(productionPlan.productionEfficiency === undefined
        ? {}
        : { productionEfficiency: productionPlan.productionEfficiency }),
      ...(enterprise === undefined ? {} : { enterpriseId: enterprise.enterpriseId }),
    }),
  );
  events.push(
    makeAgentActivityTimeCommittedEvent(input, events.length, {
      agentId: agent.agentId,
      activity: 'production',
      commandType: 'AgentProduce',
      durationSeconds: productionPlan.laborSeconds,
    }),
  );
  events.push(
    makeMemoryEvent(input, events.length, {
      summary: `Produced ${payload.quantity} ${payload.commodityName}.`,
      status: 'succeeded',
      tags: ['produce', payload.commodityName],
      consolidationHint: {
        kind: 'habit',
        patternKey: `produce:${payload.commodityName}`,
        statement: `Produces ${payload.commodityName} when resources are available.`,
      },
    }),
  );
  return events;
}

function createProductionRewardSeed(input: {
  readonly input: Parameters<typeof handleAgentProduceCommand>[0];
  readonly payload: { readonly commodityName: string; readonly quantity: number };
  readonly agent: WorldAgentState;
}): string {
  return [
    'production-reward',
    ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
    input.input.command.simulationId,
    input.input.command.id,
    input.input.projection.clock.now,
    input.agent.agentId,
    input.payload.commodityName,
    input.payload.quantity,
  ].join(':');
}
