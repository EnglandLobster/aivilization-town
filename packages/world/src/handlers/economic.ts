import { isDayWork, publicPostVacancies } from '../publicLabor';
import { refusal, type RefusalReason } from '@aivilization/sim-core';
import { publicHousingSource } from '../publicHousing';
import { hasActiveFormalEmployment } from './enterprise';
import { ownsActiveEnterpriseOffPayroll } from '../publicLabor';
import { getInventoryQuantity, resolveInventoryRequest } from '@aivilization/economy';
import type { CommandEnvelope } from '@aivilization/sim-core';
import {
  publicEmploymentAtCycle,
  publicEmploymentQuota,
  evaluatePublicOccupation,
  calculateApplicationQuota,
  calculateRecruitmentCycleNumber,
  evaluateOccupationApplication,
  evaluateResourceTransferSocialOutcome,
  evaluateResidentialTierUpgrade,
  type EducationSystemPolicy,
  type OccupationCatalog,
  type RecruitmentCyclePolicy,
  type ResidentialTierUpgradePolicy,
} from '@aivilization/society';
import {
  assertAgentApplyJobPayload,
  assertAgentGiveResourcePayload,
  assertAgentUpgradeResidentialTierPayload,
} from '../commands';
import type { WorldEvent } from '../events';
import {
  resolveAgentResidenceLocationId,
  type WorldAgentState,
  type WorldProjection,
} from '../projection';
import { sortedPopulationEducationScores } from '../policyReadViews';
import type { SocialMattersPolicy } from '../matters';
import {
  makeEvent,
  makeMemoryEvent,
  parsePayload,
  planSocialInteractionEvent,
  rejectCommand,
  resolveCommandAgent,
} from './shared';
import { resolveEffectiveApplicationEducationScore } from './occupationQualification';

export function handleAgentGiveResourceCommand(input: {
  readonly command: CommandEnvelope<'AgentGiveResource', unknown>;
  readonly projection: WorldProjection;
  readonly nextSequence: number;
}): WorldEvent[] {
  const sourceAgent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentGiveResourcePayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentGiveResource', payloadResult.reason);
  }
  const payload = payloadResult.payload;
  const targetAgent = input.projection.agents[payload.targetAgentId];
  if (targetAgent === undefined) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      `unknown target agent ${payload.targetAgentId}`,
    );
  }
  if (sourceAgent.agentId === targetAgent.agentId) {
    return rejectCommand(input, 'AgentGiveResource', 'resource transfer target must differ');
  }
  if (
    sourceAgent.locationId === null ||
    targetAgent.locationId === null ||
    sourceAgent.locationId !== targetAgent.locationId
  ) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      refusal('not-in-one-place', { residentId: targetAgent.agentId }),
    );
  }
  const availableQuantity = getInventoryQuantity(sourceAgent.inventory, payload.commodityName);
  const resolved = resolveInventoryRequest(availableQuantity, payload.quantity);
  if (!resolved) {
    return rejectCommand(
      input,
      'AgentGiveResource',
      refusal('goods-short', {
        commodity: payload.commodityName,
        required: payload.quantity,
        available: availableQuantity,
      }),
    );
  }

  const socialOutcome = evaluateResourceTransferSocialOutcome({
    recipientAgentId: targetAgent.agentId,
    providerAgentId: sourceAgent.agentId,
    quantity: resolved.quantity,
  });
  const summary = `${sourceAgent.agentId} gave ${resolved.quantity} ${payload.commodityName} to ${targetAgent.agentId}${
    payload.note === undefined ? '.' : `: ${payload.note}`
  }`;
  const recipientRelation = planSocialInteractionEvent({
    projection: input.projection,
    sourceAgentId: targetAgent.agentId,
    targetAgentId: sourceAgent.agentId,
    summary,
    relationDelta: socialOutcome.relationDelta,
    attitudeDelta: socialOutcome.attitudeDelta,
    outcomePolicyVersion: socialOutcome.policyVersion,
    outcomeSignals: socialOutcome.signals,
  });
  if (recipientRelation.status === 'invalid') {
    return rejectCommand(input, 'AgentGiveResource', recipientRelation.reason);
  }

  const events: WorldEvent[] = [
    makeEvent(input, 0, 'ResourceTransferred', {
      sourceAgentId: sourceAgent.agentId,
      targetAgentId: targetAgent.agentId,
      commodityName: payload.commodityName,
      quantity: resolved.quantity,
      ...(resolved.quantityResolution ? { quantityResolution: resolved.quantityResolution } : {}),
      ...(payload.note === undefined ? {} : { note: payload.note }),
    }),
    makeEvent(input, 1, 'SocialInteractionCompleted', recipientRelation.payload),
    makeMemoryEvent(input, 2, {
      agentId: sourceAgent.agentId,
      kind: 'action',
      summary,
      status: 'succeeded',
      sourceEventOffsets: [0, 1],
      tags: ['resource-transfer', 'provided-help', payload.commodityName, targetAgent.agentId],
    }),
    makeMemoryEvent(input, 3, {
      agentId: targetAgent.agentId,
      kind: 'social-interaction',
      summary,
      status: 'succeeded',
      sourceEventOffsets: [0, 1],
      tags: [
        'resource-transfer',
        'received-help',
        payload.commodityName,
        sourceAgent.agentId,
        ...socialOutcome.signals,
      ],
      consolidationHint: {
        kind: 'social',
        targetAgentId: sourceAgent.agentId,
        relationDelta: socialOutcome.relationDelta,
        attitudeDelta: socialOutcome.attitudeDelta,
        summary,
        outcomePolicyVersion: socialOutcome.policyVersion,
        outcomeSignals: socialOutcome.signals,
      },
    }),
  ];
  // World-verified fulfillment: the transfer itself counts as delivery
  // progress against any matching assigned matter (never self-report).
  return events;
}

/** What somebody has applied for in this round of public posts, and how many they may in all. */
export function publicPostApplications(
  projection: WorldProjection,
  agent: Pick<WorldAgentState, 'agentId' | 'residentialTier'>,
  policy: {
    readonly quotaByResidentialTier: readonly number[];
    readonly recruitmentCycle?: RecruitmentCyclePolicy;
  },
) {
  const { recruitmentCycle } = policy;
  const cycleNumber =
    recruitmentCycle === undefined
      ? 0
      : calculateRecruitmentCycleNumber({
          simulationTime: projection.clock.now,
          cycleDurationMs: recruitmentCycle.cycleDurationMs,
        });
  const employment = projection.publicEmployment
    ? publicEmploymentAtCycle(projection.publicEmployment, cycleNumber)
    : undefined;
  return {
    cycleNumber,
    employment,
    allowed: employment
      ? publicEmploymentQuota(employment.terms, agent.residentialTier)
      : calculateApplicationQuota({
          residentialTier: agent.residentialTier,
          quotaByResidentialTier: policy.quotaByResidentialTier,
        }),
    made: projection.jobApplications.filter(
      (one) =>
        one.agentId === agent.agentId &&
        (recruitmentCycle === undefined || one.cycleNumber === cycleNumber),
    ),
  };
}

export function handleAgentApplyJobCommand(input: {
  readonly command: CommandEnvelope<'AgentApplyJob', unknown>;
  readonly projection: WorldProjection;
  readonly occupations: OccupationCatalog;
  readonly populationEducationScores: readonly number[];
  readonly quotaByResidentialTier: readonly number[];
  readonly recruitmentCycle?: RecruitmentCyclePolicy;
  readonly educationSystem?: EducationSystemPolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() => assertAgentApplyJobPayload(input.command.payload));
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentApplyJob', payloadResult.reason);
  }

  const found = parsePayload(() => publicPostApplications(input.projection, agent, input));
  if (found.status === 'invalid') return rejectCommand(input, 'AgentApplyJob', found.reason);
  const { cycleNumber, employment, allowed, made } = found.payload;
  const refuse = (reason: RefusalReason) =>
    rejectCommand(
      input,
      'AgentApplyJob',
      employment
        ? typeof reason === 'string' && reason !== refusal('unknown-occupation')
          ? `${reason} [public employment revision ${employment.revision}, cycle ${cycleNumber}]`
          : reason
        : reason,
    );
  if (ownsActiveEnterpriseOffPayroll(input.projection, agent.agentId))
    return rejectCommand(input, 'AgentApplyJob', refusal('public-labor-enterprise-owner'));
  if (made.length >= allowed) return refuse(refusal('job-applications-spent', { allowed }));

  const payload = payloadResult.payload;
  const byTheDay = isDayWork(input.projection, payload.occupationName);
  // A post is taken up when the round is settled, and the job of now is given up for it then.
  const holds = hasActiveFormalEmployment(input.projection, agent.agentId);
  if (holds && (byTheDay || agent.job === payload.occupationName))
    return refuse(refusal('already-employed', { job: String(agent.job) }));
  if (byTheDay && publicPostVacancies(input.projection, payload.occupationName) === 0)
    return rejectCommand(input, 'AgentApplyJob', refusal('no-building-site-hires'));
  if (
    !byTheDay &&
    input.recruitmentCycle !== undefined &&
    made.some((application) => application.occupationName === payload.occupationName)
  ) {
    return refuse(refusal('already-applied', { occupation: payload.occupationName }));
  }
  // education-system-v4: vocational-track (中职) applicants are evaluated at
  // their effective education score (raw + tier bonus) for both the
  // eligibility check and the employer ranking; the effective score is
  // recorded on the submission event so replay never recomputes it.
  const effectiveScoreResult = parsePayload(() =>
    resolveEffectiveApplicationEducationScore({
      agent,
      occupationName: payload.occupationName,
      catalog: input.occupations,
      ...(input.educationSystem === undefined ? {} : { educationSystem: input.educationSystem }),
    }),
  );
  if (effectiveScoreResult.status === 'invalid') {
    return refuse(effectiveScoreResult.reason);
  }
  const effectiveEducationScore = effectiveScoreResult.payload;
  const applicationResult = parsePayload(() =>
    (employment
      ? (options: Parameters<typeof evaluateOccupationApplication>[0]) =>
          evaluatePublicOccupation({ ...options, terms: employment.terms })
      : evaluateOccupationApplication)({
      occupationName: payload.occupationName,
      agent: {
        residentialTier: agent.residentialTier,
        educationScore: effectiveEducationScore,
        inventory: agent.inventory,
      },
      populationEducationScores: sortedPopulationEducationScores(input.populationEducationScores),
      catalog: input.occupations,
    }),
  );
  if (applicationResult.status === 'invalid') {
    return refuse(applicationResult.reason);
  }
  if (applicationResult.payload.status === 'rejected') {
    return refuse(`${applicationResult.payload.reason}: ${applicationResult.payload.detail}`);
  }

  const consumedInventory = applicationResult.payload.consumedInventory;
  const prerequisiteEvents: WorldEvent[] = Object.entries(consumedInventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity], index) =>
      makeEvent(input, index, 'InventoryChanged', {
        agentId: agent.agentId,
        itemName,
        delta: -quantity,
        reason: 'job-application-prerequisite',
      }),
    );
  const baseOffset = prerequisiteEvents.length;
  const applicationId = `${input.command.id}:application`;
  const submittedEvent = makeEvent(input, baseOffset, 'JobApplicationSubmitted', {
    applicationId,
    cycleNumber,
    ...(employment ? { publicEmploymentRevision: employment.revision } : {}),
    agentId: agent.agentId,
    occupationName: payload.occupationName,
    residentialTier: agent.residentialTier,
    educationScore: agent.educationScore,
    ...(effectiveEducationScore === agent.educationScore ? {} : { effectiveEducationScore }),
  });

  // Hands for the building sites are taken on as they come; every other post waits for its round.
  if (input.recruitmentCycle !== undefined && !byTheDay) {
    return [
      ...prerequisiteEvents,
      submittedEvent,
      makeMemoryEvent(input, baseOffset + 1, {
        summary: `Submitted an application for ${payload.occupationName} in recruitment cycle ${cycleNumber}.`,
        status: 'succeeded',
        tags: ['apply-job', payload.occupationName, `recruitment-cycle:${cycleNumber}`],
        consolidationHint: {
          kind: 'habit',
          patternKey: `apply-job:${payload.occupationName}`,
          statement: `Applies for ${payload.occupationName} when qualified.`,
        },
      }),
    ];
  }

  return [
    ...prerequisiteEvents,
    submittedEvent,
    makeEvent(input, baseOffset + 1, 'JobAssigned', {
      applicationId,
      cycleNumber,
      agentId: agent.agentId,
      occupationName: payload.occupationName,
      previousJob: agent.job,
    }),
    makeMemoryEvent(input, baseOffset + 2, {
      summary: `Applied for ${payload.occupationName} and was assigned.`,
      status: 'succeeded',
      tags: ['apply-job', payload.occupationName],
      consolidationHint: {
        kind: 'habit',
        patternKey: `apply-job:${payload.occupationName}`,
        statement: `Applies for ${payload.occupationName} when qualified.`,
      },
    }),
  ];
}

export function handleAgentUpgradeResidentialTierCommand(input: {
  readonly command: CommandEnvelope<'AgentUpgradeResidentialTier', unknown>;
  readonly projection: WorldProjection;
  readonly policy: ResidentialTierUpgradePolicy;
  readonly nextSequence: number;
}): WorldEvent[] {
  const agent = resolveCommandAgent(input.projection, input.command);
  const payloadResult = parsePayload(() =>
    assertAgentUpgradeResidentialTierPayload(input.command.payload),
  );
  if (payloadResult.status === 'invalid') {
    return rejectCommand(input, 'AgentUpgradeResidentialTier', payloadResult.reason);
  }

  const { targetResidentialTier, housemateIds = [] } = payloadResult.payload;
  const home = resolveAgentResidenceLocationId(input.projection, agent);
  const housemates = housemateIds.flatMap((id) => {
    const one = input.projection.agents[id];
    return one !== undefined &&
      home !== null &&
      resolveAgentResidenceLocationId(input.projection, one) === home
      ? [one]
      : [];
  });
  // Whoever lives with somebody whose home is that far has it already.
  const fitted = housemates.find((one) => one.residentialTier >= targetResidentialTier);
  if (fitted !== undefined && targetResidentialTier > agent.residentialTier)
    return [
      makeEvent(input, 0, 'ResidentialTierUpgraded', {
        ...publicHousingSource(input.projection),
        agentId: agent.agentId,
        previousResidentialTier: agent.residentialTier,
        nextResidentialTier: fitted.residentialTier,
        currencyCost: 0,
        consumedInventory: {},
        homeKeeperId: fitted.homeKeeperId ?? fitted.agentId,
      }),
    ];
  const sharing = housemates
    .filter((one) => one.residentialTier < targetResidentialTier)
    .map((one) => one.agentId);
  const decision = evaluateResidentialTierUpgrade({
    agent: {
      residentialTier: agent.residentialTier,
      balance: agent.balance,
      educationScore: agent.educationScore,
      inventory: agent.inventory,
    },
    targetResidentialTier,
    policy: input.policy,
  });
  if (decision.status === 'rejected') {
    return rejectCommand(input, 'AgentUpgradeResidentialTier', decision.refused);
  }

  return [
    makeEvent(input, 0, 'ResidentialTierUpgraded', {
      ...publicHousingSource(input.projection),
      agentId: agent.agentId,
      previousResidentialTier: decision.previousResidentialTier,
      nextResidentialTier: decision.nextResidentialTier,
      currencyCost: decision.currencyCost,
      consumedInventory: decision.consumedInventory,
      ...(sharing.length === 0 ? {} : { housemateIds: sharing }),
    }),
    makeMemoryEvent(input, 1, {
      summary: `Upgraded residential tier from ${decision.previousResidentialTier} to ${decision.nextResidentialTier}.`,
      status: 'succeeded',
      tags: ['upgrade-residential-tier', String(decision.nextResidentialTier)],
      consolidationHint: {
        kind: 'habit',
        patternKey: `upgrade-residential-tier:${decision.nextResidentialTier}`,
        statement: `Invests in residential tier ${decision.nextResidentialTier} when upgrade requirements are met.`,
      },
    }),
  ];
}
