import { assertPhysicalHousingTimeInterval } from '../physicalHousingRest';
import { residentialUpkeepAccountingTransaction } from '../accountingFacts';
import { publicHousingSource } from '../publicHousing';
import { publicEmploymentAtCycle, publicRecruitmentPolicy } from '@aivilization/society';
import {
  settlePublicLaborInterval,
  stopUnavailablePublicLabor,
  assertPublicLaborTimePolicy,
  publicPostVacancies,
} from '../publicLabor';
import { advanceClock, createSeededRandom } from '@aivilization/sim-core';
import { progressResidentStudyEvents, residentStudyPromotionEvents } from '../residentStudy';
import {
  progressResidentLaborEvents,
  resumedWorkEvents,
  stopUnavailableResidentLabor,
} from '../residentLabor';
import type { WorkProficiencyTerms } from '../gen2Terms';
import { factoryBatchesDoneEvents, factoryCompletionEvents } from '../industryFactory';
import { hasActiveFormalEmployment } from './enterprise';
import { makingEndsAt, makingsUnderWay, settledMakingEvents } from '../making';
import {
  assertResidentRestTimeCompatibility,
  splitRestIntervals,
  settleElapsedBodyInterval,
} from '../residentRestTime';
import {
  rebalanceMarketPoolLiquidity,
  type ExternalMarketLiquidityPolicy,
} from '@aivilization/economy';
import type { AgentId, CommandEnvelope } from '@aivilization/sim-core';
import { type EnterprisePolicy } from '@aivilization/enterprise';
import type { CreditPolicy } from '@aivilization/credit';
import type { UseSpaceConfig } from '@aivilization/industry';
import {
  activeFactorySessions,
  factoryStateOf,
  type IndustryFactoryPolicy,
} from '../industryFactoryModel';
import {
  assertValidStochasticIllnessPolicy,
  assertValidLandValuePolicy,
  assertValidTownCalendarPolicy,
  calculateCompletedRecruitmentCycleNumbers,
  evaluateEducationExamCycle,
  evaluateRegionalLandValue,
  evaluateResidentialUpkeep,
  evaluateResidentMood,
  effectiveDietTier,
  illnessRiskPercentForInterval,
  evaluateIllnessOnset,
  illnessHealthDecay,
  illnessRecoverAt,
  residentMoodTerms,
  listTownDayPhaseStarts,
  resolveTownDayPhase,
  SOCIAL_RELATION_DECAY_POLICY_VERSION,
  settlePublicBudget,
  resolveRecruitmentCycle,
  type EducationSystemPolicy,
  type EducationLevel,
  type LandValuePolicy,
  type LifestylePolicy,
  type RecruitmentCyclePolicy,
  type PublicBudgetPolicy,
  type ResidentialUpkeepPolicy,
  type ResidentialAssignmentPolicy,
  type SleepDeprivationHealthDecayPolicy,
  type StochasticIllnessPolicy,
  type ConsumptionPolicy,
  type TaxPolicy,
  type TownCalendarPolicy,
  type ResidentMoodPolicy,
  type ResidentMoodSocialInputs,
} from '@aivilization/society';
import { assertAdvanceSimulationTimePayload } from '../commands';
import type { WorldEvent } from '../events';
import {
  applyWorldEvent,
  resolveAgentResidenceLocationId,
  type WorldAgentState,
  type WorldProjection,
} from '../projection';
import {
  regionIdFromPoolKey,
  resolveAgentRegion,
  resolveMarketPoolKey,
  resolveRegionId,
} from '../regionalMarkets';
import { appendCompletedTravelArrivals } from './movement';
import { appendEnterpriseLifecycleEvents } from './enterpriseLifecycle';
import { appendCreditAccrualEvents } from './creditLifecycle';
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
  readonly stochasticIllness?: StochasticIllnessPolicy;
  /**
   * Optional town-calendar policy (town-calendar-v1). When present,
   * AdvanceSimulationTime emits one TownDayPhaseChanged per crossed phase
   * start (never merged across phases) and settles the passive physiological
   * decay per agent and interval. Omitted keeps the world calendar-free and
   * decay-free, byte-for-byte identical to legacy runs.
   */
  readonly calendar?: TownCalendarPolicy;
  readonly residentialUpkeep?: ResidentialUpkeepPolicy;
  readonly residentialAssignment?: ResidentialAssignmentPolicy;
  readonly landValue?: LandValuePolicy;
  readonly recruitmentCycle?: RecruitmentCyclePolicy;
  readonly consumption?: ConsumptionPolicy;
  readonly externalMarket?: ExternalMarketLiquidityPolicy;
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
  /** Industry S3: the use-space config and factory policy that advance line batch sessions. */
  readonly useSpace?: UseSpaceConfig;
  readonly industryFactory?: IndustryFactoryPolicy;
  readonly proficiency?: WorkProficiencyTerms;
  readonly nextSequence: number;
};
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
export function handleAdvanceSimulationTimeCommand(
  input: AdvanceSimulationTimeInput,
): WorldEvent[] {
  if (input.stochasticIllness !== undefined) {
    assertValidStochasticIllnessPolicy(input.stochasticIllness);
  }
  const payload = assertAdvanceSimulationTimePayload(input.command.payload);
  const previous = input.projection.clock;
  const next = advanceClock(previous, payload.deltaMs);
  assertPhysicalHousingTimeInterval(input.projection);
  const events: WorldEvent[] = [];
  events.push(
    makeEvent(input, events.length, 'SimulationTimeAdvanced', {
      previous: { ...previous },
      next: { ...next },
      deltaMs: payload.deltaMs,
      socialRelationDecayPolicyVersion: SOCIAL_RELATION_DECAY_POLICY_VERSION,
    }),
  );
  appendCompletedTravelArrivals({ input, events, nextSimulationTime: next.now });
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
  // Each budget boundary is settled in time order with the residents' cadences, so the budget sees
  // the treasury of that moment whatever the advance length.
  // Land value re-evaluation precedes upkeep settlement so the same tick's
  // housing charges price against the freshly updated index timeline.
  const landValue = appendRegionalLandValueEvents({
    input,
    events,
    previousSimulationTime: previous.now,
    nextSimulationTime: next.now,
  });
  // Fold every town-wide event emitted above before household settlement.
  // This is the in-command read model: dividends, enterprise closures, public
  // spending, arrivals, and other earlier facts must affect later charges,
  // credit collection, pensions, and subsidies exactly as replay order does.
  const preSettlementProjection = foldedProjection(input.projection, events);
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
      left.agentId < right.agentId ? -1 : left.agentId > right.agentId ? 1 : 0,
    );
  const physiologyByAgent = new Map<AgentId, WorldAgentState['physiology']>();
  const balanceByAgent = new Map<AgentId, number>();
  const arrearsByAgent = new Map<AgentId, number>();
  // resident-mood-v1: durable private state across the catch-up intervals of one advance, seeded
  // from the projection. The mood slice is absent in every town that did not enable the policy.
  const moodByAgent = new Map<AgentId, WorldMoodState>();
  if (input.projection.residentRest) assertResidentRestTimeCompatibility(input);
  assertPublicLaborTimePolicy(input.projection, input);
  const settlementCadencesMs =
    next.now === previous.now
      ? []
      : [
          ...(input.projection.publicLabor
            ? [
                input.projection.publicLabor.configuration.policy.cadenceMs,
                ...(input.recruitmentCycle ? [input.recruitmentCycle.cycleDurationMs] : []),
              ]
            : []),
          ...(input.projection.residentLabor
            ? [
                input.projection.residentLabor.configuration.policy.cadenceMs,
                ...(input.enterprise?.dividend ? [input.enterprise.dividend.paymentCadenceMs] : []),
              ]
            : []),
          ...(input.projection.residentStudy
            ? [input.projection.residentStudy.configuration.source.formalPromotionCadenceMs]
            : []),
          ...(input.projection.residentRest
            ? [input.projection.residentRest.policy.cadenceMs]
            : []),
          ...(input.mood === undefined ? [] : [residentMoodTerms(input.mood).checkCadenceMs]),
        ];
  const settlementIntervalsByAgent = new Map(
    allAgents.map((agent) => [
      agent.agentId,
      settlementCadencesMs.length === 0
        ? [{ previousSimulationTime: previous.now, currentSimulationTime: next.now }]
        : createSettlementIntervalsForCadences({
            previousSettledAt: previous.now,
            nextSettledAt: next.now,
            cadencesMs: settlementCadencesMs,
          }),
    ]),
  );
  if (input.projection.residentRest) {
    // Every resident's intervals are also cut at every job's boundaries. Only a boundary inside the
    // advance can cut one, and cutting twice at the same moment changes nothing.
    const workEndsByMaker = new Map<string, number[]>();
    for (const session of activeFactorySessions(factoryStateOf(input.projection)))
      if (session.endsAt > previous.now && session.endsAt < next.now) {
        const list = workEndsByMaker.get(session.workerId) ?? [];
        list.push(session.endsAt);
        workEndsByMaker.set(session.workerId, list);
      }
    for (const making of makingsUnderWay(input.projection)) {
      const end = makingEndsAt(making);
      if (end > previous.now && end < next.now) workEndsByMaker.set(making.actorId, [end]);
    }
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
      for (const boundary of workEndsByMaker.get(actorId) ?? [])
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
  let creditSettledAt = previous.now;
  const absentBorrowers = [
    ...new Set(
      Object.values(input.projection.bank?.loans ?? {})
        .filter((loan) => loan.status === 'active')
        .map((loan) => loan.borrowerAgentId),
    ),
  ]
    .filter((id) => input.projection.agents[id] !== undefined && !passive.has(id))
    .sort();
  for (const currentSettlementTime of settlementTimes) {
    settleBudgetThrough(currentSettlementTime);
    let eventStart = events.length;
    const agents = (endingAt.get(currentSettlementTime) ?? [])
      .filter((agent) => input.bodyDecayExemptAgentIds?.has(agent.agentId) !== true)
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

    if (input.residentialUpkeep !== undefined) {
      for (const agent of agents) {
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
            residentialTier: agent.residentialTier,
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

    // Credit daily accrual settles after household charges and safety nets so
    // auto-collection sees the agent's post-subsidy cash for the interval.
    if (input.credit !== undefined && creditBank !== undefined) {
      // A loan runs on for whoever is in another town: it is paid out of the purse they have here.
      const borrowers = [
        ...agents,
        ...absentBorrowers.map((id) => settlementProjection.agents[id]!),
      ];
      const settlingAgentStateById = new Map(borrowers.map((agent) => [agent.agentId, agent]));
      creditBank = appendCreditAccrualEvents({
        command: input.command,
        projection: input.projection,
        nextSequence: input.nextSequence,
        events,
        policy: input.credit,
        bank: creditBank,
        agents: borrowers,
        balanceOf: (agentId) => {
          const agentState = settlingAgentStateById.get(agentId);
          return agentState === undefined
            ? undefined
            : getCurrentBalance(balanceByAgent, agentState);
        },
        setBalance: (agentId, balance) => {
          balanceByAgent.set(agentId, balance);
        },
        intervalFor: (agent) =>
          passive.has(agent.agentId)
            ? currentInterval(agent)
            : {
                previousSimulationTime: creditSettledAt,
                currentSimulationTime: currentSettlementTime,
              },
      });
      creditSettledAt = currentSettlementTime;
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
        for (const due of [factoryCompletionEvents, factoryBatchesDoneEvents]) {
          const factoryEvents = due({
            projection: settlementProjection,
            at: currentSettlementTime,
            simulationId: input.command.simulationId,
            requestId: `${input.command.id}:factory:${currentSettlementTime}`,
            nextSequence: input.nextSequence + events.length,
          });
          events.push(...factoryEvents);
          fold(factoryEvents);
        }
        const resumed = resumedWorkEvents({
          projection: settlementProjection,
          at: currentSettlementTime,
          simulationId: input.command.simulationId,
          requestId: `${input.command.id}:resumed:${currentSettlementTime}`,
          nextSequence: input.nextSequence + events.length,
          policies: input,
        });
        events.push(...resumed);
        fold(resumed);
      }
      const madeEvents = settledMakingEvents({
        projection: settlementProjection,
        at: currentSettlementTime,
        simulationId: input.command.simulationId,
        requestId: `${input.command.id}:making:${currentSettlementTime}`,
        nextSequence: input.nextSequence + events.length,
      });
      events.push(...madeEvents);
      fold(madeEvents);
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
      if (events.length !== laborStart)
        for (const agent of agents)
          balanceByAgent.set(agent.agentId, settlementProjection.agents[agent.agentId]!.balance);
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

  settleBudgetThrough(next.now);

  if (input.educationSystem?.enabled === true) {
    appendEducationExamCycleEvents({
      input,
      projection: settlementProjection,
      events,
      previousSimulationTime: previous.now,
      nextSimulationTime: next.now,
      policy: input.educationSystem,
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
      const decision = rebalanceMarketPoolLiquidity({ pool, policy });
      if (decision.commodityReserveDelta === 0 && decision.currencyReserveDelta === 0) {
        continue;
      }
      input.events.push(
        makeEvent(input.input, input.events.length, 'ExternalMarketRebalanced', {
          policyVersion: policy.policyVersion,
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
      const evaluation = evaluateRegionalLandValue({
        previousIndex,
        inputs: {
          agentCount,
          marketLiquidity,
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
  // One pass over the rest sessions for the whole settlement instead of one
  // per resident (O(N²) per advance in a large town). Each resident's list keeps table order, so
  // the sums below add the same numbers in the same order.
  const sessionsOf = byActor(
    Object.values(input.projection.residentRest?.sessions ?? {}),
    (session) => session.actorId,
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
  const activity = projection.activityTimeByAgent[agentId];
  if (
    activity !== undefined &&
    activity.commandType === 'AgentWork' &&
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
    const eventInput = input.projection.publicLabor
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
    const employed = new Set(
      applications
        .map((application) => application.agentId)
        .filter((id) => hasActiveFormalEmployment(input.projection, id)),
    );
    const decision = resolveRecruitmentCycle({ applications, policy, employed });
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
  if (policy === undefined) return;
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
