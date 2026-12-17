import { assertPhysicalHousingTimeInterval } from '../physicalHousingRest';
import { residentialUpkeepAccountingTransaction } from '../accountingFacts';
import { advanceEstateCreditTime } from './estateCreditTime';
import { publicHousingSource } from '../publicHousing';
import { publicEmploymentAtCycle, publicRecruitmentPolicy } from '@aivilization/society';
import {
  settlePublicLaborInterval,
  stopUnavailablePublicLabor,
  assertPublicLaborTimePolicy,
  publicPostVacancies,
} from '../publicLabor';
import { advanceClock, createSeededRandom, rollProbabilityPercent } from '@aivilization/sim-core';
import { progressResidentStudyEvents, residentStudyPromotionEvents } from '../residentStudy';
import { progressResidentLaborEvents, stopUnavailableResidentLabor } from '../residentLabor';
import { factoryCompletionEvents } from '../industryFactory';
import { settleProductiveMaterialInterval } from '../productiveMaterialTime';
import { stopUnavailableProductiveWork } from '../productiveEmploymentLifecycle';
import {
  assertResidentRestTimeCompatibility,
  splitRestIntervals,
  settleElapsedBodyInterval,
} from '../residentRestTime';
import {
  calculateNetWorth,
  decayExternalTradeBalance,
  EXTERNAL_MARKET_LIQUIDITY_V2_VERSION,
  rebalanceMarketPoolLiquidity,
  rebalanceMarketPoolLiquidityPricePreserving,
  validateExternalTradePolicy,
  type ExternalMarketLiquidityPolicy,
  type ExternalTradePolicy,
} from '@aivilization/economy';
import type { AgentId, CommandEnvelope, LoanId } from '@aivilization/sim-core';
import { isStateOwnedEnterprise, type EnterprisePolicy } from '@aivilization/enterprise';
import {
  applyCreditV2DomainEvent,
  assessLiquidAssets,
  CREDIT_V2_RISK_POLICY,
  decideLiquidateDeceasedCustomerV2,
  isTimeWeightedBank,
  CREDIT_SHARED_CASH_BUDGET_POLICY,
  decideLiquidateDeceasedCustomer,
  type BankState,
} from '@aivilization/credit';
import type { CreditPolicy } from '@aivilization/credit';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  activeFactorySessions,
  factoryStateOf,
  type IndustryFactoryPolicy,
} from '../industryFactoryModel';
import {
  decideCloseEnterpriseOnOwnerDeparture,
  decideLeaveEnterprise,
} from '@aivilization/enterprise';
import {
  applyPassivePhysiologicalDecay,
  applySleepDeprivationHealthDecay,
  applyStarvationHealthDecay,
  applyStochasticIllnessHealthDecay,
  assertValidStochasticIllnessPolicy,
  assertValidServiceQualityPolicy,
  assertValidLandValuePolicy,
  assertValidTownCalendarPolicy,
  calculateStochasticIllnessProbabilityPercent,
  calculateCompletedRecruitmentCycleNumbers,
  deriveEducationLevel,
  evaluateAutomaticPromotion,
  evaluateEducationExamCycle,
  evaluateIllnessDeath,
  evaluateLifestyleTier,
  evaluateOldAgeDeath,
  evaluateOutMigrationDecision,
  evaluatePhysiologicalSafetyNet,
  evaluateRegionalLandValue,
  evaluateServiceQuality,
  evaluateResidentialArrears,
  evaluateResidentialUpkeep,
  evaluateRetirement,
  evaluateSafetyNetSubsidy,
  evaluateWellbeing,
  evaluateResidentMood,
  effectiveDietTier,
  illnessRiskPercentForInterval,
  evaluateIllnessOnset,
  illnessHealthDecay,
  illnessRecoverAt,
  residentMoodTerms,
  calculatePensionAccrual,
  deriveAgentAgeMs,
  deriveLifecycleStage,
  listTownDayPhaseStarts,
  resolveAgentLifespanMs,
  resolveResidentialUpkeepRate,
  resolveTownDayPhase,
  SOCIAL_RELATION_DECAY_POLICY_VERSION,
  settlePublicBudget,
  progressResidentRest,
  interruptResidentRest,
  resolveRecruitmentCycle,
  type EducationSystemPolicy,
  type EducationLevel,
  type LandValuePolicy,
  type LifecyclePolicy,
  type LifestylePolicy,
  type OutMigrationPolicy,
  type PhysiologicalSafetyNetPolicy,
  type RecruitmentCyclePolicy,
  type PublicBudgetPolicy,
  type ResidentialUpkeepPolicy,
  type ResidentialAssignmentPolicy,
  type ServiceQualityPolicy,
  type TownPublicService,
  type SafetyNetSubsidyPolicy,
  type SleepDeprivationHealthDecayPolicy,
  type StarvationHealthDecayPolicy,
  type StochasticIllnessPolicy,
  type ConsumptionPolicy,
  type TaxPolicy,
  type TownCalendarPolicy,
  type WellbeingPolicy,
  type ResidentMoodPolicy,
  type ResidentMoodSocialInputs,
} from '@aivilization/society';
import { assertAdvanceSimulationTimePayload } from '../commands';
import type { WorldEvent } from '../events';
import {
  applyWorldEvent,
  resolveAgentAgeAnchorMs,
  resolveAgentResidenceLocationId,
  type WorldAgentState,
  type WorldProjection,
} from '../projection';
import {
  iterateMarketPoolsByRegion,
  regionIdFromPoolKey,
  resolveAgentRegion,
  resolveMarketPoolKey,
  resolveRegionId,
} from '../regionalMarkets';
import {
  assertTownWeatherPolicy,
  isTownWeatherTransitionDue,
  listTownWeatherTransitionBoundaries,
  sampleTownWeatherTransition,
  type TownWeatherPolicy,
} from '../weather';
import { appendDueBulletinEvents } from './bulletin';
import { appendMatterClosureWithSocialOutcome } from './matters';
import { appendCompletedTravelArrivals } from './movement';
import { appendEnterpriseLifecycleEvents } from './enterpriseLifecycle';
import { appendCreditAccrualEvents } from './creditLifecycle';
import { isMatterExpiryWithoutBreach } from '../matters';
import { resolveRegionalServiceQualitySummary } from '../serviceQuality';
import { makeEvent, makeMemoryEvent } from './shared';
import {
  initialWorldMoodState,
  sumMoodLaborBuckets,
  updateMoodLaborBuckets,
  type WorldMoodState,
} from '../mood';
import { applyWorldEventPrecisely, residentStudyView, WorldEventBatch } from '../worldEventBatch';
import { createProjectionDraft, withProjectionDraft } from '../projectionDraft';
import { passiveResidentIds } from '../civPresence';
import { isAgentOnOutwork } from '../outwork';

export type AdvanceSimulationTimeInput = {
  readonly command: CommandEnvelope<'AdvanceSimulationTime', unknown>;
  readonly projection: WorldProjection;
  readonly randomSeed?: string;
  readonly sleepDeprivation?: SleepDeprivationHealthDecayPolicy;
  readonly starvation?: StarvationHealthDecayPolicy;
  readonly stochasticIllness?: StochasticIllnessPolicy;
  readonly weather?: TownWeatherPolicy;
  /**
   * Optional town-calendar policy (town-calendar-v1). When present,
   * AdvanceSimulationTime emits one TownDayPhaseChanged per crossed phase
   * start (never merged across phases) and settles the passive physiological
   * decay per agent and interval. Omitted keeps the world calendar-free and
   * decay-free, byte-for-byte identical to legacy runs.
   */
  readonly calendar?: TownCalendarPolicy;
  /**
   * Optional versioned town-lifecycle policy. When present, the
   * lifecycle block settles at the END of each settlement interval (the agent
   * was alive for that interval's charges): stage transitions (AgentAged),
   * forced retirement with the treasury pension (AgentRetired + PensionPaid),
   * and pre-rolled-lifespan or illness deaths with full estate liquidation
   * (EnterpriseEmployeeLeft, LoanWrittenOff/DepositForfeited, AgentDied).
   * Omitted keeps the population static, byte-for-byte identical to legacy
   * runs.
   */
  readonly lifecycle?: LifecyclePolicy;
  /**
   * Optional migration policy (town-migration-v2+). This owner-scoped handler
   * settles departures; demand-driven arrivals are authority-scoped. When present, the
   * population-turnover block additionally evaluates the CS2 NotHappy
   * departure rule per agent and cadence: persistently unhappy agents leave
   * town with the full estate liquidation (shared with death). Omitted keeps
   * the population closed, byte-for-byte identical to legacy runs.
   */
  readonly migration?: OutMigrationPolicy;
  readonly residentialUpkeep?: ResidentialUpkeepPolicy;
  readonly residentialAssignment?: ResidentialAssignmentPolicy;
  readonly landValue?: LandValuePolicy;
  /** Authority-scoped because service occupancy must be measured town-wide. */
  readonly serviceQuality?: ServiceQualityPolicy;
  /**
   * Application-supplied, already-settled public-service funding for each
   * service-quality boundary. A simulation-wide authority uses this to combine
   * the owner partitions' real budget decisions without replaying their cash
   * movements in the global projection. Omitted keeps the local event-derived
   * funding path.
   */
  readonly serviceQualityFundingBySettledAt?: Readonly<
    Record<number, Partial<Record<TownPublicService, number>>>
  >;
  readonly safetyNetSubsidy?: SafetyNetSubsidyPolicy;
  readonly physiologicalSafetyNet?: PhysiologicalSafetyNetPolicy;
  readonly recruitmentCycle?: RecruitmentCyclePolicy;
  readonly consumption?: ConsumptionPolicy;
  readonly externalMarket?: ExternalMarketLiquidityPolicy;
  readonly externalTrade?: ExternalTradePolicy;
  readonly publicBudget?: PublicBudgetPolicy;
  readonly enterprise?: EnterprisePolicy;
  readonly tax?: TaxPolicy;
  readonly credit?: CreditPolicy;
  /**
   * Discrete education-system policy. When enabled, each settled agent whose
   * score crossed the next compulsory threshold automatically advances one
   * level (EducationLevelChanged), and each crossed exam-cycle boundary
   * resolves the pending exam applications of that cycle (EducationExamResolved
   * + EducationExamCycleCompleted). Absent or disabled never emits education
   * events, keeping legacy runs byte-for-byte.
   */
  readonly educationSystem?: EducationSystemPolicy;
  /**
   * Optional lifestyle (wealth-tier) policy, consumed only as a wellbeing
   * factor input: the per-agent lifestyle tier is derived with the same
   * evaluateLifestyleTier function and region-visible market pools the read
   * path uses. Absent keeps the lifestyle contribution at 0.
   */
  readonly lifestyle?: LifestylePolicy;
  /**
   * Optional town-wellbeing policy. When present,
   * AdvanceSimulationTime settles the durable per-agent wellbeing scalar after
   * the physiology and safety-net effects (so it reads this tick's freshest
   * axes) and emits WellbeingChanged whenever the value moves. Absent keeps
   * runs wellbeing-free, byte-for-byte identical to legacy runs.
   */
  readonly wellbeing?: WellbeingPolicy;
  /**
   * Optional resident-mood-v1 policy. When present, time advancement settles each resident's two
   * private dimensions (mood, stress), the actual work window behind overwork, and the continuous
   * illness (deterministic seeded onset, health decay, natural recovery). Absent keeps the town
   * exactly as before: no mood events, no projection keys, the historical illness policy untouched.
   */
  readonly mood?: ResidentMoodPolicy;
  /**
   * resident-mood-v3: each resident's social situation, adapted by the application from committed
   * facts at the start of this advance and constant over it. Ignored by v1; absent means none.
   */
  readonly moodSocialByAgent?: Readonly<Record<string, ResidentMoodSocialInputs>>;
  /** Bodies this advance leaves alone: no hunger, tiredness, illness or mood settlement. */
  readonly bodyDecayExemptAgentIds?: ReadonlySet<string>;
  readonly timeSettlementAmortization?: { readonly buckets: number };
  /** Industry S3: the use-space config and factory policy that advance line batch sessions. */
  readonly useSpace?: UseSpaceConfig;
  readonly industryFactory?: IndustryFactoryPolicy;
  readonly nextSequence: number;
};
export function handleAdvanceSimulationTimeCommand(
  input: AdvanceSimulationTimeInput,
): WorldEvent[] {
  return input.projection.estateCredit
    ? advanceEstateCreditTime(input, handleAdvanceSimulationTimeInterval)
    : handleAdvanceSimulationTimeInterval(input);
}
/**
 * `events.reduce(applyWorldEvent, projection)` in a copy-on-write draft of its own: the folded
 * read model copies each table it writes once instead of once per event (RFC W2a D15(f)). The
 * intermediate projections are never seen, and the result is never written after the draft ends.
 */
function foldedProjection(
  projection: WorldProjection,
  events: readonly WorldEvent[],
): WorldProjection {
  // scale-engine-v3 E4: a declared resident-keyed event (an arrival) is applied narrowed.
  return withProjectionDraft(createProjectionDraft(), () =>
    events.reduce((folded, event) => applyWorldEventPrecisely(folded, event), projection),
  );
}
/**
 * Legacy journals (before cross-district boarding refused resting riders) could leave an active
 * rest session recorded at one place while its actor already had a journey that arrives at
 * another. The physical-housing evidence rule correctly refuses that overlap, so a resumed journal
 * closes the stale rest at the clock it is resumed from before time advances; new advances cannot
 * create the overlap. The interruption is an ordinary `ResidentRestSessionChanged` fact, not a
 * silent field repair.
 */
function repairLegacyRestTravelConflict(input: AdvanceSimulationTimeInput): {
  readonly events: readonly WorldEvent[];
  readonly projection: WorldProjection;
} {
  if (!input.projection.physicalHousingRest || !input.projection.residentRest) {
    return { events: [], projection: input.projection };
  }
  let projection = input.projection;
  const events: WorldEvent[] = [];
  const actorIds = Object.keys(projection.residentRest!.activeByActor).sort();
  for (const actorId of actorIds) {
    const id = projection.residentRest!.activeByActor[actorId];
    if (id === undefined) continue;
    const session = projection.residentRest!.sessions[id];
    if (session === undefined || session.status !== 'active') continue;
    const agent = projection.agents[actorId];
    const transit = projection.transitByAgent?.[actorId];
    const conflict =
      (agent !== undefined && agent.locationId !== session.locationId) ||
      (transit !== undefined && transit.toLocationId !== session.locationId);
    if (!conflict) continue;
    let current = session;
    if (current.settledAt < projection.clock.now) {
      const progressed = progressResidentRest(projection.residentRest!, id, projection.clock.now);
      if (!progressed.accepted) throw Error(progressed.reason);
      for (const event of progressed.events) {
        const next = makeEvent(input, events.length, 'ResidentRestSessionChanged', {
          previousRevision: event.previousRevision,
          session: event.session,
        });
        projection = applyWorldEvent(projection, next);
        events.push(next);
      }
      current = projection.residentRest!.sessions[id]!;
    }
    if (current.status !== 'active') continue;
    const stopped = interruptResidentRest({
      state: projection.residentRest!,
      actorId,
      id,
      expectedRevision: current.revision,
      at: projection.clock.now,
    });
    if (!stopped.accepted) throw Error(stopped.reason);
    for (const event of stopped.events) {
      const next = makeEvent(input, events.length, 'ResidentRestSessionChanged', {
        previousRevision: event.previousRevision,
        session: event.session,
      });
      projection = applyWorldEvent(projection, next);
      events.push(next);
    }
  }
  return { events, projection };
}
function handleAdvanceSimulationTimeInterval(
  commandInput: AdvanceSimulationTimeInput,
): WorldEvent[] {
  if (commandInput.stochasticIllness !== undefined) {
    assertValidStochasticIllnessPolicy(commandInput.stochasticIllness);
  }
  const payload = assertAdvanceSimulationTimePayload(commandInput.command.payload);
  const originalProjection = commandInput.projection;
  const repair = repairLegacyRestTravelConflict(commandInput);
  const input: AdvanceSimulationTimeInput =
    repair.events.length === 0 ? commandInput : { ...commandInput, projection: repair.projection };
  const previous = input.projection.clock;
  const next = advanceClock(previous, payload.deltaMs);
  assertPhysicalHousingTimeInterval(input.projection, previous.now, next.now);
  const events: WorldEvent[] = [...repair.events];
  events.push(
    makeEvent(input, events.length, 'SimulationTimeAdvanced', {
      previous: { ...previous },
      next: { ...next },
      deltaMs: payload.deltaMs,
      socialRelationDecayPolicyVersion: SOCIAL_RELATION_DECAY_POLICY_VERSION,
    }),
  );
  appendCompletedTravelArrivals({ input, events, nextSimulationTime: next.now });
  appendDueBulletinEvents({ input, events, nextSimulationTime: next.now });
  appendPetitionExpiryEvents({ input, events, nextSimulationTime: next.now });
  appendMatterExpiryEvents({ input, events, nextSimulationTime: next.now });
  appendWeatherTransitionEvent({
    input,
    events,
    nextSimulationTime: next.now,
  });
  appendTownDayPhaseChangedEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  appendExpiredDurableGoodEvents({ input, events, nextSimulationTime: next.now });
  appendExternalMarketRebalanceEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  appendExternalTradeBalanceDecayEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  // A resident town settles each budget boundary in time order with its residents' cadences, so
  // the budget sees the treasury of that moment whatever the advance length.
  const budgetInSettlement =
    input.projection.residentRest !== undefined && input.serviceQuality === undefined;
  if (!budgetInSettlement)
    appendPublicBudgetEvents({
      input,
      events,
      previousSimulationTime: previous.now,
      nextSimulationTime: next.now,
    });
  appendRegionalServiceQualityEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  // Land value re-evaluation precedes upkeep settlement so the same tick's
  // housing charges price against the freshly updated index timeline.
  const landValue = appendRegionalLandValueEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  // Enterprise tax audit fields and decisions must see town-wide events that
  // precede them in this command (most importantly PublicBudgetSpent). Keeping
  // the command's original projection here lets a later tax payload resurrect
  // a stale treasury value even though replay applies the budget event first.
  const projectionBeforeEnterprise = foldedProjection(originalProjection, events);
  if (!input.projection.residentLabor)
    appendEnterpriseLifecycleEvents({
      command: input.command,
      projection: projectionBeforeEnterprise,
      nextSequence: input.nextSequence,
      events,
      previousSimulationTime: previous.now,
      nextSimulationTime: next.now,
      ...(input.enterprise === undefined ? {} : { policy: input.enterprise }),
      ...(input.tax === undefined ? {} : { tax: input.tax }),
    });

  if (
    input.projection.residentRest === undefined &&
    input.sleepDeprivation === undefined &&
    input.starvation === undefined &&
    input.stochasticIllness === undefined &&
    input.weather === undefined &&
    input.calendar === undefined &&
    input.lifecycle === undefined &&
    input.migration === undefined &&
    input.residentialUpkeep === undefined &&
    input.safetyNetSubsidy === undefined &&
    input.physiologicalSafetyNet === undefined &&
    input.recruitmentCycle === undefined &&
    input.credit === undefined &&
    input.wellbeing === undefined &&
    input.mood === undefined &&
    input.educationSystem?.enabled !== true
  ) {
    return events;
  }

  // Fold every town-wide event emitted above before household settlement.
  // This is the in-command read model: dividends, enterprise closures, public
  // spending, arrivals, and other earlier facts must affect later charges,
  // credit collection, pensions, and subsidies exactly as replay order does.
  const preSettlementProjection = foldedProjection(originalProjection, events);
  // Travel arrivals are also emitted above, but residential settlement
  // deliberately segments the interval at each arrivesAt. Keep the interval's
  // starting location/transit view while carrying every other evolved field
  // (notably balances, jobs, enterprise state, and treasury) into settlement.
  const intervalStartAgents = Object.fromEntries(
    Object.values(input.projection.agents).map((agent) => {
      const evolved = preSettlementProjection.agents[agent.agentId] ?? agent;
      return [agent.agentId, { ...evolved, locationId: agent.locationId }];
    }),
  );
  // W5 S5: passive settlement covers only residents present in this town (identity with no slice).
  // outwork: residents away working outside pay their living costs outside and do not decay here.
  const passive = passiveResidentIds(input.projection);
  const allAgents = Object.values(intervalStartAgents)
    .filter(
      (agent) => passive.has(agent.agentId) && !isAgentOnOutwork(input.projection, agent.agentId),
    )
    .sort((left, right) =>
      input.projection.residentLabor
        ? left.agentId < right.agentId
          ? -1
          : left.agentId > right.agentId
            ? 1
            : 0
        : left.agentId.localeCompare(right.agentId),
    );
  const physiologyByAgent = new Map<AgentId, WorldAgentState['physiology']>();
  const balanceByAgent = new Map<AgentId, number>();
  const arrearsByAgent = new Map<AgentId, number>();
  const tierByAgent = new Map<AgentId, number>();
  const wellbeingByAgent = new Map<AgentId, number>();
  // resident-mood-v1: durable private state across the catch-up intervals of one advance, seeded
  // from the projection. The mood slice is absent in every town that did not enable the policy.
  const moodByAgent = new Map<AgentId, WorldMoodState>();
  // Lifecycle block bookkeeping: agents that died or retired during this
  // advance. Dead agents are excluded from every later settlement of the same
  // advance (their projection entry is gone; the fallback in the interval
  // agents list would otherwise resurrect the stale snapshot); both sets also
  // cancel pending job/exam applications resolved after the settlement loop.
  const deceasedAgentIds = new Set<AgentId>();
  const retiredAgentIds = new Set<AgentId>();

  // Optional per-agent settlement amortization: each agent settles only when its
  // stable bucket matches the current tick. Missed cadences are replayed one by
  // one so probabilistic and stateful effects retain their per-tick semantics.
  const amortization = input.timeSettlementAmortization;
  if (input.projection.residentRest) assertResidentRestTimeCompatibility(input);
  if (amortization !== undefined) {
    if (!Number.isInteger(amortization.buckets) || amortization.buckets < 1) {
      throw new Error('timeSettlementAmortization.buckets must be a positive integer');
    }
    if (payload.deltaMs <= 0) {
      throw new Error('timeSettlementAmortization requires a positive deltaMs cadence');
    }
  }
  const settlementTickIndex =
    amortization === undefined ? 0 : Math.floor(next.now / payload.deltaMs);
  const previousSettledAt = (agent: WorldAgentState): number =>
    input.projection.timeSettlementByAgent?.[agent.agentId] ?? resolveAgentAgeAnchorMs(agent);
  const shouldSettleAgent = (agent: WorldAgentState): boolean =>
    amortization === undefined ||
    settlementTickIndex % amortization.buckets ===
      hashAgentSettlementBucket(agent.agentId) % amortization.buckets;
  // Versioned turnover effects own independent simulation-time grids. Use the
  // UNION of their boundaries: choosing the minimum cadence and executing
  // every policy on that grid makes an hourly starvation policy accidentally
  // multiply daily lifecycle and migration rolls. Exact v1 policies retain
  // the historical shared-minimum grid, while v2+ policies are gated to their
  // own boundaries below.
  assertPublicLaborTimePolicy(input.projection, input);
  const turnoverSettlementCadencesMs = [
    ...(input.projection.publicLabor
      ? [
          input.projection.publicLabor.configuration.policy.cadenceMs,
          ...(input.recruitmentCycle ? [input.recruitmentCycle.cycleDurationMs] : []),
        ]
      : []),
    ...(input.projection.productiveEmployment && input.projection.materials
      ? [input.projection.materials.policy.settlementIntervalMs]
      : []),
    ...(input.projection.residentLabor
      ? [
          input.projection.residentLabor.configuration.policy.cadenceMs,
          ...(input.enterprise?.solvency ? [input.enterprise.solvency.evaluationCadenceMs] : []),
          ...(input.enterprise?.dividend ? [input.enterprise.dividend.paymentCadenceMs] : []),
        ]
      : []),
    ...(input.projection.residentStudy
      ? [input.projection.residentStudy.configuration.source.formalPromotionCadenceMs]
      : []),
    ...(input.projection.residentRest ? [input.projection.residentRest.policy.cadenceMs] : []),
    ...(input.mood === undefined ? [] : [residentMoodTerms(input.mood).checkCadenceMs]),
    ...(input.lifecycle === undefined ? [] : [input.lifecycle.settlementCadenceMs]),
    ...(input.migration === undefined ? [] : [input.migration.settlementCadenceMs]),
    ...(input.starvation === undefined ? [] : [input.starvation.settlementCadenceMs]),
    ...(input.stochasticIllness?.settlementCadenceMs === undefined || input.mood !== undefined
      ? []
      : [input.stochasticIllness.settlementCadenceMs]),
  ];
  const usesLegacySharedTurnoverGrid =
    input.lifecycle?.policyVersion === 'town-lifecycle-v1' ||
    input.migration?.policyVersion === 'town-migration-v1' ||
    input.starvation?.policyVersion === 'starvation-health-decay-v1';
  const settlementCadencesMs =
    next.now === previous.now
      ? []
      : usesLegacySharedTurnoverGrid
        ? [Math.min(payload.deltaMs, ...turnoverSettlementCadencesMs)]
        : [
            ...turnoverSettlementCadencesMs,
            ...(amortization === undefined ? [] : [payload.deltaMs]),
          ];
  const settlementIntervalsByAgent = new Map(
    allAgents.map((agent) => [
      agent.agentId,
      shouldSettleAgent(agent)
        ? amortization === undefined
          ? settlementCadencesMs.length === 0
            ? [{ previousSimulationTime: previous.now, currentSimulationTime: next.now }]
            : createSettlementIntervalsForCadences({
                previousSettledAt: previous.now,
                nextSettledAt: next.now,
                cadencesMs: settlementCadencesMs,
              })
          : createSettlementIntervalsForCadences({
              previousSettledAt: previousSettledAt(agent),
              nextSettledAt: next.now,
              cadencesMs:
                settlementCadencesMs.length === 0 ? [payload.deltaMs] : settlementCadencesMs,
            })
        : [],
    ]),
  );
  if (input.projection.residentRest || input.mood !== undefined) {
    // Every resident's intervals are also cut at every job's boundaries. Only a boundary inside the
    // advance can cut one, and cutting twice at the same moment changes nothing.
    const factoryEndsByWorker = new Map<string, number[]>();
    for (const session of activeFactorySessions(factoryStateOf(input.projection)))
      if (session.endsAt > previous.now && session.endsAt < next.now) {
        const list = factoryEndsByWorker.get(session.workerId) ?? [];
        list.push(session.endsAt);
        factoryEndsByWorker.set(session.workerId, list);
      }
    const productionBoundaries = input.projection.productiveEmployment
      ? [
          ...new Set(
            Object.values(input.projection.materials?.productions ?? {}).flatMap((job) => [
              job.session?.until,
              job.sourceExpiresAt,
            ]),
          ),
        ].filter(
          (boundary) => boundary !== undefined && boundary > previous.now && boundary < next.now,
        )
      : [];
    for (const [actorId, intervals] of settlementIntervalsByAgent) {
      const id = input.projection.residentRest?.activeByActor[actorId];
      const session = id ? input.projection.residentRest?.sessions[id] : undefined;
      settlementIntervalsByAgent.set(actorId, splitRestIntervals(intervals, session?.until));
      const studyId = input.projection.residentStudy?.process.activeByActor[actorId];
      const study = studyId ? input.projection.residentStudy?.process.sessions[studyId] : undefined;
      settlementIntervalsByAgent.set(
        actorId,
        splitRestIntervals(settlementIntervalsByAgent.get(actorId)!, study?.until),
      );
      const laborId = input.projection.residentLabor?.process.activeByActor[actorId];
      const labor = laborId ? input.projection.residentLabor?.process.sessions[laborId] : undefined;
      settlementIntervalsByAgent.set(
        actorId,
        splitRestIntervals(settlementIntervalsByAgent.get(actorId)!, labor?.until),
      );
      const publicWorkId = input.projection.publicLabor?.process.activeByActor[actorId];
      const publicWork = publicWorkId
        ? input.projection.publicLabor?.process.sessions[publicWorkId]
        : undefined;
      settlementIntervalsByAgent.set(
        actorId,
        splitRestIntervals(settlementIntervalsByAgent.get(actorId)!, publicWork?.until),
      );
      for (const boundary of factoryEndsByWorker.get(actorId) ?? [])
        settlementIntervalsByAgent.set(
          actorId,
          splitRestIntervals(settlementIntervalsByAgent.get(actorId)!, boundary),
        );
      for (const boundary of productionBoundaries)
        settlementIntervalsByAgent.set(
          actorId,
          splitRestIntervals(settlementIntervalsByAgent.get(actorId)!, boundary),
        );
    }
  }
  // Each agent's interval ending at a settlement time (the first, as a search would find).
  type Interval = ReturnType<typeof createSettlementIntervalsForCadences>[number];
  const intervalEndingAt = new Map<AgentId, Map<number, Interval>>();
  for (const [agentId, intervals] of settlementIntervalsByAgent) {
    const byEnd = new Map<number, Interval>();
    for (const interval of intervals)
      if (!byEnd.has(interval.currentSimulationTime))
        byEnd.set(interval.currentSimulationTime, interval);
    intervalEndingAt.set(agentId, byEnd);
  }
  const settlementTimes = [
    ...new Set(
      [...settlementIntervalsByAgent.values()].flatMap((intervals) =>
        intervals.map((interval) => interval.currentSimulationTime),
      ),
    ),
  ].sort((left, right) => left - right);
  // In-advance travel arrivals per agent: each switches the region the
  // agent's residential upkeep prices against from its arrivesAt on. Derived
  // from the projection transit slice — the same fact appendCompletedTravel
  // Arrivals settles — so merged and per-cadence advances charge identically.
  const regionArrivalsByAgent = new Map<
    AgentId,
    readonly { readonly atMs: number; readonly regionId: string }[]
  >();
  for (const transit of Object.values(input.projection.transitByAgent ?? {})) {
    if (transit.arrivesAt <= previous.now || transit.arrivesAt > next.now) {
      continue;
    }
    const arrivals = [
      ...(regionArrivalsByAgent.get(transit.agentId) ?? []),
      {
        atMs: transit.arrivesAt,
        regionId: resolveRegionId(input.projection.locations[transit.toLocationId]?.regionId),
      },
    ].sort((left, right) => left.atMs - right.atMs);
    regionArrivalsByAgent.set(transit.agentId, arrivals);
  }
  const projectionWithIntervalStartAgents: WorldProjection = {
    ...preSettlementProjection,
    agents: intervalStartAgents,
  };
  let settlementProjection: WorldProjection;
  if (input.projection.transitByAgent === undefined) {
    const { transitByAgent: completedTransitByAgent, ...withoutTransit } =
      projectionWithIntervalStartAgents;
    void completedTransitByAgent;
    settlementProjection = withoutTransit;
  } else {
    settlementProjection = {
      ...projectionWithIntervalStartAgents,
      transitByAgent: input.projection.transitByAgent,
    };
  }
  // A resident town folds thousands of per-resident events per advance into the settlement
  // projection; one batch keeps that from copying whole per-resident tables for each of them.
  // Other towns keep folding one event at a time.
  const settlementBatch = input.projection.residentRest
    ? new WorldEventBatch(settlementProjection)
    : undefined;
  const fold = (folded: readonly WorldEvent[]) => {
    settlementProjection = settlementBatch
      ? settlementBatch.apply(folded).projection
      : folded.reduce(applyWorldEvent, settlementProjection);
  };
  // Running town-bank state across settlement times; the credit domain decides
  // each accrual boundary and this adapter applies the emitted events locally
  // so subsequent boundaries settle against the evolved book.
  let creditBank = preSettlementProjection.bank;
  let budgetSettledAt = previous.now;
  const settleBudgetThrough = (until: number) => {
    const start = events.length;
    appendPublicBudgetEvents({
      input,
      events,
      previousSimulationTime: budgetSettledAt,
      nextSimulationTime: until,
      treasury: settlementProjection.treasury,
    });
    budgetSettledAt = until;
    fold(events.slice(start));
  };

  // The agents with an interval ending at each settlement time, in `allAgents` order: one pass
  // instead of filtering every agent at every settlement time (O(agents × times) per advance).
  const endingAt = new Map<number, WorldAgentState[]>();
  for (const agent of allAgents)
    for (const end of intervalEndingAt.get(agent.agentId)?.keys() ?? []) {
      const list = endingAt.get(end);
      if (list === undefined) endingAt.set(end, [agent]);
      else list.push(agent);
    }
  for (const currentSettlementTime of settlementTimes) {
    if (budgetInSettlement) settleBudgetThrough(currentSettlementTime);
    let eventStart = events.length;
    const agents = (endingAt.get(currentSettlementTime) ?? [])
      .filter(
        (agent) =>
          !deceasedAgentIds.has(agent.agentId) &&
          input.bodyDecayExemptAgentIds?.has(agent.agentId) !== true,
      )
      .map((agent) => settlementProjection.agents[agent.agentId] ?? agent);
    const currentInterval = (agent: WorldAgentState) => {
      const interval = intervalEndingAt.get(agent.agentId)?.get(currentSettlementTime);
      if (interval === undefined) {
        throw new Error(`missing settlement interval for agent ${agent.agentId}`);
      }
      return interval;
    };
    const agentDurationSeconds = (agent: WorldAgentState): number => {
      const interval = currentInterval(agent);
      return (interval.currentSimulationTime - interval.previousSimulationTime) / 1000;
    };

    const composedBodyActors = new Set<string>();
    if (settlementProjection.productiveEmployment) {
      for (const agent of agents) {
        const interval = currentInterval(agent);
        const materialEvents = settleProductiveMaterialInterval({
          projection: settlementProjection,
          actorId: agent.agentId,
          from: interval.previousSimulationTime,
          until: interval.currentSimulationTime,
          policies: input,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:productive:${agent.agentId}:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
        });
        if (!materialEvents.length) continue;
        composedBodyActors.add(agent.agentId);
        events.push(...materialEvents);
        fold(materialEvents);
        physiologyByAgent.set(
          agent.agentId,
          settlementProjection.agents[agent.agentId]!.physiology,
        );
        balanceByAgent.set(agent.agentId, settlementProjection.agents[agent.agentId]!.balance);
      }
      // Early composites are already folded; later physical/household events must not apply them twice.
      eventStart = events.length;
    }

    if (settlementProjection.publicLabor) {
      for (const agent of agents) {
        const interval = currentInterval(agent);
        const publicEvents = settlePublicLaborInterval({
          projection: settlementProjection,
          actorId: agent.agentId,
          from: interval.previousSimulationTime,
          until: interval.currentSimulationTime,
          simulationId: input.command.simulationId,
          requestId: `public-work-time-${input.nextSequence + events.length}`,
          nextSequence: input.nextSequence + events.length,
        });
        if (!publicEvents.length) continue;
        if (composedBodyActors.has(agent.agentId))
          throw Error('duplicate-public-labor-body-reservation');
        composedBodyActors.add(agent.agentId);
        events.push(...publicEvents);
        fold(publicEvents);
        physiologyByAgent.set(
          agent.agentId,
          settlementProjection.agents[agent.agentId]!.physiology,
        );
        balanceByAgent.set(agent.agentId, settlementProjection.agents[agent.agentId]!.balance);
      }
      eventStart = events.length;
    }

    if (settlementProjection.residentRest) {
      for (const agent of agents) {
        if (composedBodyActors.has(agent.agentId)) continue;
        const settled = settleElapsedBodyInterval({
          projection: settlementProjection,
          actorId: agent.agentId,
          previous: getCurrentPhysiology(physiologyByAgent, agent),
          interval: currentInterval(agent),
          decay: input.calendar?.physiologicalDecay ?? { energyPerHour: 0, satietyPerHour: 0 },
          ...(input.sleepDeprivation ? { deprivation: input.sleepDeprivation } : {}),
        });
        appendPhysiologyTimeEffect({
          input,
          events,
          physiologyByAgent,
          agent,
          reason: 'elapsed-physiology',
          nextPhysiology: settled.next,
          elapsed: settled.evidence,
        });
        for (const e of settled.events)
          events.push(
            makeEvent(input, events.length, 'ResidentRestSessionChanged', {
              previousRevision: e.previousRevision,
              session: e.session,
            }),
          );
      }
    }
    if (input.sleepDeprivation !== undefined && !settlementProjection.residentRest) {
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        appendPhysiologyTimeEffect({
          input,
          events,
          physiologyByAgent,
          agent,
          reason: 'sleep-deprivation',
          nextPhysiology: applySleepDeprivationHealthDecay({
            ...getCurrentPhysiology(physiologyByAgent, agent),
            durationSeconds: agentDurationSeconds(agent),
            energyThreshold: input.sleepDeprivation.energyThreshold,
            healthDecayPerSecond: input.sleepDeprivation.healthDecayPerSecond,
            minHealth: input.sleepDeprivation.minHealth,
          }),
        });
      }
    }

    if (
      input.stochasticIllness !== undefined &&
      input.mood === undefined &&
      isPolicySettlementDue({
        policyVersion: input.stochasticIllness.policyVersion,
        legacyPolicyVersion: undefined,
        settlementCadenceMs: input.stochasticIllness.settlementCadenceMs,
        currentSimulationTime: currentSettlementTime,
      })
    ) {
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        const probabilityPercent = calculateStochasticIllnessProbabilityPercent({
          illnessProbabilityPercentPerHour:
            input.stochasticIllness.illnessProbabilityPercentPerHour,
          durationSeconds:
            input.stochasticIllness.settlementCadenceMs === undefined
              ? agentDurationSeconds(agent)
              : resolveCadenceElapsedMs({
                  agent,
                  currentSimulationTime: currentSettlementTime,
                  settlementCadenceMs: input.stochasticIllness.settlementCadenceMs,
                }) / 1000,
        });
        const illnessOccurs = rollProbabilityPercent(
          probabilityPercent,
          createSeededRandom(
            createStochasticIllnessSeed({
              input,
              payload,
              ...(input.stochasticIllness.policyVersion === undefined
                ? {}
                : { policyVersion: input.stochasticIllness.policyVersion }),
              agentId: agent.agentId,
              ...(input.stochasticIllness.policyVersion !== undefined || amortization !== undefined
                ? { evaluatedAt: currentInterval(agent).currentSimulationTime }
                : {}),
            }),
          ),
        );
        appendPhysiologyTimeEffect({
          input,
          events,
          physiologyByAgent,
          agent,
          reason: 'stochastic-illness',
          nextPhysiology: applyStochasticIllnessHealthDecay({
            ...getCurrentPhysiology(physiologyByAgent, agent),
            illnessOccurs,
            healthDamage: input.stochasticIllness.healthDamage,
            minHealth: input.stochasticIllness.minHealth,
          }),
        });
      }
    }

    // Passive physiological decay (town-calendar-v1) settles after the active
    // physiology effects and before wellbeing so the same tick's wellbeing
    // reads the decayed energy/satiety. The decay is linear and floored at
    // zero — strictly additive — yet it still replays interval by interval so
    // amortized catch-up matches the per-cadence event sequence.
    if (input.calendar !== undefined && !settlementProjection.residentRest) {
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        const interval = currentInterval(agent);
        appendPhysiologyTimeEffect({
          input,
          events,
          physiologyByAgent,
          agent,
          reason: 'passive-decay',
          nextPhysiology: applyPassivePhysiologicalDecay({
            previous: getCurrentPhysiology(physiologyByAgent, agent),
            elapsedMs: interval.currentSimulationTime - interval.previousSimulationTime,
            decay: input.calendar.physiologicalDecay,
          }),
        });
      }
    }

    // Starvation observes the post-calendar satiety value for this cadence.
    // Its policy cadence participates in interval enumeration above, so the
    // threshold crossing and health loss replay identically for merged and
    // step-by-step advances.
    if (
      input.starvation !== undefined &&
      isPolicySettlementDue({
        policyVersion: input.starvation.policyVersion,
        legacyPolicyVersion: 'starvation-health-decay-v1',
        settlementCadenceMs: input.starvation.settlementCadenceMs,
        currentSimulationTime: currentSettlementTime,
      })
    ) {
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        const interval = currentInterval(agent);
        appendPhysiologyTimeEffect({
          input,
          events,
          physiologyByAgent,
          agent,
          reason: 'starvation',
          nextPhysiology: applyStarvationHealthDecay({
            ...getCurrentPhysiology(physiologyByAgent, agent),
            elapsedMs:
              input.starvation.policyVersion === 'starvation-health-decay-v1'
                ? interval.currentSimulationTime - interval.previousSimulationTime
                : resolveCadenceElapsedMs({
                    agent,
                    currentSimulationTime: currentSettlementTime,
                    settlementCadenceMs: input.starvation.settlementCadenceMs,
                  }),
            policy: input.starvation,
          }),
        });
      }
    }

    // resident-mood-v1: mood/stress, the actual work window and the continuous illness settle in
    // the same interval as the body's physiology, after every passive/active physiological effect
    // (so the mood and its health decay read this tick's axes) and before wellbeing.
    if (input.mood !== undefined) {
      appendMoodEvents({
        input,
        events,
        agents,
        physiologyByAgent,
        moodByAgent,
        projection: settlementProjection,
        intervalFor: currentInterval,
        policy: input.mood,
        nextSimulationTime: next.now,
      });
    }

    // Automatic promotion inside the compulsory stage fires at most once per
    // agent and tick: the event sets `educationLevel`, so later settlements
    // read the promoted state from the settlement projection. Agents without a
    // recorded level climb from 0 (catch-up, one level per tick, capped at the
    // compulsory stage — exam-gated levels never auto-advance).
    if (input.educationSystem?.enabled === true && !settlementProjection.residentStudy) {
      const educationPolicy = input.educationSystem;
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        const settledAgent = settlementProjection.agents[agent.agentId] ?? agent;
        // Missing persisted level derives from the score with the SAME domain
        // function every read path uses (decision context, exams, production)
        // — otherwise a high-score legacy seed would read as university on
        // the read path yet restart promotion from level 0 on the write path.
        const level =
          settledAgent.educationLevel ??
          deriveEducationLevel(settledAgent.educationScore, educationPolicy);
        const nextLevel = evaluateAutomaticPromotion({
          level,
          score: settledAgent.educationScore,
          policy: educationPolicy,
        });
        if (nextLevel === null) {
          continue;
        }
        events.push(
          makeEvent(input, events.length, 'EducationLevelChanged', {
            agentId: agent.agentId,
            previousLevel: level,
            nextLevel,
            reason: 'compulsory-automatic-promotion',
          }),
        );
      }
    }

    if (input.residentialUpkeep !== undefined) {
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        let currentTier = tierByAgent.get(agent.agentId) ?? agent.residentialTier;
        const residenceLocationId =
          input.residentialAssignment === undefined
            ? undefined
            : resolveAgentResidenceLocationId(input.projection, agent);
        if (residenceLocationId === null) {
          continue;
        }
        // With a land value policy the interval is segmented at every index
        // boundary and each segment priced at its own effective rate; without
        // one the whole interval prices flat (legacy v1 behavior). Arrears
        // are evaluated after each priced segment so a merged advance
        // downgrades at the same point step-by-step advances would.
        const interval = currentInterval(agent);
        const segments =
          landValue === undefined
            ? [{ durationSeconds: agentDurationSeconds(agent) }]
            : resolveUpkeepRateSegments({
                previousSimulationTime: interval.previousSimulationTime,
                currentSimulationTime: interval.currentSimulationTime,
                regionAtStart: resolveAgentRegion({
                  projection: input.projection,
                  agentLocationId: residenceLocationId ?? agent.locationId,
                }),
                regionArrivals:
                  residenceLocationId === undefined
                    ? (regionArrivalsByAgent.get(agent.agentId) ?? [])
                    : [],
                timeline: landValue.timeline,
              });
        let segmentStartSeconds = interval.previousSimulationTime / 1000;
        for (const segment of segments) {
          const startSeconds = segmentStartSeconds;
          segmentStartSeconds += segment.durationSeconds;
          const decision = evaluateResidentialUpkeep({
            residentialTier: currentTier,
            balance: getCurrentBalance(balanceByAgent, agent),
            durationSeconds: segment.durationSeconds,
            startSeconds,
            policy: input.residentialUpkeep,
            ...(segment.landValueIndex === undefined
              ? {}
              : { landValueIndex: segment.landValueIndex }),
          });
          if (decision.status === 'rejected') {
            throw new Error(decision.detail);
          }
          if (decision.status === 'uncharged') {
            continue;
          }
          const upkeepEvent = makeEvent(input, events.length, 'ResidentialUpkeepCharged', {
            ...publicHousingSource(input.projection),
            agentId: agent.agentId,
            residentialTier: decision.residentialTier,
            amount: decision.amount,
            unpaidAmount: decision.unpaidAmount,
            previousBalance: decision.previousBalance,
            nextBalance: decision.nextBalance,
            reason: 'residential-upkeep',
          });
          const transaction = residentialUpkeepAccountingTransaction({
            eventId: upkeepEvent.id,
            agentId: agent.agentId,
            amount: decision.amount,
          });
          events.push(
            transaction === undefined
              ? upkeepEvent
              : {
                  ...upkeepEvent,
                  payload: { ...upkeepEvent.payload, transactions: [transaction] },
                },
          );
          balanceByAgent.set(agent.agentId, decision.nextBalance);

          if (decision.unpaidAmount <= 0) {
            continue;
          }
          const previousArrears = arrearsByAgent.get(agent.agentId) ?? agent.upkeepArrears ?? 0;
          const nextArrears = previousArrears + decision.unpaidAmount;
          // The arrears threshold prices against the same effective rate the
          // segment charge used, so land value pressure cannot desync the two.
          const effectiveCostPerHour = resolveResidentialUpkeepRate({
            residentialTier: currentTier,
            policy: input.residentialUpkeep,
            ...(segment.landValueIndex === undefined
              ? {}
              : { landValueIndex: segment.landValueIndex }),
          });
          const arrearsDecision = evaluateResidentialArrears({
            residentialTier: currentTier,
            nextArrears,
            policy: input.residentialUpkeep,
            ...(effectiveCostPerHour === undefined ? {} : { effectiveCostPerHour }),
          });
          if (arrearsDecision.status === 'downgrade') {
            const downgradeOffset = events.length;
            events.push(
              makeEvent(input, downgradeOffset, 'ResidentialTierDowngraded', {
                agentId: agent.agentId,
                previousResidentialTier: arrearsDecision.previousResidentialTier,
                nextResidentialTier: arrearsDecision.nextResidentialTier,
                arrearsCleared: arrearsDecision.arrearsCleared,
                reason: 'upkeep-arrears',
              }),
            );
            events.push(
              makeMemoryEvent(input, events.length, {
                agentId: agent.agentId,
                summary: `Could not pay residential upkeep for too long and was downgraded from tier ${arrearsDecision.previousResidentialTier} to tier ${arrearsDecision.nextResidentialTier}.`,
                status: 'failed',
                sourceEventOffsets: [downgradeOffset],
                tags: ['residential-downgrade', 'upkeep-arrears'],
                consolidationHint: {
                  kind: 'caution',
                  patternKey: 'residential-downgrade:upkeep-arrears',
                  statement:
                    'Persistently unpaid residential upkeep leads to a forced downgrade to a lower housing tier.',
                },
              }),
            );
            currentTier = arrearsDecision.nextResidentialTier;
            tierByAgent.set(agent.agentId, arrearsDecision.nextResidentialTier);
            arrearsByAgent.set(agent.agentId, 0);
          } else {
            events.push(
              makeEvent(input, events.length, 'ResidentialUpkeepArrearsUpdated', {
                ...publicHousingSource(input.projection),
                agentId: agent.agentId,
                previousArrears,
                nextArrears,
                reason: 'upkeep-arrears',
              }),
            );
            arrearsByAgent.set(agent.agentId, nextArrears);
          }
        }
      }
    }

    if (input.safetyNetSubsidy !== undefined) {
      // When the projection carries a public treasury, subsidies are paid from it
      // (transfer, supply unchanged) instead of minted; the per-tick running
      // balance tracks subsidies already emitted this tick, mirroring
      // balanceByAgent.
      const treasuryFunded = settlementProjection.treasury !== undefined;
      let treasuryBalance = settlementProjection.treasury ?? 0;
      // liquid-asset-assessment-v1 (E-09): the means test counts the deposit the resident could
      // withdraw today, so parking cash in the bank does not qualify anyone for relief. The
      // wallet still moves by exactly the subsidy.
      const liquidAssetsPolicy = settlementProjection.townSafeguards?.policy.liquidAssets;
      for (const agent of agents) {
        if (!shouldSettleAgent(agent)) {
          continue;
        }
        const walletBalance = getCurrentBalance(balanceByAgent, agent);
        const decision = evaluateSafetyNetSubsidy({
          balance: liquidAssetsPolicy
            ? assessLiquidAssets({
                bank: creditBank,
                agentId: agent.agentId,
                walletBalance: Math.max(0, walletBalance),
                policy: liquidAssetsPolicy,
              }).liquidAssets
            : walletBalance,
          minimumBalance: input.safetyNetSubsidy.minimumBalance,
          maxSubsidy: input.safetyNetSubsidy.maxSubsidy,
          ...(treasuryFunded ? { treasuryBalance } : {}),
        });
        if (decision.status === 'ineligible') {
          continue;
        }
        const previousBalance = liquidAssetsPolicy ? walletBalance : decision.previousBalance;
        const nextBalance = liquidAssetsPolicy
          ? walletBalance + decision.amount
          : decision.nextBalance;
        events.push(
          makeEvent(input, events.length, 'SubsidyPaid', {
            agentId: agent.agentId,
            amount: decision.amount,
            previousBalance,
            nextBalance,
            reason: 'safety-net',
            ...(treasuryFunded ? { fundingSource: 'treasury' as const } : {}),
          }),
        );
        balanceByAgent.set(agent.agentId, nextBalance);
        if (treasuryFunded) {
          treasuryBalance -= decision.amount;
        }
      }
    }

    if (input.physiologicalSafetyNet !== undefined) {
      appendPhysiologicalSafetyNetEvents({
        input,
        events,
        agents,
        physiologyByAgent,
        projection: settlementProjection,
        previousSimulationTime: (agent) => currentInterval(agent).previousSimulationTime,
        currentSimulationTime: (agent) => currentInterval(agent).currentSimulationTime,
        policy: input.physiologicalSafetyNet,
      });
    }

    // Wellbeing settles after the physiology and safety-net effects so it reads
    // this tick's freshest axes, balances, and arrears from the running maps.
    if (input.wellbeing !== undefined) {
      appendWellbeingEvents({
        input,
        events,
        agents,
        physiologyByAgent,
        balanceByAgent,
        arrearsByAgent,
        tierByAgent,
        wellbeingByAgent,
        projection: settlementProjection,
        intervalFor: currentInterval,
        policy: input.wellbeing,
        ...(input.lifestyle === undefined ? {} : { lifestyle: input.lifestyle }),
      });
    }

    // Credit daily accrual settles after household charges and safety nets so
    // auto-collection sees the agent's post-subsidy cash for the interval.
    if (input.credit !== undefined && creditBank !== undefined) {
      const settlingAgentStateById = new Map(agents.map((agent) => [agent.agentId, agent]));
      creditBank = appendCreditAccrualEvents({
        command: input.command,
        projection: input.projection,
        nextSequence: input.nextSequence,
        events,
        policy: input.credit,
        ...(input.projection.estateCredit
          ? { collectionPolicy: CREDIT_SHARED_CASH_BUDGET_POLICY }
          : {}),
        bank: creditBank,
        agents,
        balanceOf: (agentId) => {
          const agentState = settlingAgentStateById.get(agentId);
          return agentState === undefined
            ? undefined
            : getCurrentBalance(balanceByAgent, agentState);
        },
        setBalance: (agentId, balance) => {
          balanceByAgent.set(agentId, balance);
        },
        intervalFor: currentInterval,
      });
    }

    fold(events.slice(eventStart));

    // The study domain owns the earned portion. All prior physical/time facts are now folded;
    // each actor's money and learning event is atomically applied before the next interval.
    if (settlementProjection.residentStudy) {
      for (const agent of agents) {
        const studyEvents = progressResidentStudyEvents({
          projection: residentStudyView(settlementProjection, agent.agentId),
          actorId: agent.agentId,
          settledAt: currentSettlementTime,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:study:${agent.agentId}:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
        });
        events.push(...studyEvents);
        fold(studyEvents);
        balanceByAgent.set(agent.agentId, settlementProjection.agents[agent.agentId]!.balance);
        const promotionEvents = residentStudyPromotionEvents({
          projection: settlementProjection,
          actorId: agent.agentId,
          settledAt: currentSettlementTime,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:study-promotion:${agent.agentId}:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
        });
        events.push(...promotionEvents);
        fold(promotionEvents);
      }
    }

    if (settlementProjection.residentLabor) {
      const laborStart = events.length;
      for (const agent of agents) {
        const laborEvents = progressResidentLaborEvents({
          projection: settlementProjection,
          actorId: agent.agentId,
          settledAt: currentSettlementTime,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:labor:${agent.agentId}:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
        });
        events.push(...laborEvents);
        fold(laborEvents);
      }
      if (input.industryFactory !== undefined) {
        const factoryEvents = factoryCompletionEvents({
          projection: settlementProjection,
          at: currentSettlementTime,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:factory:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
        });
        events.push(...factoryEvents);
        fold(factoryEvents);
      }
      // Debt and real wages precede this boundary's solvency/dividend decision. No future-span distributions.
      const lifecycleStart = events.length;
      appendEnterpriseLifecycleEvents({
        command: input.command,
        projection: settlementProjection,
        nextSequence: input.nextSequence,
        events,
        previousSimulationTime: currentSettlementTime - 1,
        nextSimulationTime: currentSettlementTime,
        ...(input.enterprise ? { policy: input.enterprise } : {}),
        ...(input.tax ? { tax: input.tax } : {}),
      });
      fold(events.slice(lifecycleStart));
      const stopped = stopUnavailableResidentLabor({
        projection: settlementProjection,
        simulationId: input.command.simulationId,
        requestId: `${input.command.id}:labor-boundary:${currentSettlementTime}`,
        nextSequence: input.nextSequence + events.length,
      });
      events.push(...stopped);
      fold(stopped);
      const productiveStops = stopUnavailableProductiveWork({
        projection: settlementProjection,
        at: currentSettlementTime,
        simulationId: input.command.simulationId,
        nextSequence: input.nextSequence + events.length,
      });
      events.push(...productiveStops);
      fold(productiveStops);
      if (events.length !== laborStart)
        for (const agent of agents)
          balanceByAgent.set(agent.agentId, settlementProjection.agents[agent.agentId]!.balance);
    }

    // Lifecycle settles at the END of each interval: the agent was alive for
    // this interval's charges and benefits, and aging/retirement/death take
    // effect from the next interval on. The block re-folds its own events so
    // the next interval (and the recruitment/exam cycles below) read
    // post-lifecycle state — released jobs, gone agents.
    const lifecycleDue =
      input.lifecycle !== undefined &&
      isPolicySettlementDue({
        policyVersion: input.lifecycle.policyVersion,
        legacyPolicyVersion: 'town-lifecycle-v1',
        settlementCadenceMs: input.lifecycle.settlementCadenceMs,
        currentSimulationTime: currentSettlementTime,
      });
    const migrationDue =
      input.migration !== undefined &&
      isPolicySettlementDue({
        policyVersion: input.migration.policyVersion,
        legacyPolicyVersion: 'town-migration-v1',
        settlementCadenceMs: input.migration.settlementCadenceMs,
        currentSimulationTime: currentSettlementTime,
      });
    const starvationDue =
      input.starvation !== undefined &&
      isPolicySettlementDue({
        policyVersion: input.starvation.policyVersion,
        legacyPolicyVersion: 'starvation-health-decay-v1',
        settlementCadenceMs: input.starvation.settlementCadenceMs,
        currentSimulationTime: currentSettlementTime,
      });
    if (lifecycleDue || migrationDue || starvationDue) {
      const lifecycleStart = events.length;
      creditBank = appendLifecycleSettlementEvents({
        handlerInput: input,
        payload,
        policy: lifecycleDue ? input.lifecycle : undefined,
        ...(starvationDue ? { starvation: input.starvation } : {}),
        ...(migrationDue ? { migration: input.migration } : {}),
        events,
        agents,
        projection: settlementProjection,
        bank: creditBank,
        physiologyByAgent,
        balanceByAgent,
        intervalFor: currentInterval,
        deceasedAgentIds,
        retiredAgentIds,
      });
      fold(events.slice(lifecycleStart));
    }
    if (settlementProjection.publicLabor) {
      if (input.recruitmentCycle) {
        const recruitmentStart = events.length;
        appendRecruitmentCycleEvents({
          input,
          projection: settlementProjection,
          events,
          previousSimulationTime: currentSettlementTime - 1,
          nextSimulationTime: currentSettlementTime,
          policy: input.recruitmentCycle,
          excludeAgentIds: excludeFromApplicationSettlement(deceasedAgentIds, retiredAgentIds),
        });
        fold(events.slice(recruitmentStart));
      }
      const publicStops = stopUnavailablePublicLabor({
        projection: settlementProjection,
        at: currentSettlementTime,
        simulationId: input.command.simulationId,
        requestId: `public-work-boundary-${input.nextSequence + events.length}`,
        nextSequence: input.nextSequence + events.length,
      });
      events.push(...publicStops);
      fold(publicStops);
      for (const agent of Object.values(settlementProjection.agents))
        balanceByAgent.set(agent.agentId, agent.balance);
    }
  }

  if (budgetInSettlement) settleBudgetThrough(next.now);

  if (amortization !== undefined) {
    for (const agent of allAgents) {
      if (!shouldSettleAgent(agent) || deceasedAgentIds.has(agent.agentId)) {
        continue;
      }
      events.push(
        makeEvent(input, events.length, 'AgentTimeEffectsSettled', {
          agentId: agent.agentId,
          previousSettledAt: previousSettledAt(agent),
          nextSettledAt: next.now,
        }),
      );
    }
  }

  if (input.recruitmentCycle !== undefined && !input.projection.publicLabor) {
    appendRecruitmentCycleEvents({
      input,
      projection: settlementProjection,
      events,
      previousSimulationTime: previous.now,
      nextSimulationTime: next.now,
      policy: input.recruitmentCycle,
      ...(deceasedAgentIds.size === 0 && retiredAgentIds.size === 0
        ? {}
        : { excludeAgentIds: excludeFromApplicationSettlement(deceasedAgentIds, retiredAgentIds) }),
    });
  }

  if (input.educationSystem?.enabled === true) {
    appendEducationExamCycleEvents({
      input,
      projection: settlementProjection,
      events,
      previousSimulationTime: previous.now,
      nextSimulationTime: next.now,
      policy: input.educationSystem,
      ...(deceasedAgentIds.size === 0 ? {} : { excludeAgentIds: deceasedAgentIds }),
    });
  }

  return events;
}

function appendExpiredDurableGoodEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  if (input.input.consumption === undefined) {
    return;
  }
  for (const agent of Object.values(input.input.projection.agents).sort((left, right) =>
    left.agentId.localeCompare(right.agentId),
  )) {
    for (const lot of [...(agent.durableGoods ?? [])]
      .filter((candidate) => candidate.expiresAt <= input.nextSimulationTime)
      .sort(
        (left, right) => left.expiresAt - right.expiresAt || left.lotId.localeCompare(right.lotId),
      )) {
      input.events.push(
        makeEvent(input.input, input.events.length, 'DurableGoodExpired', {
          agentId: agent.agentId,
          lotId: lot.lotId,
          commodityName: lot.commodityName,
          quantity: lot.quantity,
          expiredAt: lot.expiresAt,
        }),
      );
    }
  }
}

function appendExternalMarketRebalanceEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
}): void {
  const policy = input.input.externalMarket;
  if (policy === undefined) {
    return;
  }
  const cycles = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: policy.cadenceMs,
  });
  const pools = new Map(Object.entries(input.input.projection.marketPools));
  for (const cycle of cycles) {
    const settledAt = (cycle + 1) * policy.cadenceMs;
    for (const [poolKey, pool] of [...pools.entries()].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      const feeRatio =
        input.input.projection.outsideTrader?.fee?.maxLiquidityAdjustmentRatioPerCadence;
      const pricePreserving =
        input.input.projection.outsideTrader?.fee?.liquidity === 'price-preserving';
      const decision = pricePreserving
        ? rebalanceMarketPoolLiquidityPricePreserving({
            pool,
            // The fee's recorded ratio is the single source of truth; old towns fall back to
            // the market policy's own ratio.
            policy:
              feeRatio === undefined
                ? policy
                : { ...policy, maxAdjustmentRatioPerCadence: feeRatio },
          })
        : rebalanceMarketPoolLiquidity({ pool, policy });
      if (decision.commodityReserveDelta === 0 && decision.currencyReserveDelta === 0) {
        continue;
      }
      input.events.push(
        makeEvent(input.input, input.events.length, 'ExternalMarketRebalanced', {
          policyVersion:
            input.input.projection.outsideTrader?.fee?.liquidity === 'price-preserving'
              ? EXTERNAL_MARKET_LIQUIDITY_V2_VERSION
              : policy.policyVersion,
          commodityName: pool.commodity,
          ...(pool.regionId === undefined ? {} : { regionId: pool.regionId }),
          poolAfter: decision.poolAfter,
          commodityReserveDelta: decision.commodityReserveDelta,
          currencyReserveDelta: decision.currencyReserveDelta,
          settledAt,
        }),
      );
      pools.set(poolKey, decision.poolAfter);
    }
  }
}

/**
 * Decays every rolling external-trade balance once per crossed policy cadence
 * boundary (global cadence, no per-agent bucketing: the balances are
 * town-wide). Compounding is applied boundary-by-boundary so multi-cadence
 * jumps reproduce per-cadence semantics exactly. No-op while the policy is
 * absent or no trade has ever created the slice.
 */
function appendExternalTradeBalanceDecayEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
}): void {
  const policy = input.input.externalTrade;
  if (policy === undefined) {
    return;
  }
  validateExternalTradePolicy(policy);
  const balances = input.input.projection.externalTrade?.balancesByCommodity;
  if (balances === undefined) {
    return;
  }
  const cycles = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: policy.cadenceMs,
  });
  let current: Readonly<Record<string, number>> = balances;
  for (const cycle of cycles) {
    const settledAt = (cycle + 1) * policy.cadenceMs;
    const next: Record<string, number> = Object.fromEntries(
      Object.entries(current).map(([commodityName, balance]) => [
        commodityName,
        decayExternalTradeBalance({ balance, policy }),
      ]),
    );
    if (
      Object.entries(next).every(([commodityName, balance]) => balance === current[commodityName])
    ) {
      continue;
    }
    input.events.push(
      makeEvent(input.input, input.events.length, 'ExternalTradeBalancesDecayed', {
        policyVersion: policy.policyVersion,
        balancesBefore: { ...current },
        balancesAfter: next,
        decayedAt: settledAt,
      }),
    );
    current = next;
  }
}

function appendPublicBudgetEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
  readonly treasury?: number | undefined;
}): void {
  const policy = input.input.publicBudget;
  if (policy === undefined) {
    return;
  }
  const cycles = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: policy.cadenceMs,
  });
  let treasury = ('treasury' in input ? input.treasury : input.input.projection.treasury) ?? 0;
  for (const cycle of cycles) {
    const settledAt = (cycle + 1) * policy.cadenceMs;
    for (const decision of settlePublicBudget({ treasury, policy })) {
      input.events.push(
        makeEvent(input.input, input.events.length, 'PublicBudgetSpent', {
          policyVersion: policy.policyVersion,
          service: decision.service,
          amount: decision.amount,
          previousTreasury: decision.previousTreasury,
          nextTreasury: decision.nextTreasury,
          settledAt,
          fundingDestination: 'public-service-account',
        }),
      );
      treasury = decision.nextTreasury;
    }
  }
}

/**
 * Settles town-wide regional service quality after public-budget allocation.
 * Each crossed boundary is evaluated independently; in-window travel arrivals
 * are applied before the first boundary at or after their `arrivesAt`, keeping
 * merged advances equivalent to cadence-by-cadence advancement.
 */
function appendRegionalServiceQualityEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
}): void {
  const policy = input.input.serviceQuality;
  if (policy === undefined) return;
  assertValidServiceQualityPolicy(policy);
  const cycles = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: policy.cadenceMs,
  });
  if (cycles.length === 0) return;

  const projection = input.input.projection;
  const locationsById = projection.locations;
  const regionIds = [
    ...new Set(Object.values(locationsById).map((location) => resolveRegionId(location.regionId))),
  ].sort((left, right) => left.localeCompare(right));
  const locationByAgent = new Map(
    Object.values(projection.agents).map((agent) => [agent.agentId, agent.locationId] as const),
  );
  const arrivals = Object.values(projection.transitByAgent ?? {}).sort(
    (left, right) => left.arrivesAt - right.arrivesAt || left.agentId.localeCompare(right.agentId),
  );
  let arrivalCursor = 0;
  const qualityByKey = new Map<string, number>();
  for (const [regionId, services] of Object.entries(projection.regionalServiceQualities ?? {})) {
    for (const service of ['education', 'healthcare'] as const) {
      const state = services[service];
      if (state !== undefined) qualityByKey.set(`${regionId}:${service}`, state.quality);
    }
  }

  for (const cycle of cycles) {
    const settledAt = (cycle + 1) * policy.cadenceMs;
    while (arrivalCursor < arrivals.length && arrivals[arrivalCursor]!.arrivesAt <= settledAt) {
      const arrival = arrivals[arrivalCursor]!;
      locationByAgent.set(arrival.agentId, arrival.toLocationId);
      arrivalCursor += 1;
    }
    const fundingByService =
      input.input.serviceQualityFundingBySettledAt?.[settledAt] ??
      collectPublicServiceFunding(input.events, settledAt);
    for (const regionId of regionIds) {
      for (const service of [
        'education',
        'healthcare',
      ] as const satisfies readonly TownPublicService[]) {
        const serviceLocationIds = new Set(
          Object.values(locationsById)
            .filter(
              (location) =>
                resolveRegionId(location.regionId) === regionId && location.kind === service,
            )
            .map((location) => location.locationId),
        );
        const capacity = Object.values(locationsById)
          .filter((location) => serviceLocationIds.has(location.locationId))
          .reduce((total, location) => total + (location.capacity ?? 0), 0);
        const occupancy = [...locationByAgent.values()].filter(
          (locationId) => locationId !== null && serviceLocationIds.has(locationId),
        ).length;
        const evaluation = evaluateServiceQuality({
          inputs: {
            service,
            fundedAmount: fundingByService[service] ?? 0,
            occupancy,
            capacity,
          },
          policy,
        });
        const qualityKey = `${regionId}:${service}`;
        const previousQuality = qualityByKey.get(qualityKey) ?? null;
        input.events.push(
          makeEvent(input.input, input.events.length, 'RegionalServiceQualityUpdated', {
            regionId,
            previousQuality,
            ...evaluation,
            policyVersion: policy.policyVersion,
            settledAt,
            reason: 'service-quality-cadence',
          }),
        );
        qualityByKey.set(qualityKey, evaluation.quality);
      }
    }
  }
}

function collectPublicServiceFunding(
  events: readonly WorldEvent[],
  settledAt: number,
): Partial<Record<TownPublicService, number>> {
  const result: Partial<Record<TownPublicService, number>> = {};
  for (const event of events) {
    if (
      event.type !== 'PublicBudgetSpent' ||
      event.payload.settledAt !== settledAt ||
      (event.payload.service !== 'education' && event.payload.service !== 'healthcare')
    ) {
      continue;
    }
    result[event.payload.service] = (result[event.payload.service] ?? 0) + event.payload.amount;
  }
  return result;
}

/**
 * Re-evaluates the smoothed per-region land value index at every policy
 * cadence boundary crossed by this advance. Multiple crossed boundaries are
 * replayed one lerp step at a time (the smoothing is stateful and must not be
 * merged, matching the public-budget cadence pattern). Returns the index
 * timeline — initial projection slice plus one snapshot per crossed boundary —
 * so the same tick's residential upkeep can price each time segment against
 * the index that was in effect for it (merging a stateful rate across a
 * boundary would violate cadence equivalence). Undefined when no land value
 * policy is active (flat v1 upkeep pricing).
 */
type RegionalLandValueTimeline = readonly {
  /** Boundary the snapshot took effect at; NEGATIVE_INFINITY for the initial slice. */
  readonly settledAt: number;
  readonly indexByRegion: Readonly<Record<string, number>>;
}[];

function appendRegionalLandValueEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
}): { readonly timeline: RegionalLandValueTimeline } | undefined {
  const policy = input.input.landValue;
  if (policy === undefined) {
    return undefined;
  }
  assertValidLandValuePolicy(policy);
  const projection = input.input.projection;
  const authoritativeUpdates = (projection.pendingRegionalLandValueUpdates ?? []).filter(
    (update) =>
      update.settledAt > input.previousSimulationTime &&
      update.settledAt <= input.nextSimulationTime,
  );
  if (authoritativeUpdates.length > 0) {
    return {
      timeline: createAuthoritativeRegionalLandValueTimeline({
        projection,
        updates: authoritativeUpdates,
        policyVersion: policy.policyVersion,
      }),
    };
  }
  const landValueByRegion = new Map<string, number>(
    Object.entries(projection.regionalLandValues ?? {}),
  );
  const timeline: {
    settledAt: number;
    indexByRegion: Readonly<Record<string, number>>;
  }[] = [
    {
      // The projection slice keeps only the latest index per region, so
      // amortized catch-up intervals reaching back before this command settle
      // at the latest known index. That matches the amortization convention
      // of pricing elapsed time with settlement-time state (the same way
      // policy rates apply); exact historical pricing would require retaining
      // index history beyond the slice.
      settledAt: Number.NEGATIVE_INFINITY,
      indexByRegion: Object.fromEntries(landValueByRegion),
    },
  ];

  // Regional inputs evolve across the boundaries of a merged advance: travel
  // arrivals and external-market rebalances taking effect inside the window
  // are applied boundary by boundary, mirroring what step-by-step advances
  // would observe from the projection. An effect becomes visible to a
  // boundary only after the canonical tick containing it has completed, hence
  // the one-tick horizon behind each boundary.
  const tickDurationMs = projection.clock.tickDurationMs;
  // W4.F (P1-1): `domestic-cash` reads the residents' own cash by region instead of the outside
  // AMM pools' reserves; absent keeps the legacy pool reading byte for byte.
  const domesticCash = policy.liquiditySource === 'domestic-cash';
  const regionByAgent = new Map<AgentId, string>();
  const agentCountByRegion = new Map<string, number>();
  const cashByRegion = new Map<string, number>();
  for (const agent of Object.values(projection.agents)) {
    const regionId = resolveAgentRegion({ projection, agentLocationId: agent.locationId });
    regionByAgent.set(agent.agentId, regionId);
    agentCountByRegion.set(regionId, (agentCountByRegion.get(regionId) ?? 0) + 1);
    if (domesticCash)
      cashByRegion.set(regionId, (cashByRegion.get(regionId) ?? 0) + Math.max(0, agent.balance));
  }
  const pendingArrivals = Object.values(projection.transitByAgent ?? {})
    .filter(
      (transit) =>
        transit.arrivesAt > input.previousSimulationTime &&
        transit.arrivesAt <= input.nextSimulationTime,
    )
    .map((transit) => ({
      agentId: transit.agentId,
      arrivesAt: transit.arrivesAt,
      regionId: resolveRegionId(projection.locations[transit.toLocationId]?.regionId),
    }))
    .sort(
      (left, right) =>
        left.arrivesAt - right.arrivesAt || left.agentId.localeCompare(right.agentId),
    );

  const currencyReserveByPoolKey = new Map<string, number>();
  for (const [poolKey, pool] of Object.entries(projection.marketPools)) {
    currencyReserveByPoolKey.set(poolKey, pool.currencyReserve);
  }
  const liquidityByRegion = new Map<string, number>();
  for (const [poolKey, reserve] of currencyReserveByPoolKey) {
    const regionId = regionIdFromPoolKey(poolKey);
    liquidityByRegion.set(regionId, (liquidityByRegion.get(regionId) ?? 0) + reserve);
  }
  const pendingRebalances = input.events
    .filter(
      (event): event is Extract<WorldEvent, { type: 'ExternalMarketRebalanced' }> =>
        event.type === 'ExternalMarketRebalanced',
    )
    .map((event) => ({
      settledAt: event.payload.settledAt,
      poolKey: resolveMarketPoolKey({
        regionId: event.payload.regionId,
        commodity: event.payload.commodityName,
      }),
      currencyReserveAfter: event.payload.poolAfter.currencyReserve,
    }))
    .sort(
      (left, right) =>
        left.settledAt - right.settledAt || left.poolKey.localeCompare(right.poolKey),
    );

  const regionIds = [
    ...new Set([
      ...Object.values(projection.locations).map((location) => resolveRegionId(location.regionId)),
      ...agentCountByRegion.keys(),
      ...liquidityByRegion.keys(),
      ...landValueByRegion.keys(),
    ]),
  ].sort((left, right) => left.localeCompare(right));

  const cycles = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: policy.updateCadenceMs,
  });
  let arrivalCursor = 0;
  let rebalanceCursor = 0;
  for (const cycle of cycles) {
    const settledAt = (cycle + 1) * policy.updateCadenceMs;
    const horizon = settledAt - tickDurationMs;
    while (
      arrivalCursor < pendingArrivals.length &&
      (pendingArrivals[arrivalCursor] as (typeof pendingArrivals)[number]).arrivesAt <= horizon
    ) {
      const arrival = pendingArrivals[arrivalCursor] as (typeof pendingArrivals)[number];
      arrivalCursor += 1;
      const previousRegion = regionByAgent.get(arrival.agentId);
      if (previousRegion !== undefined && previousRegion !== arrival.regionId) {
        agentCountByRegion.set(previousRegion, (agentCountByRegion.get(previousRegion) ?? 1) - 1);
        agentCountByRegion.set(
          arrival.regionId,
          (agentCountByRegion.get(arrival.regionId) ?? 0) + 1,
        );
        regionByAgent.set(arrival.agentId, arrival.regionId);
        if (domesticCash) {
          const cash = Math.max(0, projection.agents[arrival.agentId]?.balance ?? 0);
          cashByRegion.set(
            previousRegion,
            Math.max(0, (cashByRegion.get(previousRegion) ?? 0) - cash),
          );
          cashByRegion.set(arrival.regionId, (cashByRegion.get(arrival.regionId) ?? 0) + cash);
        }
      }
    }
    while (
      rebalanceCursor < pendingRebalances.length &&
      (pendingRebalances[rebalanceCursor] as (typeof pendingRebalances)[number]).settledAt <=
        horizon
    ) {
      const rebalance = pendingRebalances[rebalanceCursor] as (typeof pendingRebalances)[number];
      rebalanceCursor += 1;
      const regionId = regionIdFromPoolKey(rebalance.poolKey);
      const previousReserve = currencyReserveByPoolKey.get(rebalance.poolKey) ?? 0;
      currencyReserveByPoolKey.set(rebalance.poolKey, rebalance.currencyReserveAfter);
      liquidityByRegion.set(
        regionId,
        (liquidityByRegion.get(regionId) ?? 0) + rebalance.currencyReserveAfter - previousReserve,
      );
    }
    for (const regionId of regionIds) {
      const previousIndex = landValueByRegion.get(regionId) ?? policy.baseline;
      const agentCount = agentCountByRegion.get(regionId) ?? 0;
      const marketLiquidity = domesticCash
        ? (cashByRegion.get(regionId) ?? 0)
        : (liquidityByRegion.get(regionId) ?? 0);
      const serviceQuality = resolveRegionalServiceQualitySummary({
        projection,
        events: input.events,
        regionId,
        settledAt,
      });
      const evaluation = evaluateRegionalLandValue({
        previousIndex,
        inputs: {
          agentCount,
          marketLiquidity,
          ...(serviceQuality === undefined
            ? {}
            : { serviceQualityContribution: serviceQuality.landValueContribution }),
        },
        policy,
      });
      input.events.push(
        makeEvent(input.input, input.events.length, 'RegionalLandValueUpdated', {
          regionId,
          previousIndex,
          nextIndex: evaluation.nextIndex,
          rawIndex: evaluation.rawIndex,
          agentCount,
          marketLiquidity,
          ...(serviceQuality === undefined
            ? {}
            : { serviceQualityContribution: serviceQuality.landValueContribution }),
          policyVersion: policy.policyVersion,
          settledAt,
          reason: 'land-value-cadence',
        }),
      );
      landValueByRegion.set(regionId, evaluation.nextIndex);
    }
    timeline.push({ settledAt, indexByRegion: Object.fromEntries(landValueByRegion) });
  }
  return { timeline };
}

function createAuthoritativeRegionalLandValueTimeline(input: {
  readonly projection: WorldProjection;
  readonly updates: readonly Extract<WorldEvent, { type: 'RegionalLandValueUpdated' }>['payload'][];
  readonly policyVersion: string;
}): RegionalLandValueTimeline {
  const updates = [...input.updates].sort(
    (left, right) =>
      left.settledAt - right.settledAt || left.regionId.localeCompare(right.regionId),
  );
  for (const update of updates) {
    if (update.policyVersion !== input.policyVersion) {
      throw new Error(
        `authoritative land value policy ${update.policyVersion} does not match ${input.policyVersion}`,
      );
    }
  }

  // The projection already carries the final authority index. Rewind the
  // pending facts to reconstruct the exact pre-window slice, then replay them
  // boundary-by-boundary for owner-scoped upkeep settlement.
  const initial = new Map(Object.entries(input.projection.regionalLandValues ?? {}));
  for (const update of [...updates].reverse()) {
    initial.set(update.regionId, update.previousIndex);
  }
  const current = new Map(initial);
  const timeline: { settledAt: number; indexByRegion: Readonly<Record<string, number>> }[] = [
    { settledAt: Number.NEGATIVE_INFINITY, indexByRegion: Object.fromEntries(current) },
  ];
  for (const settledAt of [...new Set(updates.map((update) => update.settledAt))].sort(
    (left, right) => left - right,
  )) {
    for (const update of updates.filter((candidate) => candidate.settledAt === settledAt)) {
      const previous = current.get(update.regionId) ?? update.previousIndex;
      if (Math.abs(previous - update.previousIndex) > 1e-9) {
        throw new Error(
          `authoritative land value for ${update.regionId} is ${previous}, cannot replay from ${update.previousIndex}`,
        );
      }
      current.set(update.regionId, update.nextIndex);
    }
    timeline.push({ settledAt, indexByRegion: Object.fromEntries(current) });
  }
  return timeline;
}

/**
 * Splits an upkeep settlement interval at every land value boundary AND every
 * in-advance travel arrival of the agent inside it, so each segment is priced
 * against the index of the region the agent actually lived in during that
 * segment. A boundary exactly at the interval start applies to the whole
 * interval; one exactly at the end belongs to the next interval (mirroring
 * step-by-step advances, where an arrival at the interval end only affects
 * the NEXT interval's projection). Without this segmentation a merged
 * multi-cadence advance would price the whole interval at the pre-advance
 * region and diverge from per-cadence settlement.
 */
function resolveUpkeepRateSegments(input: {
  readonly previousSimulationTime: number;
  readonly currentSimulationTime: number;
  /** Region effective at the interval start (the pre-advance location). */
  readonly regionAtStart: string;
  /**
   * In-advance travel arrivals of this agent, chronological: each switches
   * the effective region from its atMs on.
   */
  readonly regionArrivals: readonly {
    readonly atMs: number;
    readonly regionId: string;
  }[];
  readonly timeline: RegionalLandValueTimeline;
}): readonly { readonly durationSeconds: number; readonly landValueIndex?: number }[] {
  const regionAt = (at: number): string => {
    let region = input.regionAtStart;
    for (const arrival of input.regionArrivals) {
      if (arrival.atMs > at) {
        break;
      }
      region = arrival.regionId;
    }
    return region;
  };
  const indexAt = (at: number, regionId: string): number | undefined => {
    let value: number | undefined;
    for (const entry of input.timeline) {
      if (entry.settledAt > at) {
        break;
      }
      const candidate = entry.indexByRegion[regionId];
      if (candidate !== undefined) {
        value = candidate;
      }
    }
    return value;
  };
  const splitPoints = [
    ...input.timeline.map((entry) => entry.settledAt),
    ...input.regionArrivals.map((arrival) => arrival.atMs),
  ]
    .filter((at) => at > input.previousSimulationTime && at < input.currentSimulationTime)
    .sort((left, right) => left - right);
  const points = [input.previousSimulationTime, ...splitPoints, input.currentSimulationTime];
  const segments: { durationSeconds: number; landValueIndex?: number }[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index] as number;
    const end = points[index + 1] as number;
    const regionId = regionAt(start);
    const landValueIndex = indexAt(start, regionId);
    segments.push({
      durationSeconds: (end - start) / 1000,
      ...(landValueIndex === undefined ? {} : { landValueIndex }),
    });
  }
  return segments;
}

function appendPhysiologicalSafetyNetEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly agents: readonly WorldAgentState[];
  readonly physiologyByAgent: ReadonlyMap<AgentId, WorldAgentState['physiology']>;
  readonly projection: WorldProjection;
  readonly previousSimulationTime: (agent: WorldAgentState) => number;
  readonly currentSimulationTime: (agent: WorldAgentState) => number;
  readonly policy: PhysiologicalSafetyNetPolicy;
}): void {
  for (const agent of input.agents) {
    const previousDistressState = input.projection.physiologicalDistressByAgent[agent.agentId];
    const decision = evaluatePhysiologicalSafetyNet({
      previousPhysiology: agent.physiology,
      currentPhysiology: getCurrentPhysiology(input.physiologyByAgent, agent),
      inventory: agent.inventory,
      ...(previousDistressState === undefined ? {} : { previousDistressState }),
      previousSimulationTime: input.previousSimulationTime(agent),
      currentSimulationTime: input.currentSimulationTime(agent),
      policy: input.policy,
    });
    const sourceEventOffsets: number[] = [];

    if (decision.transition === 'started' || decision.transition === 'updated') {
      if (decision.distressState === null) {
        throw new Error('active physiological distress transition requires state');
      }
      const distressOffset = input.events.length;
      input.events.push(
        makeEvent(input.input, distressOffset, 'PhysiologicalDistressChanged', {
          agentId: agent.agentId,
          status: 'active',
          state: decision.distressState,
          evaluatedAt: input.currentSimulationTime(agent),
          reason: decision.transition,
        }),
      );
      sourceEventOffsets.push(distressOffset);
    } else if (decision.transition === 'cleared') {
      if (previousDistressState === undefined) {
        throw new Error('cleared physiological distress transition requires previous state');
      }
      input.events.push(
        makeEvent(input.input, input.events.length, 'PhysiologicalDistressChanged', {
          agentId: agent.agentId,
          status: 'cleared',
          previousState: previousDistressState,
          evaluatedAt: input.currentSimulationTime(agent),
          reason: 'recovered',
        }),
      );
    }

    if (decision.grant === null) {
      continue;
    }
    const grantOffset = input.events.length;
    input.events.push(
      makeEvent(input.input, grantOffset, 'SafetyNetGranted', {
        agentId: agent.agentId,
        policyVersion: input.policy.policyVersion,
        grantedAt: decision.grant.grantedAt,
        distressDurationMs: decision.grant.distressDurationMs,
        lowAxes: decision.grant.lowAxes,
        inventory: decision.grant.inventory,
        reason: 'persistent-physiological-distress',
      }),
    );
    sourceEventOffsets.push(grantOffset);
    input.events.push(
      makeMemoryEvent(input.input, input.events.length, {
        agentId: agent.agentId,
        summary: `Received safety-net essentials after ${decision.grant.distressDurationMs} ms of physiological distress: ${createInventorySummary(decision.grant.inventory)}.`,
        status: 'succeeded',
        sourceEventOffsets,
        tags: [
          'safety-net',
          'physiological-distress',
          ...decision.grant.lowAxes.map((axis) => `low-${axis}`),
        ],
        consolidationHint: {
          kind: 'caution',
          patternKey: `safety-net:${decision.grant.lowAxes.join('+')}`,
          statement: `Persistent low ${decision.grant.lowAxes.join(', ')} can trigger essential welfare support.`,
        },
      }),
    );
  }
}

function createInventorySummary(inventory: Readonly<Record<string, number>>): string {
  return Object.entries(inventory)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([itemName, quantity]) => `${quantity} ${itemName}`)
    .join(', ');
}

/** Union of agents whose pending applications must not resolve anymore. */
function excludeFromApplicationSettlement(
  deceasedAgentIds: ReadonlySet<AgentId>,
  retiredAgentIds: ReadonlySet<AgentId>,
): ReadonlySet<AgentId> {
  const excluded = new Set<AgentId>(deceasedAgentIds);
  for (const agentId of retiredAgentIds) {
    excluded.add(agentId);
  }
  return excluded;
}

/**
 * Versioned lifecycle settlement, running at the END of each
 * settlement interval. Per agent, in agentId order:
 *
 * 1. Aging — the stage is a pure function of the registration timestamp, the
 *    interval end, and the policy thresholds; an AgentAged event fires only on
 *    a stage change.
 * 2. Forced retirement — an elderly agent still holding a job is released
 *    from every enterprise membership (EnterpriseEmployeeLeft, enterpriseId
 *    order) and marked retired (AgentRetired). Pension accrues from the NEXT
 *    interval on.
 * 3. Death — old age once the pre-rolled lifespan is reached (the roll is
 *    derived only from the agent id and stable run seed material, so every
 *    partition and every replay derives the identical lifespan), or illness
 *    below the health threshold with a per-agent, per-interval seeded roll
 *    (mirroring the stochastic-illness convention). The estate liquidates:
 *    enterprise memberships released, bank positions settled through the
 *    credit aggregate (loans written off, deposits forfeited — pure book
 *    operations, supply unchanged), and the circulating balance burned with
 *    the AgentDied event (destroyed out of circulation).
 * 4. Pension — retired, living agents accrue pensionPerHour linearly, paid
 *    from the treasury (clamped to the running balance, mirroring the
 *    safety-net convention) or minted when the projection carries no treasury
 *    slice.
 *
 * Returns the evolved town-bank state so the next interval's credit accrual
 * settles against the written-off book; the caller re-folds the emitted
 * events into the settlement projection.
 */
function appendLifecycleSettlementEvents(input: {
  readonly handlerInput: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly payload: { readonly deltaMs: number };
  readonly policy: LifecyclePolicy | undefined;
  readonly starvation?: StarvationHealthDecayPolicy;
  readonly migration?: OutMigrationPolicy;
  readonly events: WorldEvent[];
  readonly agents: readonly WorldAgentState[];
  readonly projection: WorldProjection;
  readonly bank: BankState | undefined;
  readonly physiologyByAgent: ReadonlyMap<AgentId, WorldAgentState['physiology']>;
  readonly balanceByAgent: Map<AgentId, number>;
  readonly intervalFor: (agent: WorldAgentState) => {
    readonly previousSimulationTime: number;
    readonly currentSimulationTime: number;
  };
  readonly deceasedAgentIds: Set<AgentId>;
  readonly retiredAgentIds: Set<AgentId>;
}): BankState | undefined {
  const { projection } = input;
  // Matters already closed earlier in THIS batch (e.g. the pre-loop expiry
  // settlement, or a previous departure in the same advance): the settlement
  // projection lags those events, but the reducer rejects a second close, so
  // the departure voiding must skip them explicitly.
  const closedMatterIds = new Set(
    input.events
      .filter((event) => event.type === 'MatterClosed')
      .map((event) => event.payload.matterId),
  );
  let bank = input.bank;
  // Running treasury across the pensions of this interval (the projection
  // slice is only folded after the whole block), mirroring the safety net.
  const treasuryFunded = projection.treasury !== undefined;
  let treasuryBalance = projection.treasury ?? 0;
  const simulationSeedMaterial =
    input.handlerInput.randomSeed ?? input.handlerInput.command.simulationId;

  const releaseEnterpriseMemberships = (agent: WorldAgentState, previousJob: string): void => {
    for (const enterprise of Object.values(projection.enterprises)
      .filter((candidate) => candidate.employeeAgentIds.includes(agent.agentId))
      .sort((left, right) => left.enterpriseId.localeCompare(right.enterpriseId))) {
      const decision = decideLeaveEnterprise({ enterprise, agentId: agent.agentId });
      if (decision.status === 'rejected') {
        throw new Error(
          `population turnover settlement failed to release ${agent.agentId} from ${enterprise.enterpriseId}: ${decision.reason}`,
        );
      }
      input.events.push(
        makeEvent(input.handlerInput, input.events.length, 'EnterpriseEmployeeLeft', {
          enterpriseId: enterprise.enterpriseId,
          agentId: agent.agentId,
          occupationName: enterprise.occupationName,
          previousJob,
        }),
      );
    }
  };

  // Shared departure liquidation (death and out-migration): release enterprise
  // memberships, settle bank positions through the credit aggregate (pure
  // book operations), void open social matters with the neutral closure, and
  // report the estate summary for the terminal event. The circulating
  // balance burns with the terminal event's reducer (out of the town
  // economy, AGENTS.md §5 category 3).
  const emitDepartureLiquidation = (
    agent: WorldAgentState,
    job: string | null,
    settledAt: number,
  ): {
    readonly burnedCurrency: number;
    readonly depositForfeited: number;
    readonly writtenOffLoanIds: LoanId[];
  } => {
    if (job !== null) {
      releaseEnterpriseMemberships(agent, job);
    }
    // Enterprises the departing agent OWNS close with their assets burned
    // out of the town economy: there is nobody to return them to, and a
    // ghost owner would break later dividend/close settlements. Employees
    // (minus the departed owner) are released by the closure itself.
    for (const enterprise of Object.values(projection.enterprises)
      .filter(
        (candidate) =>
          candidate.ownerAgentId === agent.agentId && !isStateOwnedEnterprise(candidate),
      )
      .sort((left, right) => left.enterpriseId.localeCompare(right.enterpriseId))) {
      const closure = decideCloseEnterpriseOnOwnerDeparture({
        enterprise,
        ownerAgentId: agent.agentId,
        closedAt: settledAt,
      });
      if (closure.status === 'rejected') {
        throw new Error(
          `owner-departure closure rejected for ${enterprise.enterpriseId}: ${closure.reason}`,
        );
      }
      input.events.push(
        makeEvent(input.handlerInput, input.events.length, 'EnterpriseClosed', {
          enterpriseId: enterprise.enterpriseId,
          ownerAgentId: agent.agentId,
          returnedBalance: 0,
          returnedInventory: {},
          employeeAgentIds: enterprise.employeeAgentIds.filter(
            (employeeAgentId) => employeeAgentId !== agent.agentId,
          ),
          reason: 'owner-departed',
          burnedBalance: enterprise.balance,
          burnedInventory: Object.fromEntries(
            Object.entries(enterprise.inventory).filter(([, quantity]) => quantity > 0),
          ),
        }),
      );
    }
    let depositForfeited = 0;
    const writtenOffLoanIds: LoanId[] = [];
    if (bank !== undefined) {
      // credit-v2: the same liquidation, also writing off defaulted debt and closing an idle
      // zero-balance interest period (which nothing else would ever close for a departed agent).
      const liquidation = (
        isTimeWeightedBank(bank)
          ? decideLiquidateDeceasedCustomerV2
          : decideLiquidateDeceasedCustomer
      )({
        bank,
        agentId: agent.agentId,
        settledAt,
      });
      if (liquidation.status === 'rejected') {
        throw new Error(`estate liquidation rejected for ${agent.agentId}: ${liquidation.reason}`);
      }
      for (const domainEvent of liquidation.events) {
        if (domainEvent.type === 'LoanWrittenOff') {
          input.events.push(
            makeEvent(input.handlerInput, input.events.length, 'LoanWrittenOff', {
              loanId: domainEvent.loanId,
              borrowerAgentId: domainEvent.borrowerAgentId,
              writtenOffAt: domainEvent.writtenOffAt,
              outstandingPrincipal: domainEvent.outstandingPrincipal,
              outstandingInterest: domainEvent.outstandingInterest,
              reason: 'borrower-deceased',
            }),
          );
          writtenOffLoanIds.push(domainEvent.loanId);
        } else if (domainEvent.type === 'DepositForfeited') {
          input.events.push(
            makeEvent(input.handlerInput, input.events.length, 'DepositForfeited', {
              agentId: domainEvent.agentId,
              forfeitedAmount: domainEvent.forfeitedAmount,
              forfeitedAt: domainEvent.forfeitedAt,
              reason: 'depositor-deceased',
            }),
          );
          depositForfeited = domainEvent.forfeitedAmount;
        } else if (domainEvent.type === 'DefaultedLoanWrittenOff') {
          input.events.push(
            makeEvent(input.handlerInput, input.events.length, 'DefaultedLoanWrittenOff', {
              loanId: domainEvent.loanId,
              borrowerAgentId: domainEvent.borrowerAgentId,
              writtenOffAt: domainEvent.writtenOffAt,
              outstandingPrincipal: domainEvent.outstandingPrincipal,
              outstandingInterest: domainEvent.outstandingInterest,
              riskPolicyVersion: CREDIT_V2_RISK_POLICY.version,
            }),
          );
          writtenOffLoanIds.push(domainEvent.loanId);
        } else if (domainEvent.type === 'TimeWeightedDepositInterestPaid') {
          // Zero interest: the period of a departed agent with nothing deposited just closes.
          const wallet = getCurrentBalance(input.balanceByAgent, agent);
          input.events.push(
            makeEvent(input.handlerInput, input.events.length, 'TimeWeightedDepositInterestPaid', {
              paidAt: domainEvent.paidAt,
              settlements: domainEvent.settlements.map((settlement) => ({
                ...settlement,
                previousBalance: wallet,
                nextBalance: wallet,
              })),
              bankPreviousBalance: bank.balance,
              bankNextBalance: bank.balance,
              policyVersion: input.handlerInput.credit?.policyVersion ?? 'credit-v1',
              riskPolicyVersion: CREDIT_V2_RISK_POLICY.version,
            }),
          );
        }
        bank = applyCreditV2DomainEvent(bank, domainEvent);
      }
    }
    // Open social matters die with either party: a later expiry or
    // fulfillment would emit memory events for the departed and crash the
    // settlement, so the departure voids the matter with the neutral
    // 'expired' closure (no betrayal outcome — leaving is not betraying).
    for (const matter of Object.values(projection.socialMatters ?? {})
      .filter(
        (candidate) =>
          candidate.status !== 'closed' &&
          !closedMatterIds.has(candidate.matterId) &&
          (candidate.assigneeAgentId === agent.agentId ||
            candidate.initiatorAgentId === agent.agentId),
      )
      .sort((left, right) => left.matterId.localeCompare(right.matterId))) {
      input.events.push(
        makeEvent(input.handlerInput, input.events.length, 'MatterClosed', {
          matterId: matter.matterId,
          closure: 'expired',
          closedAt: settledAt,
        }),
      );
      closedMatterIds.add(matter.matterId);
    }
    return {
      burnedCurrency: getCurrentBalance(input.balanceByAgent, agent),
      depositForfeited,
      writtenOffLoanIds,
    };
  };

  for (const agent of input.agents) {
    if (input.deceasedAgentIds.has(agent.agentId)) {
      continue;
    }
    const interval = input.intervalFor(agent);
    const policy = input.policy;
    const lifecycleElapsedMs =
      policy === undefined
        ? 0
        : policy.policyVersion === 'town-lifecycle-v1'
          ? interval.currentSimulationTime - interval.previousSimulationTime
          : resolveCadenceElapsedMs({
              agent,
              currentSimulationTime: interval.currentSimulationTime,
              settlementCadenceMs: policy.settlementCadenceMs,
            });
    const migrationElapsedMs =
      input.migration === undefined
        ? 0
        : input.migration.policyVersion === 'town-migration-v1'
          ? interval.currentSimulationTime - interval.previousSimulationTime
          : resolveCadenceElapsedMs({
              agent,
              currentSimulationTime: interval.currentSimulationTime,
              settlementCadenceMs: input.migration.settlementCadenceMs,
            });
    let job = agent.job;
    let retiredAtMs = agent.retiredAtMs;
    const ageMs =
      policy !== undefined
        ? deriveAgentAgeMs({
            nowMs: interval.currentSimulationTime,
            registeredAtMs: resolveAgentAgeAnchorMs(agent),
            policy,
          })
        : input.starvation === undefined
          ? undefined
          : Math.max(0, interval.currentSimulationTime - resolveAgentAgeAnchorMs(agent));
    const ageDays =
      ageMs === undefined
        ? undefined
        : ageMs / (policy?.dayLengthMs ?? input.starvation?.dayLengthMs ?? 86_400_000);
    const stage =
      policy === undefined || ageMs === undefined ? null : deriveLifecycleStage({ ageMs, policy });
    const previousStage = agent.lifeStage ?? 'adult';
    if (
      policy !== undefined &&
      stage !== null &&
      ageDays !== undefined &&
      stage !== previousStage
    ) {
      input.events.push(
        makeEvent(input.handlerInput, input.events.length, 'AgentAged', {
          agentId: agent.agentId,
          previousStage,
          nextStage: stage,
          ageDays,
          changedAt: interval.currentSimulationTime,
          policyVersion: policy.policyVersion,
          reason: 'aging',
        }),
      );
    }

    if (
      policy !== undefined &&
      stage !== null &&
      evaluateRetirement({ stage, hasJob: job !== null })
    ) {
      if (job === null) {
        throw new Error(`retirement decision requires a job for ${agent.agentId}`);
      }
      releaseEnterpriseMemberships(agent, job);
      input.events.push(
        makeEvent(input.handlerInput, input.events.length, 'AgentRetired', {
          agentId: agent.agentId,
          previousJob: job,
          retiredAtMs: interval.currentSimulationTime,
          ageDays: ageDays ?? 0,
          policyVersion: policy.policyVersion,
          reason: 'forced-retirement',
        }),
      );
      job = null;
      retiredAtMs = interval.currentSimulationTime;
      input.retiredAgentIds.add(agent.agentId);
    }

    // Pension accrues for every interval that starts after the retirement
    // interval (the retirement itself fired at an interval end). Paid BEFORE
    // the departure checks: the agent was present for this whole interval, so
    // the departing agent receives their final pension and the estate burn
    // settles the post-pension balance.
    if (
      policy !== undefined &&
      retiredAtMs !== undefined &&
      retiredAtMs <= interval.previousSimulationTime
    ) {
      const accrual = calculatePensionAccrual({
        fromMs: interval.currentSimulationTime - lifecycleElapsedMs,
        toMs: interval.currentSimulationTime,
        policy,
      });
      const amount = treasuryFunded ? Math.min(accrual, treasuryBalance) : accrual;
      if (amount > 0) {
        const previousBalance = getCurrentBalance(input.balanceByAgent, agent);
        input.events.push(
          makeEvent(input.handlerInput, input.events.length, 'PensionPaid', {
            agentId: agent.agentId,
            amount,
            previousBalance,
            nextBalance: previousBalance + amount,
            fundingSource: treasuryFunded ? 'treasury' : 'mint',
            pensionPerHour: policy.pensionPerHour,
            elapsedMs: lifecycleElapsedMs,
            settledAt: interval.currentSimulationTime,
            policyVersion: policy.policyVersion,
            reason: 'retirement-pension',
          }),
        );
        input.balanceByAgent.set(agent.agentId, previousBalance + amount);
        if (treasuryFunded) {
          treasuryBalance -= amount;
        }
      }
    }

    const physiology = getCurrentPhysiology(input.physiologyByAgent, agent);
    const starvationDeath =
      input.starvation !== undefined &&
      physiology.satiety < input.starvation.satietyThreshold &&
      physiology.health <= input.starvation.deathHealthThreshold;
    if (starvationDeath || (policy !== undefined && ageMs !== undefined)) {
      const lifespanMs =
        policy === undefined
          ? undefined
          : resolveAgentLifespanMs({
              agentId: agent.agentId,
              simulationSeedMaterial,
              policy,
            });
      let cause: 'old-age' | 'illness' | 'starvation' | null = starvationDeath
        ? 'starvation'
        : null;
      if (
        cause === null &&
        policy !== undefined &&
        ageMs !== undefined &&
        lifespanMs !== undefined &&
        evaluateOldAgeDeath({ ageMs, lifespanMs })
      ) {
        cause = 'old-age';
      } else if (cause === null && policy !== undefined) {
        const health = getCurrentPhysiology(input.physiologyByAgent, agent).health;
        const roll = createSeededRandom(
          createIllnessDeathSeed({
            handlerInput: input.handlerInput,
            policyVersion: policy.policyVersion,
            agentId: agent.agentId,
            evaluatedAt: interval.currentSimulationTime,
          }),
        ).nextFloat();
        if (
          evaluateIllnessDeath({
            health,
            elapsedMs: lifecycleElapsedMs,
            roll,
            policy,
          })
        ) {
          cause = 'illness';
        }
      }

      if (cause !== null) {
        const estate = emitDepartureLiquidation(agent, job, interval.currentSimulationTime);
        input.events.push(
          makeEvent(input.handlerInput, input.events.length, 'AgentDied', {
            agentId: agent.agentId,
            cause,
            diedAt: interval.currentSimulationTime,
            ageDays: ageDays ?? 0,
            ...(lifespanMs === undefined || policy === undefined
              ? {}
              : { lifespanDays: lifespanMs / policy.dayLengthMs }),
            retired: retiredAtMs !== undefined,
            policyVersion:
              cause === 'starvation' && input.starvation !== undefined
                ? input.starvation.policyVersion
                : (policy?.policyVersion ?? 'unknown-population-turnover-policy'),
            estate: {
              burnedCurrency: estate.burnedCurrency,
              inventoryByCommodity: summarizeInventory(agent),
              depositForfeited: estate.depositForfeited,
              writtenOffLoanIds: estate.writtenOffLoanIds,
            },
          }),
        );
        input.deceasedAgentIds.add(agent.agentId);
        continue;
      }
    }

    // Out-migration (town-migration-v2+, CS2 NotHappy): the same per-cadence
    // roll discipline as illness death; the departing agent liquidates
    // through the shared path and leaves with their estate burned out of the
    // town economy.
    if (input.migration !== undefined) {
      // Fresh wellbeing: the interval's WellbeingChanged events are already
      // folded into the projection this block received, so read the refreshed
      // agent state — a resident recovering above the zero-crossing this
      // interval stays, one newly falling below it leaves now, not one
      // interval late.
      const liveAgent = projection.agents[agent.agentId] ?? agent;
      const wellbeing = liveAgent.wellbeing ?? input.migration.fallbackWellbeing;
      const roll = createSeededRandom(
        createOutMigrationSeed({
          input: { handlerInput: input.handlerInput },
          policyVersion: input.migration.policyVersion,
          agentId: agent.agentId,
          evaluatedAt: interval.currentSimulationTime,
        }),
      ).nextFloat();
      if (
        evaluateOutMigrationDecision({
          wellbeing,
          elapsedMs: migrationElapsedMs,
          roll,
          policy: input.migration,
        })
      ) {
        const estate = emitDepartureLiquidation(agent, job, interval.currentSimulationTime);
        input.events.push(
          makeEvent(input.handlerInput, input.events.length, 'AgentEmigrated', {
            agentId: agent.agentId,
            cause: 'dissatisfaction',
            emigratedAt: interval.currentSimulationTime,
            wellbeing,
            ...(ageDays === undefined ? {} : { ageDays }),
            policyVersion: input.migration.policyVersion,
            estate: {
              burnedCurrency: estate.burnedCurrency,
              inventoryByCommodity: summarizeInventory(agent),
              depositForfeited: estate.depositForfeited,
              writtenOffLoanIds: estate.writtenOffLoanIds,
            },
          }),
        );
        input.deceasedAgentIds.add(agent.agentId);
        continue;
      }
    }
  }
  return bank;
}

function summarizeInventory(agent: WorldAgentState): Readonly<Record<string, number>> {
  return Object.fromEntries(
    Object.entries(agent.inventory)
      .filter(([, quantity]) => quantity > 0)
      .sort(([left], [right]) => left.localeCompare(right)),
  );
}

/**
 * Stable across dispatch shapes: the seed depends ONLY on the run seed
 * material, the policy version, the agent, and the cadence boundary — never
 * the command id, the pre-advance clock, or the batch's total deltaMs. A
 * merged multi-cadence advance and per-cadence advances therefore draw the
 * SAME roll at the same boundary (cross-command cadence equivalence).
 */
function createOutMigrationSeed(input: {
  readonly input: {
    readonly handlerInput: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  };
  readonly policyVersion: string;
  readonly agentId: AgentId;
  readonly evaluatedAt: number;
}): string {
  const { handlerInput } = input.input;
  return [
    'agent-out-migration',
    ...(handlerInput.randomSeed === undefined ? [] : [handlerInput.randomSeed]),
    handlerInput.command.simulationId,
    input.policyVersion,
    input.agentId,
    input.evaluatedAt,
  ].join(':');
}
function createIllnessDeathSeed(input: {
  readonly handlerInput: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly policyVersion: string;
  readonly agentId: AgentId;
  readonly evaluatedAt: number;
}): string {
  if (input.policyVersion === 'town-lifecycle-v1') {
    return [
      'agent-illness-death',
      ...(input.handlerInput.randomSeed === undefined ? [] : [input.handlerInput.randomSeed]),
      input.handlerInput.command.simulationId,
      input.handlerInput.command.id,
      input.handlerInput.projection.clock.now,
      assertAdvanceSimulationTimePayload(input.handlerInput.command.payload).deltaMs,
      input.evaluatedAt,
      input.agentId,
    ].join(':');
  }
  return [
    'agent-illness-death',
    ...(input.handlerInput.randomSeed === undefined ? [] : [input.handlerInput.randomSeed]),
    input.handlerInput.command.simulationId,
    input.policyVersion,
    input.evaluatedAt,
    input.agentId,
  ].join(':');
}

/**
 * resident-mood-v1 per-interval settlement. It is intentionally separate from wellbeing: mood and
 * stress never collapse into one score. The block runs only when the policy is on, so a town
 * without it produces exactly its previous event stream.
 */
function appendMoodEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly agents: readonly WorldAgentState[];
  readonly physiologyByAgent: Map<AgentId, WorldAgentState['physiology']>;
  readonly moodByAgent: Map<AgentId, WorldMoodState>;
  readonly projection: WorldProjection;
  readonly intervalFor: (agent: WorldAgentState) => {
    readonly previousSimulationTime: number;
    readonly currentSimulationTime: number;
  };
  readonly policy: ResidentMoodPolicy;
  /** End of the whole advance, so labour in a final partial cadence is still persisted. */
  readonly nextSimulationTime: number;
}): void {
  const terms = residentMoodTerms(input.policy);
  const cadenceMs = terms.checkCadenceMs;
  // One pass over the rest sessions and production jobs for the whole settlement instead of one
  // per resident (O(N²) per advance in a large town). Each resident's list keeps table order, so
  // the sums below add the same numbers in the same order.
  const sessionsOf = byActor(
    Object.values(input.projection.residentRest?.sessions ?? {}),
    (session) => session.actorId,
  );
  const jobsOf = byActor(
    Object.values(input.projection.materials?.productions ?? {}),
    (job) => job.session?.actorId,
  );
  for (const agent of input.agents) {
    const interval = input.intervalFor(agent);
    const at = interval.currentSimulationTime;
    const intervalMs = at - interval.previousSimulationTime;
    if (intervalMs <= 0) continue;
    const prior =
      input.moodByAgent.get(agent.agentId) ??
      input.projection.moodByAgent?.[agent.agentId] ??
      initialWorldMoodState(input.policy, Math.max(0, at - cadenceMs));

    // Health decays every interval (the body is ill continuously), while the dimensions and the
    // risk evaluate only on the policy's fixed cadence boundaries below.
    let illness = prior.illness;
    if (illness !== undefined) {
      const current = getCurrentPhysiology(input.physiologyByAgent, agent);
      const decay = illnessHealthDecay({
        healthDecayPerSecond: illness.healthDecayPerSecond,
        elapsedMs: intervalMs,
      });
      appendPhysiologyTimeEffect({
        input: input.input,
        events: input.events,
        physiologyByAgent: input.physiologyByAgent,
        agent,
        reason: 'illness',
        nextPhysiology: { ...current, health: Math.max(0, current.health - decay) },
      });
    }

    // One bucket per clock hour keeps the rolling 24h work window bounded (at most 24 entries)
    // while still folding every short settlement interval into the hour it belongs to.
    const hourStart = Math.floor(interval.previousSimulationTime / 3_600_000) * 3_600_000;
    const laborBuckets = updateMoodLaborBuckets({
      previous: prior.laborBuckets,
      at: hourStart,
      windowMs: input.policy.overworkWindowMs,
      intervalLaborMs: moodIntervalLaborMs(
        input.projection,
        agent.agentId,
        interval.previousSimulationTime,
        at,
        jobsOf.get(agent.agentId) ?? [],
      ),
    });
    const recentLaborMs = sumMoodLaborBuckets(laborBuckets);
    const isBoundary = at % cadenceMs === 0;
    const isAdvanceEnd = at === input.nextSimulationTime;
    if (!isBoundary && !isAdvanceEnd) {
      input.moodByAgent.set(agent.agentId, {
        ...prior,
        recentLaborMs,
        laborBuckets,
      });
      continue;
    }

    // Compare against what is already durable in the projection, not the in-memory intermediate
    // bucket of an earlier sub-interval in this same advance. Otherwise work from an earlier
    // interval is dropped when the final interval is idle.
    const persistedBuckets = input.projection.moodByAgent?.[agent.agentId]?.laborBuckets ?? [];
    const bucketsChanged =
      persistedBuckets.length !== laborBuckets.length ||
      persistedBuckets.some(
        (bucket, index) =>
          bucket.at !== laborBuckets[index]?.at || bucket.laborMs !== laborBuckets[index]?.laborMs,
      );
    if (!isBoundary) {
      // A partial cadence at the end of the advance: persist the work window only; mood, risk and
      // the settled instant wait for the fixed boundary so merged advances keep the same draws.
      if (bucketsChanged) {
        input.events.push(
          makeEvent(input.input, input.events.length, 'MoodChanged', {
            agentId: agent.agentId,
            previous: { mood: prior.mood, stress: prior.stress },
            next: { mood: prior.mood, stress: prior.stress },
            target: { mood: prior.mood, stress: prior.stress },
            recentLaborMs,
            laborBuckets,
            moodSettledAt: prior.moodSettledAt,
            policyVersion: input.policy.version,
            settledAt: at,
            reason: 'time-settlement',
          }),
        );
      }
      input.moodByAgent.set(agent.agentId, {
        ...prior,
        recentLaborMs,
        laborBuckets,
      });
      continue;
    }

    // The slope for this boundary is the time since the last evaluation (never a single split
    // interval inside one advance), so stepping through the same boundaries is equivalent.
    const elapsedMoodMs = Math.max(0, at - prior.moodSettledAt);
    if (illness !== undefined && at >= illness.recoverAtMs) {
      input.events.push(
        makeEvent(input.input, input.events.length, 'ResidentIllnessChanged', {
          agentId: agent.agentId,
          status: 'ended',
          previous: illness,
          policyVersion: input.policy.version,
          settledAt: at,
          reason: 'recovered',
        }),
      );
      illness = undefined;
    }
    const evaluation = evaluateResidentMood({
      previous: { mood: prior.mood, stress: prior.stress },
      inputs: {
        dietTier: effectiveDietTier({
          meal: prior.lastMeal,
          at,
          policy: input.policy,
        }),
        residentialTier: agent.residentialTier,
        housed: resolveAgentResidenceLocationId(input.projection, agent) !== null,
        restedSeconds: moodRestSeconds(
          sessionsOf.get(agent.agentId) ?? [],
          prior.moodSettledAt,
          at,
        ),
        leisureActive: agent.durableGoods?.some((lot) => lot.expiresAt > at) === true,
        recentLaborMs,
        ill: illness !== undefined,
        elapsedMs: elapsedMoodMs,
        ...(input.input.moodSocialByAgent?.[agent.agentId] === undefined
          ? {}
          : { social: input.input.moodSocialByAgent[agent.agentId] }),
      },
      policy: input.policy,
    });
    // A boundary always records the settlement, even when the values did not move: the instant
    // and the deterministic risk draw are part of the state every replay must reproduce.
    input.events.push(
      makeEvent(input.input, input.events.length, 'MoodChanged', {
        agentId: agent.agentId,
        previous: { mood: prior.mood, stress: prior.stress },
        next: evaluation.next,
        target: evaluation.target,
        factorContributions: evaluation.factorContributions,
        recentLaborMs,
        laborBuckets,
        moodSettledAt: at,
        policyVersion: input.policy.version,
        settledAt: at,
        reason: 'time-settlement',
      }),
    );

    // Onset is a deterministic seeded roll — simulation id, resident, policy version and the
    // settlement instant; never a wall clock, command id or iteration order.
    if (illness === undefined) {
      const probabilityPercent = illnessRiskPercentForInterval({
        policy: input.policy,
        stress: evaluation.next.stress,
        recentLaborMs,
        elapsedMs: elapsedMoodMs,
      });
      const roll = createSeededRandom(
        createMoodIllnessSeed({
          input: input.input,
          policyVersion: input.policy.version,
          agentId: agent.agentId,
          at,
        }),
      ).nextFloat();
      if (evaluateIllnessOnset({ probabilityPercent, roll })) {
        illness = {
          id: `${agent.agentId}:illness:${at}`,
          startedAt: at,
          trigger: recentLaborMs > input.policy.overworkLaborMs ? 'overwork' : 'stress',
          severity: terms.illnessEffect.severity,
          healthDecayPerSecond: terms.illnessEffect.healthDecayPerHour / 3600,
          recoverAtMs: illnessRecoverAt({ startedAt: at, policy: input.policy }),
        };
        input.events.push(
          makeEvent(input.input, input.events.length, 'ResidentIllnessChanged', {
            agentId: agent.agentId,
            status: 'started',
            illness,
            policyVersion: input.policy.version,
            settledAt: at,
            reason: 'onset',
          }),
        );
      }
    }

    input.moodByAgent.set(agent.agentId, {
      mood: evaluation.next.mood,
      stress: evaluation.next.stress,
      moodSettledAt: at,
      recentLaborMs,
      laborBuckets,
      ...(illness === undefined ? {} : { illness }),
      ...(prior.lastMeal === undefined ? {} : { lastMeal: prior.lastMeal }),
    });
  }
}

/** `entries` grouped by actor, each group in the order given. */
function byActor<T>(
  entries: readonly T[],
  actorOf: (entry: T) => string | undefined,
): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const entry of entries) {
    const actor = actorOf(entry);
    if (actor === undefined) continue;
    const list = grouped.get(actor);
    if (list === undefined) grouped.set(actor, [entry]);
    else list.push(entry);
  }
  return grouped;
}

/** Actual labour inside one already-split interval; a body can only hold one labour session. */
function moodIntervalLaborMs(
  projection: WorldProjection,
  agentId: string,
  from: number,
  until: number,
  /** The agent's production jobs, in table order. */
  jobs: readonly NonNullable<WorldProjection['materials']>['productions'][string][],
): number {
  if (until <= from) return 0;
  const covers = (session: { readonly startedAt: number; readonly until: number } | undefined) =>
    session !== undefined && session.startedAt <= from && session.until >= until;
  const residentLaborId = projection.residentLabor?.process.activeByActor[agentId];
  if (residentLaborId !== undefined) {
    if (covers(projection.residentLabor?.process.sessions[residentLaborId])) return until - from;
  }
  const publicLaborId = projection.publicLabor?.process.activeByActor[agentId];
  if (publicLaborId !== undefined) {
    if (covers(projection.publicLabor?.process.sessions[publicLaborId])) return until - from;
  }
  for (const job of jobs) if (covers(job.session)) return until - from;
  const activity = projection.activityTimeByAgent[agentId];
  if (
    activity !== undefined &&
    (activity.commandType === 'AgentWork' || activity.commandType === 'ResidentMaterialWork') &&
    activity.startedAt <= from &&
    activity.availableAt >= until
  ) {
    return until - from;
  }
  return 0;
}

/** Actual sleep seconds inside the window, from the body's own rest sessions. */
function moodRestSeconds(
  /** The agent's rest sessions, in table order. */
  sessions: readonly NonNullable<WorldProjection['residentRest']>['sessions'][string][],
  from: number,
  until: number,
): number {
  if (until <= from) return 0;
  let seconds = 0;
  for (const session of sessions) {
    const start = Math.max(from, session.startedAt);
    const end = Math.min(until, session.until);
    if (end > start) seconds += (end - start) / 1000;
  }
  return seconds;
}

function createMoodIllnessSeed(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly policyVersion: string;
  readonly agentId: AgentId;
  readonly at: number;
}): string {
  return [
    'resident-mood-illness',
    ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
    input.input.command.simulationId,
    input.policyVersion,
    input.at,
    input.agentId,
  ].join(':');
}

/**
 * Per-agent wellbeing settlement (town-wellbeing). The running value lives
 * in `wellbeingByAgent` across the catch-up intervals of one advance (the same
 * convention as the physiology/balance maps), seeded from the durable
 * projection value or the policy initialValue for legacy agents. The lifestyle
 * factor reuses evaluateLifestyleTier with the pools visible in the agent's
 * region — never a recomputed formula — and the relation factors are means
 * over the agent's own outgoing relation scores, iterated in sorted key order
 * so the result is iteration-order independent.
 */
function appendWellbeingEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly agents: readonly WorldAgentState[];
  readonly physiologyByAgent: ReadonlyMap<AgentId, WorldAgentState['physiology']>;
  readonly balanceByAgent: ReadonlyMap<AgentId, number>;
  readonly arrearsByAgent: ReadonlyMap<AgentId, number>;
  readonly tierByAgent: ReadonlyMap<AgentId, number>;
  readonly wellbeingByAgent: Map<AgentId, number>;
  readonly projection: WorldProjection;
  readonly intervalFor: (agent: WorldAgentState) => {
    readonly previousSimulationTime: number;
    readonly currentSimulationTime: number;
  };
  readonly policy: WellbeingPolicy;
  readonly lifestyle?: LifestylePolicy;
}): void {
  for (const agent of input.agents) {
    const interval = input.intervalFor(agent);
    const previous = getCurrentWellbeing(input.wellbeingByAgent, agent, input.policy);
    const physiology = getCurrentPhysiology(input.physiologyByAgent, agent);
    const lifestyleTier =
      input.lifestyle === undefined
        ? undefined
        : evaluateLifestyleTier({
            netWorth: calculateNetWorth({
              currencyBalance: getCurrentBalance(input.balanceByAgent, agent),
              inventory: agent.inventory,
              pools: [
                ...iterateMarketPoolsByRegion(
                  input.projection,
                  resolveAgentRegion({
                    projection: input.projection,
                    agentLocationId: agent.locationId,
                  }),
                ),
              ],
            }),
            policy: input.lifestyle,
          });
    const relations = summarizeAgentWellbeingRelations(input.projection, agent.agentId);
    const serviceQuality = resolveRegionalServiceQualitySummary({
      projection: input.projection,
      events: input.events,
      regionId: resolveAgentRegion({
        projection: input.projection,
        agentLocationId: agent.locationId,
      }),
      settledAt: interval.currentSimulationTime,
    });
    // Distress freshness: the physiological safety net settles EARLIER in this
    // same interval and its PhysiologicalDistressChanged events are not yet
    // folded into the projection — read the transition off the emitted batch
    // (last event wins) so a distress starting or clearing THIS interval moves
    // the wellbeing target immediately instead of one interval late.
    const distressActive = isDistressActiveInBatch(input.projection, input.events, agent.agentId);
    const evaluation = evaluateWellbeing({
      previous,
      inputs: {
        health: physiology.health,
        energy: physiology.energy,
        satiety: physiology.satiety,
        employed: agent.job !== null,
        residentialTier: input.tierByAgent.get(agent.agentId) ?? agent.residentialTier,
        ...(input.input.residentialAssignment === undefined
          ? {}
          : {
              housed: resolveAgentResidenceLocationId(input.projection, agent) !== null,
            }),
        ...(lifestyleTier === undefined ? {} : { lifestyleTier }),
        upkeepArrears: input.arrearsByAgent.get(agent.agentId) ?? agent.upkeepArrears ?? 0,
        distressActive,
        meanPositiveRelation: relations.meanPositiveRelation,
        meanNegativeRelation: relations.meanNegativeRelation,
        ...(serviceQuality === undefined
          ? {}
          : { serviceQualityContribution: serviceQuality.wellbeingContribution }),
        elapsedMs: interval.currentSimulationTime - interval.previousSimulationTime,
      },
      policy: input.policy,
    });
    if (evaluation.next === previous) {
      continue;
    }
    input.events.push(
      makeEvent(input.input, input.events.length, 'WellbeingChanged', {
        agentId: agent.agentId,
        previous,
        next: evaluation.next,
        target: evaluation.target,
        factorContributions: evaluation.factorContributions,
        policyVersion: input.policy.policyVersion,
        settledAt: interval.currentSimulationTime,
        reason: 'time-settlement',
      }),
    );
    input.wellbeingByAgent.set(agent.agentId, evaluation.next);
  }
}

function isDistressActiveInBatch(
  projection: WorldProjection,
  events: readonly WorldEvent[],
  agentId: AgentId,
): boolean {
  let active = projection.physiologicalDistressByAgent[agentId] !== undefined;
  for (const event of events) {
    if (event.type !== 'PhysiologicalDistressChanged' || event.payload.agentId !== agentId) {
      continue;
    }
    active = event.payload.status === 'active';
  }
  return active;
}

function getCurrentWellbeing(
  wellbeingByAgent: ReadonlyMap<AgentId, number>,
  agent: WorldAgentState,
  policy: WellbeingPolicy,
): number {
  return wellbeingByAgent.get(agent.agentId) ?? agent.wellbeing ?? policy.initialValue;
}

function summarizeAgentWellbeingRelations(
  projection: WorldProjection,
  agentId: AgentId,
): { readonly meanPositiveRelation: number; readonly meanNegativeRelation: number } {
  let positiveTotal = 0;
  let positiveCount = 0;
  let negativeTotal = 0;
  let negativeCount = 0;
  for (const key of Object.keys(projection.socialRelations).sort((left, right) =>
    left.localeCompare(right),
  )) {
    const relation = projection.socialRelations[key];
    if (relation === undefined || relation.sourceAgentId !== agentId) {
      continue;
    }
    if (relation.relationScore > 0) {
      positiveTotal += relation.relationScore;
      positiveCount += 1;
    } else if (relation.relationScore < 0) {
      negativeTotal += -relation.relationScore;
      negativeCount += 1;
    }
  }
  return {
    meanPositiveRelation: positiveCount === 0 ? 0 : positiveTotal / positiveCount,
    meanNegativeRelation: negativeCount === 0 ? 0 : negativeTotal / negativeCount,
  };
}

function appendRecruitmentCycleEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly projection: WorldProjection;
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
  readonly policy: RecruitmentCyclePolicy;
  /** Agents whose pending applications die with them (deceased or retired). */
  readonly excludeAgentIds?: ReadonlySet<AgentId>;
}): void {
  const cycleNumbers = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: input.policy.cycleDurationMs,
  });
  const excludeAgentIds = input.excludeAgentIds ?? new Set<AgentId>();
  const jobByAgent = new Map(
    Object.values(input.projection.agents).map((agent) => [agent.agentId, agent.job] as const),
  );

  for (const cycleNumber of cycleNumbers) {
    // New actual-labor mode resolves at the actual cadence boundary; legacy events
    // retain their previous recorded timing. Never timestamp a future assignment
    // at the beginning of the command that happened to cross its boundary.
    const eventInput =
      input.projection.publicLabor || input.projection.publicEmployment
        ? {
            ...input.input,
            command: {
              ...input.input.command,
              issuedAt: (cycleNumber + 1) * input.policy.cycleDurationMs,
            },
          }
        : input.input;
    const applications = input.input.projection.jobApplications
      .filter(
        (application) =>
          application.cycleNumber === cycleNumber &&
          application.status === 'pending' &&
          !excludeAgentIds.has(application.agentId),
      )
      .map((application) => ({
        applicationId: application.applicationId,
        agentId: application.agentId,
        occupationName: application.occupationName,
        // The submission event records the bonus-adjusted effective score as
        // the ranking fact; legacy applications rank by the raw score.
        educationScore: application.effectiveEducationScore ?? application.educationScore,
        residentialTier: application.residentialTier,
        submittedAt: application.submittedAt,
      }));
    const employment = input.projection.publicEmployment
      ? publicEmploymentAtCycle(input.projection.publicEmployment, cycleNumber)
      : undefined;
    const termsPolicy = input.projection.publicEmployment
      ? (publicRecruitmentPolicy(input.projection.publicEmployment, cycleNumber) ?? input.policy)
      : input.policy;
    // A post with an establishment admits only into its vacant seats (live run 4: six seats a
    // day for posts that were full, paid from the treasury without end).
    const policy = withVacantSeats(input.projection, termsPolicy, applications);
    const decision = resolveRecruitmentCycle({ applications, policy });
    const acceptedByApplicationId = new Map(
      decision.acceptedApplications.map((application) => [application.applicationId, application]),
    );

    for (const resolution of decision.resolutions) {
      const resolutionOffset = input.events.length;
      input.events.push(
        makeEvent(eventInput, resolutionOffset, 'JobApplicationResolved', {
          applicationId: resolution.applicationId,
          cycleNumber,
          ...(employment ? { publicEmploymentRevision: employment.revision } : {}),
          agentId: resolution.agentId as AgentId,
          occupationName: resolution.occupationName,
          status: resolution.status,
          reason: resolution.reason,
        }),
      );

      const sourceEventOffsets = [resolutionOffset];
      const accepted = acceptedByApplicationId.get(resolution.applicationId);
      if (accepted !== undefined) {
        const assignmentOffset = input.events.length;
        input.events.push(
          makeEvent(eventInput, assignmentOffset, 'JobAssigned', {
            applicationId: accepted.applicationId,
            cycleNumber,
            agentId: accepted.agentId as AgentId,
            occupationName: accepted.occupationName,
            previousJob: jobByAgent.get(accepted.agentId as AgentId) ?? null,
          }),
        );
        sourceEventOffsets.push(assignmentOffset);
        jobByAgent.set(accepted.agentId as AgentId, accepted.occupationName);
      }

      input.events.push(
        makeMemoryEvent(eventInput, input.events.length, {
          agentId: resolution.agentId as AgentId,
          summary:
            resolution.status === 'accepted'
              ? `Recruitment cycle ${cycleNumber} accepted the application for ${resolution.occupationName}.`
              : `Recruitment cycle ${cycleNumber} rejected the application for ${resolution.occupationName}: ${resolution.reason}.`,
          status: resolution.status === 'accepted' ? 'succeeded' : 'failed',
          sourceEventOffsets,
          tags: [
            'recruitment-cycle',
            `recruitment-cycle:${cycleNumber}`,
            resolution.occupationName,
            resolution.status,
          ],
          consolidationHint:
            resolution.status === 'accepted'
              ? {
                  kind: 'habit',
                  patternKey: `recruitment-accepted:${resolution.occupationName}`,
                  statement: `Competes successfully for ${resolution.occupationName}.`,
                }
              : {
                  kind: 'caution',
                  patternKey: `recruitment-rejected:${resolution.occupationName}:${resolution.reason}`,
                  statement: `${resolution.occupationName} applications can be rejected because ${resolution.reason}.`,
                },
        }),
      );
    }

    input.events.push(
      makeEvent(eventInput, input.events.length, 'RecruitmentCycleCompleted', {
        cycleNumber,
        cycleStartedAt: cycleNumber * input.policy.cycleDurationMs,
        cycleEndedAt: (cycleNumber + 1) * input.policy.cycleDurationMs,
        policyVersion: policy.policyVersion,
        ...(employment ? { publicEmploymentRevision: employment.revision } : {}),
        applicationCount: decision.resolutions.length,
        acceptedCount: decision.acceptedApplications.length,
        rejectedCount: decision.resolutions.length - decision.acceptedApplications.length,
      }),
    );
  }
}

/**
 * 放榜 settlement of the education exam cycles (education-system-v2). Each
 * crossed exam-cycle boundary resolves every pending application of that cycle
 * through the society ranking decision, emits one EducationExamResolved per
 * application (plus an EducationLevelChanged for each admitted candidate —
 * with the track assignment on 中考 admissions — and a 金榜题名/再接再厉 memory),
 * and closes with the cycle summary. Rejected resolutions bump the agent's
 * `examAttempts` in the reducer, never here.
 */
function appendEducationExamCycleEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly projection: WorldProjection;
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
  readonly policy: EducationSystemPolicy;
  /** Agents whose pending exam applications die with them (deceased). */
  readonly excludeAgentIds?: ReadonlySet<AgentId>;
}): void {
  const cycleNumbers = calculateCompletedRecruitmentCycleNumbers({
    previousSimulationTime: input.previousSimulationTime,
    nextSimulationTime: input.nextSimulationTime,
    cycleDurationMs: input.policy.examCycleDurationMs,
  });

  for (const cycleNumber of cycleNumbers) {
    const applications = input.input.projection.educationExamApplications
      .filter(
        (application) =>
          application.cycleNumber === cycleNumber &&
          application.status === 'pending' &&
          !(input.excludeAgentIds ?? new Set<AgentId>()).has(application.agentId),
      )
      .map((application) => ({
        applicationId: application.applicationId,
        agentId: application.agentId,
        targetLevel: application.targetLevel,
        educationScore: application.educationScore,
        ...(application.effectiveEducationScore === undefined
          ? {}
          : { effectiveEducationScore: application.effectiveEducationScore }),
        submittedAt: application.submittedAt,
      }));
    const decision = evaluateEducationExamCycle({
      applications,
      cycleNumber,
      policy: input.policy,
    });

    for (const resolution of decision.resolutions) {
      const resolutionOffset = input.events.length;
      input.events.push(
        makeEvent(input.input, resolutionOffset, 'EducationExamResolved', {
          applicationId: resolution.applicationId,
          cycleNumber,
          agentId: resolution.agentId as AgentId,
          targetLevel: resolution.targetLevel,
          status: resolution.status,
          ...(resolution.track === undefined ? {} : { track: resolution.track }),
          ...(resolution.cutoffScore === undefined ? {} : { cutoffScore: resolution.cutoffScore }),
          reason: resolution.reason,
        }),
      );

      const sourceEventOffsets = [resolutionOffset];
      if (resolution.status === 'admitted') {
        const agent = input.projection.agents[resolution.agentId as AgentId];
        const promotionOffset = input.events.length;
        input.events.push(
          makeEvent(input.input, promotionOffset, 'EducationLevelChanged', {
            agentId: resolution.agentId as AgentId,
            previousLevel:
              agent?.educationLevel ?? ((resolution.targetLevel - 1) as EducationLevel),
            nextLevel: resolution.targetLevel,
            ...(resolution.track === undefined ? {} : { track: resolution.track }),
            reason: `education-exam-admission:cycle-${cycleNumber}`,
          }),
        );
        sourceEventOffsets.push(promotionOffset);
      }

      input.events.push(
        makeMemoryEvent(input.input, input.events.length, {
          agentId: resolution.agentId as AgentId,
          summary:
            resolution.status === 'admitted'
              ? `Education exam cycle ${cycleNumber} admitted you into level ${resolution.targetLevel}${resolution.track === undefined ? '' : ` (${resolution.track} track)`}.`
              : `Education exam cycle ${cycleNumber} rejected your level-${resolution.targetLevel} application: ${resolution.reason}.`,
          status: resolution.status === 'admitted' ? 'succeeded' : 'failed',
          sourceEventOffsets,
          tags: [
            'education-exam-cycle',
            `education-exam-cycle:${cycleNumber}`,
            `exam-target:${resolution.targetLevel}`,
            resolution.status,
          ],
          consolidationHint:
            resolution.status === 'admitted'
              ? {
                  kind: 'habit',
                  patternKey: `education-exam-admitted:${resolution.targetLevel}`,
                  statement: `Passed the level-${resolution.targetLevel} education exam.`,
                }
              : {
                  kind: 'caution',
                  patternKey: `education-exam-rejected:${resolution.targetLevel}:${resolution.reason}`,
                  statement: `Level-${resolution.targetLevel} exam applications can fail because ${resolution.reason}; study more and try again.`,
                },
        }),
      );
    }

    input.events.push(
      makeEvent(input.input, input.events.length, 'EducationExamCycleCompleted', {
        cycleNumber,
        cycleStartedAt: cycleNumber * input.policy.examCycleDurationMs,
        cycleEndedAt: (cycleNumber + 1) * input.policy.examCycleDurationMs,
        policyVersion: input.policy.policyVersion,
        applicationCount: decision.resolutions.length,
        admittedCount: decision.resolutions.filter((resolution) => resolution.status === 'admitted')
          .length,
        rejectedCount: decision.resolutions.filter((resolution) => resolution.status === 'rejected')
          .length,
        applicationsByLevel: Object.fromEntries(
          decision.summaries.map((summary) => [summary.targetLevel, summary.applicationCount]),
        ),
        admittedByLevel: Object.fromEntries(
          decision.summaries.map((summary) => [summary.targetLevel, summary.admittedCount]),
        ),
        cutoffScoresByLevel: Object.fromEntries(
          decision.summaries
            .filter((summary) => summary.cutoffScore !== undefined)
            .map((summary) => [summary.targetLevel, summary.cutoffScore as number]),
        ),
      }),
    );
  }
}

function appendPhysiologyTimeEffect(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly physiologyByAgent: Map<AgentId, WorldAgentState['physiology']>;
  readonly agent: WorldAgentState;
  readonly reason: string;
  readonly nextPhysiology: WorldAgentState['physiology'];
  readonly elapsed?: Extract<WorldEvent, { type: 'PhysiologyChanged' }>['payload']['elapsed'];
}): void {
  const previousPhysiology = getCurrentPhysiology(input.physiologyByAgent, input.agent);
  if (isSamePhysiology(previousPhysiology, input.nextPhysiology)) {
    return;
  }

  input.events.push(
    makeEvent(input.input, input.events.length, 'PhysiologyChanged', {
      agentId: input.agent.agentId,
      previous: previousPhysiology,
      next: input.nextPhysiology,
      reason: input.reason,
      ...(input.elapsed ? { elapsed: input.elapsed } : {}),
    }),
  );
  input.physiologyByAgent.set(input.agent.agentId, input.nextPhysiology);
}

function getCurrentPhysiology(
  physiologyByAgent: ReadonlyMap<AgentId, WorldAgentState['physiology']>,
  agent: WorldAgentState,
): WorldAgentState['physiology'] {
  return physiologyByAgent.get(agent.agentId) ?? agent.physiology;
}

function getCurrentBalance(
  balanceByAgent: ReadonlyMap<AgentId, number>,
  agent: WorldAgentState,
): number {
  return balanceByAgent.get(agent.agentId) ?? agent.balance;
}

function isSamePhysiology(
  left: WorldAgentState['physiology'],
  right: WorldAgentState['physiology'],
): boolean {
  return (
    left.energy === right.energy && left.satiety === right.satiety && left.health === right.health
  );
}

function createSettlementIntervalsForCadences(input: {
  readonly previousSettledAt: number;
  readonly nextSettledAt: number;
  readonly cadencesMs: readonly number[];
}): readonly {
  readonly previousSimulationTime: number;
  readonly currentSimulationTime: number;
}[] {
  if (input.previousSettledAt > input.nextSettledAt) {
    throw new Error('agent time settlement cannot move backwards');
  }
  for (const cadenceMs of input.cadencesMs) {
    if (!Number.isFinite(cadenceMs) || cadenceMs <= 0) {
      throw new Error('agent time settlement cadence must be positive finite');
    }
  }
  const settlementTimes = new Set<number>([input.nextSettledAt]);
  for (const cadenceMs of input.cadencesMs) {
    for (
      let boundary = (Math.floor(input.previousSettledAt / cadenceMs) + 1) * cadenceMs;
      boundary <= input.nextSettledAt;
      boundary += cadenceMs
    ) {
      settlementTimes.add(boundary);
    }
  }
  const intervals: Array<{
    readonly previousSimulationTime: number;
    readonly currentSimulationTime: number;
  }> = [];
  let previousSimulationTime = input.previousSettledAt;
  for (const currentSimulationTime of [...settlementTimes].sort((left, right) => left - right)) {
    if (currentSimulationTime <= previousSimulationTime) {
      continue;
    }
    intervals.push({ previousSimulationTime, currentSimulationTime });
    previousSimulationTime = currentSimulationTime;
  }
  return intervals;
}

function isPolicySettlementDue(input: {
  readonly policyVersion: string | undefined;
  readonly legacyPolicyVersion: string | undefined;
  readonly settlementCadenceMs: number | undefined;
  readonly currentSimulationTime: number;
}): boolean {
  if (
    input.policyVersion === undefined ||
    (input.legacyPolicyVersion !== undefined && input.policyVersion === input.legacyPolicyVersion)
  ) {
    return true;
  }
  return (
    input.settlementCadenceMs !== undefined &&
    input.currentSimulationTime % input.settlementCadenceMs === 0
  );
}

function resolveCadenceElapsedMs(input: {
  readonly agent: WorldAgentState;
  readonly currentSimulationTime: number;
  readonly settlementCadenceMs: number;
}): number {
  return Math.max(
    0,
    input.currentSimulationTime -
      Math.max(
        resolveAgentAgeAnchorMs(input.agent),
        input.currentSimulationTime - input.settlementCadenceMs,
      ),
  );
}

/**
 * Stable per-agent settlement bucket (djb2). Deterministic across replays and
 * processes, independent of iteration order.
 */
function hashAgentSettlementBucket(agentId: AgentId): number {
  let hash = 5381;
  for (let index = 0; index < agentId.length; index += 1) {
    hash = ((hash << 5) + hash + agentId.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function createStochasticIllnessSeed(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly payload: { readonly deltaMs: number };
  readonly policyVersion?: string;
  readonly agentId: AgentId;
  readonly evaluatedAt?: number;
}): string {
  if (input.policyVersion === undefined) {
    return [
      'stochastic-illness',
      ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
      input.input.command.simulationId,
      input.input.command.id,
      input.input.projection.clock.now,
      input.payload.deltaMs,
      ...(input.evaluatedAt === undefined ? [] : [input.evaluatedAt]),
      input.agentId,
    ].join(':');
  }
  return [
    'stochastic-illness',
    ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
    input.input.command.simulationId,
    input.policyVersion,
    input.evaluatedAt,
    input.agentId,
  ].join(':');
}

function appendWeatherTransitionEvent(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  const policy = input.input.weather;
  if (policy === undefined) {
    return;
  }
  assertTownWeatherPolicy(policy);
  if (policy.policyVersion === 'town-weather-v1') {
    appendLegacyWeatherTransitionEvent(input, policy);
    return;
  }
  const boundaries = listTownWeatherTransitionBoundaries({
    transitionCadenceMs: policy.transitionCadenceMs,
    previousSimulationTime: input.input.projection.clock.now,
    nextSimulationTime: input.nextSimulationTime,
  });
  let current = input.input.projection.weather?.current ?? policy.initialWeather;
  for (const boundary of boundaries) {
    const next = sampleTownWeatherTransition({
      policy,
      current,
      rng: createSeededRandom(
        createWeatherTransitionSeed({ input: input.input, policy, boundary }),
      ),
    });
    if (next === current) {
      continue;
    }
    input.events.push(
      makeEvent(input.input, input.events.length, 'WeatherChanged', {
        policyVersion: policy.policyVersion,
        from: current,
        to: next,
        transitionedAt: boundary,
      }),
    );
    current = next;
  }
}

function appendLegacyWeatherTransitionEvent(
  input: {
    readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
    readonly events: WorldEvent[];
    readonly nextSimulationTime: number;
  },
  policy: TownWeatherPolicy,
): void {
  if (
    !isTownWeatherTransitionDue({
      transitionCadenceMs: policy.transitionCadenceMs,
      previousSimulationTime: input.input.projection.clock.now,
      nextSimulationTime: input.nextSimulationTime,
    })
  ) {
    return;
  }
  const current = input.input.projection.weather?.current ?? policy.initialWeather;
  const payload = assertAdvanceSimulationTimePayload(input.input.command.payload);
  const next = sampleTownWeatherTransition({
    policy,
    current,
    rng: createSeededRandom(
      [
        'town-weather',
        ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
        input.input.command.simulationId,
        input.input.command.id,
        input.input.projection.clock.now,
        payload.deltaMs,
      ].join(':'),
    ),
  });
  if (next === current) {
    return;
  }
  input.events.push(
    makeEvent(input.input, input.events.length, 'WeatherChanged', {
      policyVersion: policy.policyVersion,
      from: current,
      to: next,
      transitionedAt: input.nextSimulationTime,
    }),
  );
}

function createWeatherTransitionSeed(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly policy: TownWeatherPolicy;
  readonly boundary: number;
}): string {
  return [
    'town-weather',
    ...(input.input.randomSeed === undefined ? [] : [input.input.randomSeed]),
    input.input.command.simulationId,
    input.policy.policyVersion,
    input.boundary,
  ].join(':');
}

/**
 * Emits one TownDayPhaseChanged per phase start crossed by this advance,
 * never merging multiple crossed phases into one event (AGENTS.md §4: a
 * stateful cadence effect replays boundary by boundary). The phase timeline
 * is a pure function of the simulation clock and the calendar policy table —
 * no RNG, no carried state — so every partition advancing the same clock with
 * the same policy derives byte-identical events. That purity is what makes
 * the command-policy wiring (unlike authority-scoped weather) safe: identical
 * inputs force identical outputs everywhere, and replay re-derives the same
 * sequence. The previous phase is read off the same pure function, so the
 * projection calendar slice stays a read cache rather than a settlement input.
 */
function appendTownDayPhaseChangedEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly previousSimulationTime: number;
  readonly nextSimulationTime: number;
}): void {
  const policy = input.input.calendar;
  if (policy === undefined) {
    return;
  }
  assertValidTownCalendarPolicy(policy);
  let currentPhase = resolveTownDayPhase({
    atMs: input.previousSimulationTime,
    policy,
  }).phase;
  for (const start of listTownDayPhaseStarts({
    fromMs: input.previousSimulationTime,
    toMs: input.nextSimulationTime,
    policy,
  })) {
    if (start.phase === currentPhase) {
      continue;
    }
    input.events.push(
      makeEvent(input.input, input.events.length, 'TownDayPhaseChanged', {
        policyVersion: policy.policyVersion,
        dayIndex: start.dayIndex,
        previousPhase: currentPhase,
        phase: start.phase,
        startedAtMs: start.atMs,
        endsAtMs: start.phaseEndsAtMs,
      }),
    );
    currentPhase = start.phase;
  }
}

/** Open petitions that expired within this advance; no policy, no-op without the slice. */
function appendPetitionExpiryEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  const due = (input.input.projection.petitions ?? [])
    .filter(
      (petition) => petition.status === 'open' && petition.expiresAt <= input.nextSimulationTime,
    )
    .sort(
      (left, right) =>
        left.expiresAt - right.expiresAt || left.petitionId.localeCompare(right.petitionId),
    );
  for (const petition of due) {
    input.events.push(
      makeEvent(input.input, input.events.length, 'PetitionExpired', {
        petitionId: petition.petitionId,
        expiredAt: petition.expiresAt,
      }),
    );
  }
}

/** Expiry settlement during time advance (data-driven; no-op on legacy runs). */
function appendMatterExpiryEvents(input: {
  readonly input: Parameters<typeof handleAdvanceSimulationTimeCommand>[0];
  readonly events: WorldEvent[];
  readonly nextSimulationTime: number;
}): void {
  const due = Object.values(input.input.projection.socialMatters ?? {})
    .filter((matter) => matter.status !== 'closed' && matter.expiresAt <= input.nextSimulationTime)
    .sort(
      (left, right) =>
        left.expiresAt - right.expiresAt || left.matterId.localeCompare(right.matterId),
    );
  for (const matter of due) {
    if (isMatterExpiryWithoutBreach(matter.status)) {
      input.events.push(
        makeEvent(input.input, input.events.length, 'MatterClosed', {
          matterId: matter.matterId,
          closure: 'expired',
          closedAt: input.input.command.issuedAt,
        }),
      );
      continue;
    }
    // assigned/executing matters expired: the assignee defaulted — breach with
    // the canonical betrayal outcome.
    appendMatterClosureWithSocialOutcome({
      input: input.input,
      events: input.events,
      matter,
      closure: 'breached',
      signal: 'betrayal',
    });
  }
}

/** The cycle's capacity of each seated post capped by its vacant seats now. */
function withVacantSeats(
  w: WorldProjection,
  policy: RecruitmentCyclePolicy,
  applications: readonly { readonly occupationName: string }[],
): RecruitmentCyclePolicy {
  if (w.publicLabor?.configuration.occupationSeats === undefined) return policy;
  const capped: Record<string, number> = { ...policy.occupationCapacityOverrides };
  for (const occupation of new Set(applications.map((a) => a.occupationName))) {
    const vacant = publicPostVacancies(w, occupation);
    if (vacant === undefined) continue;
    const capacity =
      policy.occupationCapacityOverrides[occupation] ?? policy.defaultOccupationCapacity;
    capped[occupation] = Math.min(capacity, vacant);
  }
  return { ...policy, occupationCapacityOverrides: capped };
}
