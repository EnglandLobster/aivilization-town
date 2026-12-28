import { assertTownConsistency } from './townConsistency';
import {
  buildHouseholdMutualAidEvents,
  decideTownBankLoanRepay,
  decideTownBankMortgageBorrow,
  settleMortgages,
} from './mortgage';
import { settleFirmBankLoansNow } from './mortgage/firmLoans';
import { townBorrowingPaymentsEffects } from './publicBorrowingCadence';
import {
  expiredBankruptcyFirmIds,
  planExpiredBankruptcyLiquidation,
  planOpenFirmBankruptcy,
  planVoteFirmBankruptcyPlan,
} from './enterprise/bankruptcy';
import { isAttentionWake, isEventWake, messageWakeAt, residentBusyUntil } from './attention';
import { executeBodyTool } from './body/bodyTools';
import {
  enabledFeatureOperations,
  FEATURE_OPERATIONS,
  manifestEnabledFeatures,
} from './featureCommandTool';
import { isW2bFeatureOperation, runW2bFeatureOperation } from './w2bFeatureOperations';
import { inPeoplesWords } from './industry/goodNames';
import { isIndustryFeatureOperation, runIndustryFeatureOperation } from './industryOperations';
import { endLease, rentPlace } from './housing/renting';
import { END_A_LEASE, RENT_A_PLACE } from './housing/rentingCatalog';
import { isW3FeatureOperation, runW3FeatureOperation } from './w3FeatureOperations';
import {
  healthDeclinePerDay,
  type OutsideCandidate,
  mortalityDrawKills,
  mortalityHazardPerDay,
  residentAgeDays,
  residentDeathCause,
  type ResidentDeathCause,
} from '@aivilization/society';
import { BODY_TOOLS_BY_NAME } from './body/bodyCatalog';
import { capacityRefusal, hasMindToWake } from './lifeCourse/legalCapacity';
import { MIN_CALM_FREE_ACTIVITY_MS } from './roundSchedule';
import {
  careForWard,
  guardianOfWard,
  guardianshipEvent,
  wardsWithoutMind,
} from './household/wardCare';
import { supportForWard } from './household/wardSupport';
import { bodyEatForResident } from './body/bodySurvival';
import { bodySleepForResident } from './body/bodySleep';
import { AGREEMENT_TOOLS_BY_NAME } from './agreements/agreementCatalog';
import { HABIT_TOOLS_BY_NAME } from './routines/routineCatalog';
import { executeAgreementTool } from './agreements/agreementTools';
import { nextAgreementBoundary, settleAgreementsNow } from './agreements/agreementCadence';
import { referCase } from '@aivilization/agreements';
import { townLeasesWrittenOn, townShopGivenBack, townShopLet } from './housing/townLeases';
import { nextPassersByBoundary, passersByEffects } from './passersBy';
import {
  nextSettlementBoundary,
  roadLaid,
  settlementEffects,
  settlementTapEvent,
} from './settlement';
import { onlineSalesEffects } from './onlineTradeCadence';
import { nextSpoilageBoundary, spoilageEffects } from './perishables';
import { nextOutsideBoundary, outsideEffects, outsidePortOf } from './outside';
import { nextServiceBoundary, serviceCadenceEffects } from './serviceCadence';
import { depreciationEffects, nextDepreciationBoundary } from './equipment';
import { countyOpeningOfDefinition } from '@aivilization/content/countyTown2024G2';
import { WAGES_PAID, wagesPaidByOwner } from './enterprise/wagesPaid';
import { entrustedMove, firmOrdersOf, withGoodsBroughtHome } from './agreements/entrusted';
import { withJobsOver } from './agreements/jobsOver';
import { termsOverNow } from './agreements/termsOver';
import { effectsOfDeaths } from './deaths';
import { legalCapacityOf } from './lifeCourse/legalCapacity';
import { outsiderAnswerEffects, outsiderBrief, outsidersToday } from './newcomers/outsiders';
import { nextVotingCount, votingStandings } from './newcomers/votingStandings';
import { performAgreedAct } from './agreements/actPort';
import { mergeStepEffects, type SettlementPorts } from './agreements/settlement';
import { caseJudgeOf, dayLengthOf, personOfParty, sitsHere } from './agreements/agreementPolicy';
import { routeGen2Request } from './gen2/gen2Routing';
import { humanize, readableInputs } from './units/humanUnits';
import {
  residentFeaturePayload,
  residentMoneyArguments,
  residentMoneyView,
} from './units/residentMoney';
import { executeNearbyTool } from './nearby/nearbyTools';
import { residentRoles, roleHolders } from './standing/residentStanding';
import { featureGateOf, featureGroupOf } from './featureGroups';
import { chargeReplyWake, replyWakeSpeaker } from './interrupts/replyWake';
import { NEARBY_TOOLS_BY_NAME } from './nearby/nearbyCatalog';
import { runDueBody, suppressActivityCompletedWake } from './body/bodyExecutor';
import { reconcileStartedEffects } from './body/bodyContract';
import {
  isBatch4FeatureOperation,
  runBatch4FeatureOperation,
  type Batch4FeatureOperation,
  type FeatureOperationOutcome,
  envelopes,
} from './featureOperations';
import { openingAgeDays, pensionScheduleForTerms } from './lifeCourseRuntime';
import { createDefinitionPensionPort } from './visitors/pensionPort';
import { checkpointLifeCourse } from './lifeCourse/service';
import { lifeCourseV2PolicyOf } from './lifeCourse/policy';
import { birthResidentId, completeBirth } from '@aivilization/society';
import { pensionCohortFor } from '@aivilization/economy';
import { executeRoutineTool } from './routines/routineTools';
import { fireDueRoutines } from './routines/routineScheduler';
import { nextBodyBoundary } from './interrupts/checkpoints';
import {
  consumeDeliveredInterrupts,
  owedWake,
  withInterruptSignals,
} from './interrupts/interruptDelivery';
import { InterruptDueIndexes } from './interrupts/dueIndexes';
import { ResidentDueIndex } from './scaleEngine/residentDue';
import { withEngineV3, type ScaleEngineV3Switches } from './scaleEngine/policy';
import type { InterruptClock } from './interrupts/interruptTypes';
import { executeHousingOccupancyTool } from './housingOccupancyTools';
import {
  commerceFreedomStateOf,
  applyWorldEvent,
  prepareResidentDeath,
  heirsOfTitles,
  prepareResidentEstateSettlement,
  residentsDueToDie,
  transferScheduleProjectionOf,
  handleLowCashReminderScanCommand,
  handleCharterIssueGrantCommand,
  readAgentLaborCapacity,
  residentCommerceEvent,
  planPensionTransfer,
  readInterTownTradeState,
} from '@aivilization/world';
import { decideInformationCommand } from '@aivilization/information';
import { mergeEffectsInOrder } from './mergeEffects';
import { assertCapabilityEffects, validateCapabilityBoundaries } from './capabilityBoundaries';
import { experiencePeople } from './experiencePeople';
import type {
  TownDefinition,
  WorldCommandPolicies,
  WorldEvent,
  WorldProjection,
} from '@aivilization/world';
import {
  livesHere,
  planDefinitionTransferEvents,
  withOverlayDrafts,
  withPreciseBatchNarrowing,
} from '@aivilization/world';
import {
  createEventEnvelope,
  createSeededRandom,
  type CivEnvelope,
  refusal,
  recordedRefusal,
  type RefusalReason,
  refusalCodeOf,
  type StatedRefusal,
  refusalLine,
  reasonOfError,
} from '@aivilization/sim-core';
import type { OpenSocietyW1State } from './types';
import { executeCommerceTool } from './commerceTools';
import { executeReviewTool, REVIEW_TOOLS_BY_NAME_V1 } from './reviews/reviewTools';
import { executeLogisticsTool } from './logisticsTools';
import {
  validateOpenToolArguments,
  type OpenToolRequest,
  type OpenToolResult,
} from '@aivilization/agent-runtime';
import { validInformationId } from '@aivilization/information';
import { syncEnterpriseCounterShelvesNow } from './enterprise/restockCadence';
import {
  isTownTool,
  runTownTool,
  type AiNativeHooks,
  type ToolContext,
  type TownToolName,
} from './aiNative';
import type { QueryContext } from './aiNative/queryContext';
import { restockHint } from './aiNative/restockHint';
import { canContributeEnterpriseInventory } from './aiNative/executors/shared';
import { buildPostRulingEnforcementEffects } from './justiceCredit';
import { executeGroupTool } from './communicationTools';
import { CITY_CHANNELS_VERSION, CITY_SERVICES_AUTHOR } from '@aivilization/content';
import { prepareCityChannelInstallation } from './cityChannels';
import { OPEN_SOCIETY_TOOLS, OPEN_SOCIETY_TOOLS_BY_NAME } from './catalog';
import { withFilled, withMechanicalArguments } from './mechanicalArguments';
import { buildOpenResidentContext } from './context';
import {
  lifeSpineSourceEventsOfCommit,
  projectLifeSpine,
  type LifeSpineMilestone,
  type LifeSpineSourceEvent,
} from './lifeSpine';
import { executeInformationTool, type ToolExecution } from './informationTools';
import { digest, OpenSocietyJournal, type OpenSocietyJournalStorage } from './journal';
import { openWorldPolicies, serializableWorldPolicy } from './manifest';
import { verifiedTownDefinition } from './townDefinition';
import { checkHighRiskAction, largePaymentThreshold } from './ledger/highRiskAction';
import { HIGH_RISK_ACTION_CHECK_VERSION, type HighRiskActionCheck } from '@aivilization/memory';
import { executeScheduleTool } from './scheduleTools';
import type { HouseholdEvent } from './household/householdTypes';
import { householdCareReasons } from './household/householdSignals';
import { applyOpenSocietyEffects } from './state';
import { advanceW3Cadences } from './w3Cadences';
import { advanceDomainCadences, advanceEnterpriseRestockCadences } from './cadences/registry';
import { advanceEnterpriseOrgCadences, buildDelegatedActionEvent } from './enterpriseOrg';
import {
  ENTERPRISE_OPERATING_POLICY_VERSION,
  enterpriseMayOperate,
  isDelegatedManager,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
} from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import {
  handleSetEnterpriseOperatingPolicyCommand,
  nextSiteDone,
  planEnterpriseMove,
} from '@aivilization/world';
import { aiErr, aiOk, type AiToolResult, centsToYuan, explained, residentNameOf } from './aiNative';
import { soloSpendingProblem } from './enterprise/soloLimit';
import { insidersText, planPublicInfraUpgrade, worksBoughtAgain } from './publicInfra';
import { superiorAdvanceEffects } from './fiscal/superiorAdvance';
import { purseAfter, purseLasts } from './fiscal/publicPurse';
import { courtSaleEffects, courtSaleOfCase } from './mortgage/courtSale';
import {
  planBookCustomVenue,
  planBuyVenueTicket,
  planCloseCustomVenue,
  planBuyBundle,
  planBuyPrepaidCard,
  planOpenCustomVenue,
  planOfferingChange,
  planPublishBundle,
  planRedeemPrepaidCard,
  planRefundPrepaidCard,
} from './marketReputation';
import {
  isRegisteredFeatureOperation,
  runRegisteredFeatureOperation,
} from './featureOperations/registry';
import { receiveFederationEnvelope } from './federation/receive';
import { outboxOfCommits, type OutboxEntry } from './federation/outbox';
import { applyTimeStep, compactPassiveTime } from './timeSettlement';
import { dispatchOpenWorldCommand, executeOpenWorldTool, worldExperiences } from './worldTools';
import { ToolRefusal } from './arguments';
import { settleMoodAfterAdvance } from './mood/moodHook';
import type {
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentExperience,
  ResidentIdentity,
  ResidentRuntimeState,
  ResidentTurn,
} from './types';
import { lastFinishedTurn, unreadSince } from './residentTurns';
import { firstDeathInstant } from './deathInstant';
import { RESIDENT_DEATH_HEALTH_TOLERANCE } from '@aivilization/society';
import { executePublicGovernanceTool } from './publicGovernanceTools';
import { appointPublicOffice, nextPublicOfficesBoundary } from '@aivilization/governance';
import {
  publicOfficesSettledEvent,
  publicOfficeNoticesDueEvents,
  publicTermsCatalogsOf,
} from '@aivilization/world';
import {
  nextPublicReliefBoundary,
  publicReliefSettledEvent,
  type LaidRoad,
} from '@aivilization/world';
import { BUILDERS_PARTY } from '@aivilization/world';
import { propertyName } from './housing/homeNames';
import { homeToLet } from './housing/ordinaryHomes';
import { explainRefusal } from './aiNative/refusals';
import { publicOfficeAppointedEvent } from '@aivilization/world';
import { pickAppointee, recalledFrom } from './gen2/townVoice';
import { residentIdentity } from './residentIdentity';
import {
  nextOrderConfirmationBoundary,
  residentOrdersAutoConfirmedEvent,
} from '@aivilization/world';
import {
  freightArrivedEvents,
  nextFreightArrival,
  nextOnlineSaleBoundary,
  nextTrafficBoundary,
  planLandPrices,
  planTrafficHour,
} from '@aivilization/world';
import { shelvedOnArrival } from './enterprise/restockCadence';
import { placeNameOf, formatTownTime } from './aiNative/selfHeal';
import { moodSocialByAgent } from './gen2/moodSocial';
import { buildTownStatsBulletin, formatTownStatsNotice } from './gen2/townStats';

/**
 * The first source of the record a resident's own call leaves in their memories, when the call is
 * neither a world command, a message, nor a read of originals (those records are sourced from what
 * they produced or read). A driver that generated the request ID derives the same source to
 * recognise the record of a call whose result it already holds.
 */
export function toolCallRecordSource(actorId: string, requestId: string): string {
  return `tool-${digest([actorId, requestId])}`;
}

/** Whether a commit changes domain/world state (as opposed to only turn/experience bookkeeping). */
function domainChanged(effects: OpenSocietyEffects): boolean {
  return Boolean(
    effects.worldEvents?.length ||
    effects.residents?.length ||
    effects.reminders?.length ||
    effects.informationEvents?.length ||
    effects.groupEvents?.length ||
    effects.cognitiveEvents?.length ||
    effects.reviewEvents?.length ||
    effects.arrivals?.length ||
    effects.placeReads?.length ||
    effects.inPersonStatements?.length ||
    effects.householdEvents?.length ||
    effects.cityChannels !== undefined ||
    effects.townStatsBulletin !== undefined ||
    effects.effectOrder !== undefined,
  );
}

export type SpontaneousRecallOverride = boolean | { readonly variant?: 'facts' | 'thought' };

/** Replay/counterfactual overrides for the phase-1 split memory switches. */
export type MemoryArchitectureOverride = {
  /** `resident-experience-graph`: graph + extended active recall fields (default unchanged). */
  readonly experienceGraph?: boolean;
  /** `resident-spontaneous-recall`: L1/L2 natural-wake surfacing; requires the graph switch. */
  readonly spontaneousRecall?: SpontaneousRecallOverride;
};

function applySplitRecallOverrides(
  manifest: OpenSocietyManifest,
  override: MemoryArchitectureOverride,
): OpenSocietyManifest {
  const graphChoice = override.experienceGraph;
  const spontChoice = override.spontaneousRecall;
  if (graphChoice === undefined && spontChoice === undefined) return manifest;
  const gen2 = manifest.townDefinition?.gen2;
  const currentGraph = gen2?.experienceGraph !== undefined;
  const currentSpont = gen2?.spontaneousRecall !== undefined;
  const graphOn = graphChoice === undefined ? currentGraph : graphChoice;
  const spontRequestedOn =
    typeof spontChoice === 'object' && spontChoice !== null ? true : spontChoice;
  if (spontRequestedOn === true && !graphOn)
    throw new Error('spontaneous-recall-needs-experience-graph');
  const spontOn = spontRequestedOn === undefined ? currentSpont : spontRequestedOn;
  const variant =
    typeof spontChoice === 'object' && spontChoice !== null ? spontChoice.variant : undefined;
  const wantGraphClause = graphOn;
  const wantSpontClause = graphOn && spontOn;
  const currentSpontClause = gen2?.spontaneousRecall;
  const preservedVariant =
    variant ??
    (currentSpontClause?.version === 'resident-spontaneous-recall-v1'
      ? currentSpontClause.variant
      : undefined);
  const graphClauseOk = gen2?.experienceGraph !== undefined;
  const spontClauseOk =
    currentSpontClause !== undefined && currentSpontClause.variant === preservedVariant;
  const needsClauseChanges =
    (!wantGraphClause && gen2?.experienceGraph !== undefined) ||
    (wantGraphClause && !graphClauseOk) ||
    (!wantSpontClause && currentSpontClause !== undefined) ||
    (wantSpontClause && !spontClauseOk);
  if (!needsClauseChanges) return manifest;
  if ((wantGraphClause || wantSpontClause) && manifest.townDefinition?.gen2 === undefined)
    throw new Error('experience-graph-override-needs-gen2-definition');
  if ((wantGraphClause || wantSpontClause) && manifest.townDefinition?.gen2?.memory === undefined)
    throw new Error('experience-graph-override-needs-resident-memory-v2');
  const townDefinition =
    manifest.townDefinition === undefined
      ? undefined
      : (() => {
          const baseGen2 = manifest.townDefinition.gen2;
          if (baseGen2 === undefined) return manifest.townDefinition;
          const nextGen2 = { ...baseGen2 };
          if (!wantGraphClause) delete nextGen2.experienceGraph;
          else if (nextGen2.experienceGraph === undefined)
            nextGen2.experienceGraph = { version: 'resident-experience-graph-v1' };
          if (!wantSpontClause) delete nextGen2.spontaneousRecall;
          else {
            nextGen2.spontaneousRecall = {
              version: 'resident-spontaneous-recall-v1',
              ...(preservedVariant === undefined ? {} : { variant: preservedVariant }),
            };
          }
          return { ...manifest.townDefinition, gen2: nextGen2 };
        })();
  const rest = { ...manifest };
  delete rest.townDefinition;
  return {
    ...rest,
    ...(townDefinition === undefined ? {} : { townDefinition }),
  };
}

/**
 * Memory replay/counterfactual hook: weave `resident-experience-graph` /
 * `resident-spontaneous-recall` into an in-memory effective manifest without rewriting the archive
 * manifest. The journal keeps its original manifest bytes and hash chain; the runtime/context/wake
 * see the woven features. Fails closed when the town has no gen2 definition to carry the clause
 * or when spontaneous recall is requested without the experience graph.
 */
export function effectiveManifestWithOverrides(
  manifest: OpenSocietyManifest,
  override: MemoryArchitectureOverride | undefined,
): OpenSocietyManifest {
  if (override === undefined) return manifest;
  return applySplitRecallOverrides(manifest, override);
}

/** A refusal as a tool result says it. */
const refusedResult = (
  refused: RefusalReason,
): { readonly error: string; readonly refusal?: StatedRefusal } => {
  const { reason: error, refusal: stated } = recordedRefusal(refused);
  return { error, ...(stated === undefined ? {} : { refusal: stated }) };
};

/** What the shop does by itself from now on to stay stocked. */
function restockText(
  { autoRestock, buyFrom }: Pick<EnterpriseOperatingPolicy, 'autoRestock' | 'buyFrom'>,
  hasNeighbours: boolean,
): string {
  if (!autoRestock) return '自动补货关';
  const outside = hasNeighbours ? '邻镇和口岸' : '口岸';
  const from = {
    cheapest: `本镇柜台、${outside}里谁到手便宜向谁买`,
    'town-first': `先买本镇柜台上的，不够再向${outside}${hasNeighbours ? '里到手便宜的' : ''}买`,
    'port-only': '只向口岸买',
  }[buyFrom];
  return `自动补货开：每 6 小时补到常备量，${from}`;
}

export class OpenSocietyRuntime {
  readonly journal: OpenSocietyJournal;
  /** What this town is, resolved and verified once on open. */
  readonly townDefinition: TownDefinition;
  /** A reopened town drains prepared body work once, before it admits time or a new command. */
  private bodyRecoveryPending = true;
  /** The wake guardrail (default 40) shared by every wake class, resident and town side. */
  private readonly wakeStepGuardrail: number;
  /** The latest day the children's keep was settled (the journal guards a restart). */
  private wardSupportDay = -1;
  private recoveringBody = false;
  /** scale-engine-v3 E6: the interrupt due indexes of this town, when the switch is on. */
  private readonly dueIndexes: InterruptDueIndexes | undefined;
  /** scale-engine-v3 E6: the residents with an active body intent or plan. */
  private readonly residentDue: ResidentDueIndex | undefined;
  /** scale-engine-v3: the entry point whose engine scope is in force (a command, an advance). */
  private engineScope: 'invoke' | 'advance' | undefined;
  private inEngine<T>(scope: 'invoke' | 'advance', engine: ScaleEngineV3Switches, run: () => T): T {
    const outer = this.engineScope;
    this.engineScope = scope;
    try {
      return withEngineV3(engine, run);
    } finally {
      this.engineScope = outer;
    }
  }
  /** What lives are told from, read from the journal once, as it grows. */
  private readonly lifeSpine = { commits: 0, nextSeq: 1, events: [] as LifeSpineSourceEvent[] };
  private lifeSpineSources(): readonly LifeSpineSourceEvent[] {
    const read = this.lifeSpine;
    const count = this.journal.commitCount;
    for (let start = read.commits + 1; start <= count; start += 512)
      for (const commit of this.journal.readCommits(start, 512)) {
        const { events, nextSeq } = lifeSpineSourceEventsOfCommit(commit, read.nextSeq);
        read.events.push(...events);
        read.nextSeq = nextSeq;
      }
    read.commits = count;
    return read.events;
  }
  private lifeSpineFor(actorId: string): readonly LifeSpineMilestone[] | undefined {
    return projectLifeSpine({
      actorId,
      events: this.lifeSpineSources(),
      now: this.state.world.clock.now,
    });
  }
  private toolContext(actorId: string, requestId: string, hooks: AiNativeHooks): ToolContext {
    return {
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      actorId,
      requestId,
      hooks,
    };
  }
  private queryContext(actorId: string): QueryContext {
    return {
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      actorId,
    };
  }
  private aiNativeHooks(): AiNativeHooks {
    return {
      onChangeOffering: ({ actorId, id, unitPrice, requestId }) => {
        const planned = planOfferingChange({
          state: this.state,
          manifest: this.manifest,
          actorId,
          id,
          ...(unitPrice === undefined ? {} : { unitPrice }),
          requestId,
        });
        if (planned === undefined) return undefined;
        const { event, label } = planned;
        this.systemCommit(actorId, requestId, 'offering.change', { worldEvents: [event] }, { id });
        return aiOk({ id }, [
          unitPrice === undefined
            ? `「${label}」（${id}）撤下了，不再卖；已经付过钱的次卡照用`
            : `「${label}」（${id}）改价为 ${centsToYuan(unitPrice)} 元`,
        ]);
      },
      onMoveGoods: ({ actorId, requestId, goods, said }) => {
        const effects = entrustedMove(
          { state: this.state, manifest: this.manifest },
          requestId,
          goods,
        );
        this.systemCommit(actorId, requestId, 'goods.moved', effects, { ...goods });
        return aiOk({ commodity: goods.commodity, quantity: goods.quantity }, [said]);
      },
      onContributeEnterpriseInventory: ({
        actorId,
        enterpriseId,
        commodity,
        quantity,
        note,
        requestId,
      }) => {
        const state = this.state;
        const ent = state.world.enterprises[enterpriseId];
        if (ent === undefined || ent.status !== 'active') {
          return aiErr(
            'enterprise-not-operational',
            `企业「${enterpriseId}」不存在或已停业，无法补入物资。`,
            '请先调用 query_table(topic="business", scope="mine") 核对企业 ID。',
          );
        }
        if (!canContributeEnterpriseInventory(state.world, ent, actorId)) {
          return aiErr(
            'sole-owner-required',
            `仅企业主、授权管事、在职员工或到场供货方可将随身物资直接划入「${ent.name}」店仓。`,
            ent.placeId === undefined
              ? '想帮忙就直接和老板商量。'
              : `要给店里送货，先到店：go_to(destination="${ent.placeId}")。`,
          );
        }
        const me = state.world.agents[actorId];
        const available = me?.inventory[commodity] ?? 0;
        if (available < quantity) {
          return aiErr(
            'goods-short',
            `你随身「${commodity}」不足（需要 ${quantity}，当前仅 ${available}）。`,
            enterpriseMayOperate(ent, actorId, 'trade')
              ? `不用经你手，直接给店里进货：${restockHint(this.queryContext(actorId), ent, commodity, quantity)}。`
              : '你手里有多少就先送多少。',
          );
        }
        const ev = createEventEnvelope({
          id: `${requestId}:owner-inventory-in`,
          simulationId: this.manifest.simulationId,
          type: 'ResidentCommerceCommitted',
          sequence: state.worldSequence + 1,
          occurredAt: state.world.clock.now,
          payload: {
            policyVersion: 'resident-commerce-v1' as const,
            actorId,
            events: [],
            transactions: [],
            stockTransfers: [
              {
                from: actorId,
                to: enterpriseId,
                toKind: 'enterprise' as const,
                commodity,
                quantity,
              },
            ],
          },
        });
        this.systemCommit(
          actorId,
          requestId,
          'pay.contribute_inventory',
          { worldEvents: [ev] },
          { enterpriseId, commodity, quantity, ...(note === undefined ? {} : { note }) },
        );
        return aiOk(
          {
            enterpriseId,
            enterpriseName: ent.name,
            commodity,
            quantity,
            personalRemaining: available - quantity,
            enterpriseStockAfter: (ent.inventory[commodity] ?? 0) + quantity,
          },
          [
            `已将随身 ${commodity} ×${quantity} 补入自家「${ent.name}」店仓（个人余 ${available - quantity}，店仓现 ${(ent.inventory[commodity] ?? 0) + quantity}）`,
          ],
        );
      },
      onPayWagesOwed: ({ actorId, requestId, ...wages }) => {
        try {
          const effects = wagesPaidByOwner({
            ...wages,
            ownerId: actorId,
            state: this.state,
            manifest: this.manifest,
            policies: this.policies(),
            requestId,
          });
          this.systemCommit(actorId, requestId, WAGES_PAID, effects, wages);
          return aiOk({ enterpriseId: wages.enterpriseId });
        } catch (error) {
          if (error instanceof ToolRefusal) return explained(error.refused, this.dayLengthMs());
          throw error;
        }
      },
      onOrdinaryHome: ({ refuse, ...asked }) => {
        const { requestId } = asked;
        const home = homeToLet({ ...asked, state: this.state, manifest: this.manifest });
        const refused = home === undefined ? undefined : refuse(home);
        if (refused !== undefined) return { refused };
        if (home?.event !== undefined)
          this.systemCommit(
            'system',
            requestId,
            'system.ordinary-home',
            { worldEvents: [home.event] },
            { placeId: home.placeId },
          );
        return home === undefined ? undefined : { placeId: home.placeId, state: this.state };
      },
      onBuildersSign: ({ agreementId, requestId }) => {
        try {
          const { effects, data } = executeAgreementTool({
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition!,
            actorId: BUILDERS_PARTY,
            name: 'agreements.respond',
            args: { ref: agreementId, answer: 'accept' },
            requestId,
            ports: this.agreementPorts(),
          });
          this.systemCommit('system', requestId, 'agreements.respond', effects, data);
          return aiOk({ agreementId });
        } catch (error) {
          if (error instanceof ToolRefusal) return explained(error.refused, this.dayLengthMs());
          throw error;
        }
      },
      onMoveEnterprise: ({ actorId, enterpriseId, placeId, requestId }) => {
        const { shopfronts } = this.policies();
        const plan = planEnterpriseMove({
          projection: this.state.world,
          ...(shopfronts === undefined ? {} : { shopfronts }),
          enterpriseId,
          actorId,
          placeId,
        });
        if (!plan.accepted) return explained(plan.reason, this.dayLengthMs());
        const at = { manifest: this.manifest, requestId, enterpriseId };
        let state = this.state;
        let effects: OpenSocietyEffects = {};
        const add = (step: OpenSocietyEffects | undefined) => {
          if (step === undefined) return;
          effects = mergeStepEffects(effects, step);
          state = applyOpenSocietyEffects(state, step);
        };
        // Out of the shop it had of the town, into the new place, on its terms.
        add(townShopGivenBack({ ...at, state }));
        add({
          worldEvents: envelopes({ ...at, state, requestId: `${requestId}:move` }, plan.facts),
        });
        if (plan.shop !== undefined)
          add(townShopLet({ ...at, state, requestId: `${requestId}:let`, shop: plan.shop }));
        this.systemCommit(actorId, requestId, 'business.move', effects, { placeId });
        const { name } = state.world.enterprises[enterpriseId]!;
        const rent =
          plan.shop === undefined
            ? ''
            : `，向镇上租的，每月 ${centsToYuan(plan.shop.rentCents)} 元，已付第一个月，以后每 30 天从店里账上付一次`;
        return aiOk({ enterpriseId, placeId }, [
          `「${name}」搬到 ${state.world.locations[placeId]?.name ?? placeId}（${placeId}）${rent}；货和柜台一起过去`,
        ]);
      },
      onGiveBackTownShop: ({ actorId, enterpriseId, placeId, requestId }) => {
        const effects = townShopGivenBack({
          state: this.state,
          manifest: this.manifest,
          requestId,
          enterpriseId,
          placeId,
        });
        if (effects === undefined)
          return explained(refusal('rent:no-lease-between-you'), this.dayLengthMs());
        this.systemCommit(actorId, requestId, 'business.shop-given-back', effects, { placeId });
        return aiOk({ enterpriseId, placeId });
      },
      onSetEnterprisePolicy: ({ actorId, enterpriseId, change, requestId }) => {
        const state = this.state;
        const firm = state.world.enterprises[enterpriseId];
        const current = firm?.operatingPolicy;
        const actingAsDelegated = firm !== undefined && isDelegatedManager(firm, actorId);
        const removed = new Set(change.removeSkus);
        const skus: Record<string, EnterpriseSkuPolicy> = Object.fromEntries(
          Object.entries(current?.skus ?? {}).filter(([commodity]) => !removed.has(commodity)),
        );
        for (const { commodity, ...terms } of change.skus ?? []) {
          const sku: EnterpriseSkuPolicy = {
            ...skus[commodity],
            commodity,
            ...Object.fromEntries(Object.entries(terms).filter(([, term]) => term !== undefined)),
          };
          // Whoever asks for more on the counter than they keep in all keeps that much.
          const kept =
            terms.targetStock === undefined && sku.targetStock !== undefined
              ? Math.max(sku.targetStock, terms.targetShelf ?? 0)
              : sku.targetStock;
          skus[commodity] = kept === undefined ? sku : { ...sku, targetStock: kept };
        }
        const managerIds = change.managerIds?.map((id) => asAgentId(id)) ?? current?.managerIds;
        const pieceBonusPerBatchCents =
          change.pieceBonusPerBatchCents ?? current?.pieceBonusPerBatchCents;
        const policy: EnterpriseOperatingPolicy = {
          version: ENTERPRISE_OPERATING_POLICY_VERSION,
          updatedAt: state.world.clock.now,
          updatedBy: asAgentId(actorId),
          cashReserveCents: change.cashReserveCents ?? current?.cashReserveCents ?? 0,
          autoRestock: change.autoRestock ?? current?.autoRestock ?? true,
          buyFrom: change.buyFrom ?? current?.buyFrom ?? 'town-first',
          skus,
          ...(managerIds === undefined || managerIds.length === 0 ? {} : { managerIds }),
          ...(pieceBonusPerBatchCents === undefined || pieceBonusPerBatchCents === 0
            ? {}
            : { pieceBonusPerBatchCents }),
        };
        const handled = handleSetEnterpriseOperatingPolicyCommand({
          projection: state.world,
          enterpriseId,
          actorId,
          policy,
          simulationId: this.manifest.simulationId,
          requestId,
          nextSequence: state.worldSequence + 1,
          at: state.world.clock.now,
        });
        if (!handled.accepted) {
          return explained(handled.reason, this.dayLengthMs());
        }
        const worldEvents: WorldEvent[] = [handled.event];
        let working = applyWorldEvent(state.world, handled.event);
        let nextSeq = state.worldSequence + 2;
        const activeOffers = Object.values(working.residentCommerce?.offers ?? {}).filter(
          (offer) =>
            offer.active &&
            offer.counter === true &&
            offer.sellerAccount?.kind === 'enterprise' &&
            offer.sellerAccount.id === enterpriseId,
        );
        for (const [skuIdx, offer] of activeOffers.entries()) {
          const nextPriceCents = handled.policy.skus[offer.commodity]?.retailPriceCents;
          if (nextPriceCents === undefined || nextPriceCents === offer.unitPrice) continue;
          const repriced = residentCommerceEvent({
            projection: working,
            actorId,
            command: {
              type: 'offers.reprice',
              id: offer.id,
              expectedRevision: offer.revision,
              unitPrice: nextPriceCents,
            },
            requestId: `${requestId}:reprice:${skuIdx}`,
            simulationId: this.manifest.simulationId,
            nextSequence: nextSeq,
          });
          if (repriced.accepted) {
            for (const ev of repriced.events) {
              worldEvents.push(ev);
              working = applyWorldEvent(working, ev);
              nextSeq += 1;
            }
          }
        }
        const shelfSynced = syncEnterpriseCounterShelvesNow({
          world: working,
          simulationId: this.manifest.simulationId,
          enterpriseId,
          skus: handled.policy.skus,
          at: working.clock.now,
          nextSequence: nextSeq,
          requestId,
        });
        for (const ev of shelfSynced.events) {
          worldEvents.push(ev);
        }
        working = shelfSynced.world;
        nextSeq = shelfSynced.nextSequence;
        let openedVenue:
          | {
              readonly venueId: string;
              readonly serviceLabel: string;
              readonly unitPriceYuan: number;
              readonly capacity: number;
              readonly premisesId: string;
            }
          | undefined;
        if (change.service !== undefined) {
          const venueRes = planOpenCustomVenue({
            state,
            manifest: this.manifest,
            workingWorld: working,
            actorId,
            enterpriseId,
            spec: change.service,
            requestId: `${requestId}:venue`,
            nextSequence: nextSeq,
          });
          if (venueRes.status !== 'accepted') {
            return explained(venueRes.reason, this.dayLengthMs());
          }
          for (const ev of venueRes.events) {
            worldEvents.push(ev);
            working = applyWorldEvent(working, ev);
            nextSeq += 1;
          }
          openedVenue = {
            venueId: venueRes.venue.venueId,
            serviceLabel: venueRes.venue.serviceLabel,
            unitPriceYuan: centsToYuan(venueRes.venue.unitPrice),
            capacity: venueRes.venue.capacity,
            premisesId: venueRes.venue.premisesId,
          };
        }
        if (actingAsDelegated) {
          const auditEv = buildDelegatedActionEvent({
            world: working,
            simulationId: this.manifest.simulationId,
            requestId,
            nextSequence: nextSeq,
            enterpriseId,
            actorId,
            action: 'set_policy',
            detail: `更新经营策略（自动补货：${handled.policy.autoRestock ? '开' : '关'}，SKU：${Object.keys(handled.policy.skus).join('、') || '无'}）`,
            at: working.clock.now,
          });
          worldEvents.push(auditEv);
          working = applyWorldEvent(working, auditEv);
          nextSeq += 1;
        }
        this.systemCommit(
          actorId,
          requestId,
          'business.set_policy',
          { worldEvents },
          {
            enterpriseId,
            policy: handled.policy,
            clampedSkus: handled.clampedSkus,
            ...(shelfSynced.shelved.length === 0 ? {} : { shelved: shelfSynced.shelved }),
            ...(openedVenue === undefined ? {} : { customVenue: openedVenue }),
          },
        );
        const entAfterPolicy = working.enterprises[enterpriseId];
        const activeRecipeForNote =
          entAfterPolicy?.productionRecipeId === undefined
            ? undefined
            : (this.policies().firmRecipes ?? []).find(
                (r) => r.id === entAfterPolicy.productionRecipeId,
              );
        const uncoveredShortInputs =
          !handled.policy.autoRestock || activeRecipeForNote === undefined
            ? []
            : Object.entries(activeRecipeForNote.inputs)
                .filter(
                  ([good, need]) =>
                    (entAfterPolicy?.inventory[good] ?? 0) < need &&
                    handled.policy.skus[good] === undefined,
                )
                .map(([good]) => good);
        const restockNote =
          uncoveredShortInputs.length === 0
            ? undefined
            : `自动补货只管你定了价的商品，不买生产原料；还缺 ${uncoveredShortInputs.join('、')}，给店里进货：${restockHint(this.queryContext(actorId), working.enterprises[enterpriseId]!, uncoveredShortInputs[0]!, 10)}`;
        const goods = Object.values(handled.policy.skus)
          .map(
            (sku) =>
              `${sku.commodity}${sku.retailPriceCents === undefined ? '' : ` ${centsToYuan(sku.retailPriceCents)} 元`}`,
          )
          .join('、');
        return aiOk(
          {
            enterpriseId,
            autoRestock: handled.policy.autoRestock,
            buyFrom: handled.policy.buyFrom,
            cashReserveYuan: centsToYuan(handled.policy.cashReserveCents),
            ...(openedVenue === undefined ? {} : { venueId: openedVenue.venueId }),
          },
          [
            `「${firm?.name ?? enterpriseId}」现在经营：${goods === '' ? '暂无商品' : goods}；${restockText(handled.policy, readInterTownTradeState(working) !== undefined)}`,
            ...(shelfSynced.shelved.length === 0
              ? []
              : [
                  `从库房上架：${shelfSynced.shelved.map((s) => `${s.commodity} ×${s.quantity}`).join('、')}`,
                ]),
            ...(openedVenue === undefined
              ? []
              : [
                  `开放到店服务「${openedVenue.serviceLabel}」：${openedVenue.unitPriceYuan} 元/次，${openedVenue.capacity} 个位子`,
                ]),
            ...(handled.clampedSkus.length > 0
              ? [`公用事业限价，价格已调到允许范围内：${handled.clampedSkus.join('、')}`]
              : []),
            ...(restockNote === undefined ? [] : [restockNote]),
          ],
        );
      },
      onBookCustomVenue: ({ actorId, venueId, stayMinutes, mode, requestId }) => {
        const state = this.state;
        const policies = this.policies();
        const res = planBookCustomVenue({
          state,
          manifest: this.manifest,
          actorId,
          venueId,
          ...(stayMinutes === undefined ? {} : { stayMinutes }),
          mode,
          requestId,
          ...(policies.mood?.version === undefined
            ? {}
            : { moodPolicyVersion: policies.mood.version }),
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'venue.book',
          { worldEvents: res.events },
          {
            venueId,
            seat: res.seat,
            ...(res.priceCents === undefined ? {} : { priceCents: res.priceCents }),
            recovery: res.recovery,
            mode,
          },
        );
        const { recovery, educationGain } = res;
        const gained = [
          ...(educationGain > 0 ? [`教育分 +${Math.round(educationGain * 100) / 100}`] : []),
          `精力 +${Math.round(recovery.fatigueRelief * 10) / 10}`,
          `心情 +${Math.round(recovery.moodDelta * 10) / 10}`,
        ].join('、');
        return aiOk({ venueId, seat: res.seat }, [
          `在「${res.venueLabel}」待 ${res.minutes} 分钟（座位 #${res.seat}，${
            res.priceCents === undefined
              ? '用掉先前付过钱的一次，没有再收'
              : `实付 ${centsToYuan(res.priceCents)} 元`
          }）：${gained}`,
        ]);
      },
      onBuyVenueTicket: ({ actorId, venueId, requestId }) => {
        const { state, manifest } = this;
        const res = planBuyVenueTicket({ state, manifest, actorId, venueId, requestId });
        if (res.status !== 'accepted') return explained(res.reason, this.dayLengthMs());
        this.systemCommit(
          actorId,
          requestId,
          'venue.ticket',
          { worldEvents: res.events },
          { venueId, priceCents: res.venue.unitPrice },
        );
        const { venue, placeId } = res;
        return aiOk({ venueId }, [
          `付了 ${centsToYuan(venue.unitPrice)} 元，留下一次「${venue.serviceLabel}」，还没有用：你或住在一起的家人到${placeNameOf(state, placeId)}（go_to(destination="${placeId}")），上课用 health_or_study(action="study", venue_id="${venueId}")，消遣用 sleep_or_rest(action="play", venue_id="${venueId}")，不再收钱`,
        ]);
      },
      onCloseCustomVenue: ({ actorId, venueId, requestId }) => {
        const { state, manifest } = this;
        const label = commerceFreedomStateOf(state.world)?.venues.venues[venueId]?.serviceLabel;
        const res = planCloseCustomVenue({ state, manifest, actorId, venueId, requestId });
        if (res.status !== 'accepted') return explained(res.reason, this.dayLengthMs());
        this.systemCommit(
          actorId,
          requestId,
          'venue.close',
          { worldEvents: res.events },
          { venueId },
        );
        return aiOk({ venueId }, [
          `撤下了「${label ?? venueId}」${res.refunded === 0 ? '' : `，${res.refunded} 份预付了没用的退了钱`}`,
        ]);
      },
      onPublishBundle: ({
        actorId,
        enterpriseId,
        bundleId,
        items,
        serviceText,
        priceCents,
        card,
        requestId,
      }) => {
        const state = this.state;
        const res = planPublishBundle({
          state,
          manifest: this.manifest,
          actorId,
          ...(enterpriseId === undefined ? {} : { enterpriseId }),
          ...(bundleId === undefined ? {} : { bundleId }),
          items,
          serviceText,
          priceCents,
          ...(card === undefined ? {} : { card }),
          requestId,
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'bundle.publish',
          { worldEvents: res.events },
          { bundleId: res.bundleId, priceCents, hasCard: card !== undefined },
        );
        return aiOk(
          {
            bundleId: res.bundleId,
            serviceText,
            items,
            priceYuan: centsToYuan(priceCents),
            ...(card === undefined
              ? {}
              : {
                  cardOffer: {
                    totalUses: card.totalUses,
                    priceYuan: centsToYuan(card.priceCents),
                    validityDays: card.validityDays,
                  },
                }),
          },
          [
            `已上架组合套餐「${serviceText}」（${centsToYuan(priceCents)} 元，编号 ${res.bundleId}）${card === undefined ? '' : `并开放 ${card.totalUses} 次预付卡（${centsToYuan(card.priceCents)} 元）`}`,
          ],
        );
      },
      onBuyBundle: ({ actorId, bundleId, quantity, requestId }) => {
        const state = this.state;
        const res = planBuyBundle({
          state,
          manifest: this.manifest,
          actorId,
          bundleId,
          quantity,
          requestId,
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'bundle.buy',
          { worldEvents: res.events },
          { bundleId, quantity },
        );
        return aiOk({ bundleId, quantity }, [`已购买套餐 ${bundleId} ×${quantity}`]);
      },
      onBuyPrepaidCard: ({ actorId, bundleId, requestId }) => {
        const state = this.state;
        const res = planBuyPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          bundleId,
          requestId,
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'card.buy',
          { worldEvents: res.events },
          { bundleId, cardId: res.cardId },
        );
        return aiOk({ cardId: res.cardId, bundleId }, [
          `已购买预付次卡 ${res.cardId}（套餐 ${bundleId}）`,
        ]);
      },
      onRedeemPrepaidCard: ({ actorId, cardId, uses, requestId }) => {
        const state = this.state;
        const res = planRedeemPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          cardId,
          uses,
          requestId,
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'card.redeem',
          { worldEvents: res.events },
          { cardId, uses },
        );
        return aiOk({ cardId, uses }, [`已核销预付次卡 ${cardId}（${uses} 次）`]);
      },
      onRefundPrepaidCard: ({ actorId, cardId, requestId }) => {
        const state = this.state;
        const res = planRefundPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          cardId,
          requestId,
        });
        if (res.status !== 'accepted') {
          return explained(res.reason, this.dayLengthMs());
        }
        this.systemCommit(
          actorId,
          requestId,
          'card.refund',
          { worldEvents: res.events },
          { cardId },
        );
        return aiOk({ cardId }, [`已退还预付次卡 ${cardId} 剩余未使用次数金额`]);
      },
      onHouseholdMutualAid: ({ actorId, shortfallCents, purposeNote, requestId }) => {
        const state = this.state;
        const plan = buildHouseholdMutualAidEvents({
          state,
          manifest: this.manifest,
          actorId,
          shortfallCents,
          purposeNote,
          requestId,
          nextSequence: state.worldSequence + 1,
        });
        if (!plan.ok) return { ok: false, reason: plan.reason };
        this.systemCommit(
          plan.spouseId,
          `${requestId}:household-aid`,
          'household.mutual_aid',
          { worldEvents: [...plan.events] },
          { spouseId: plan.spouseId, recipientId: actorId, amountCents: plan.amountCents },
        );
        return { ok: true, spouseId: plan.spouseId, amountCents: plan.amountCents };
      },
      onMortgageBorrow: ({ actorId, collateralRef, principalCents, requestId }) => {
        const state = this.state;
        const handled = decideTownBankMortgageBorrow({
          state,
          manifest: this.manifest,
          policies: this.policies(),
          actorId,
          collateralRef,
          principalCents,
          requestId,
          nextSequence: state.worldSequence + 1,
        });
        if (!handled.ok) {
          return aiErr(
            handled.error,
            handled.message,
            '请调用 query_table(topic="bank") 查看可贷额度、准备金与名下按揭方案。',
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'bank.mortgage_borrow',
          { worldEvents: [...handled.events] },
          {
            loanId: handled.loanId,
            propertyId: handled.propertyId,
            parcelId: handled.parcelId,
            lienId: handled.lienId,
            principalCents: handled.principalCents,
            dailyInterestRate: handled.dailyInterestRate,
            termDays: handled.termDays,
          },
        );
        const annualPct = Math.round(handled.dailyInterestRate * 365 * 1000) / 10;
        return aiOk(
          {
            loanId: handled.loanId,
            propertyId: handled.propertyId,
            parcelId: handled.parcelId,
            lienId: handled.lienId,
            principalYuan: centsToYuan(handled.principalCents),
            annualRatePct: annualPct,
            termDays: handled.termDays,
          },
          [
            `已获批房产抵押按揭贷款 ${centsToYuan(handled.principalCents)} 元（年息 ${annualPct}%，期限 ${handled.termDays} 天，已登记抵押权 ${handled.lienId}）`,
          ],
        );
      },
      onMortgageRepay: ({ actorId, loanId, amountCents, requestId }) => {
        const state = this.state;
        const cash = state.world.agents[actorId]?.balance ?? 0;
        // A spouse who can covers what is missing. Their money moves in the same commit as the
        // repayment, so a repayment that is refused moves nothing.
        const repayWithAid = (cents: number) => {
          const plan =
            cents <= cash
              ? undefined
              : buildHouseholdMutualAidEvents({
                  state,
                  manifest: this.manifest,
                  actorId,
                  shortfallCents: cents - cash,
                  purposeNote: `家庭按揭还款互济${loanId === undefined ? '' : `：${loanId}`}`,
                  requestId: `${requestId}:repay`,
                  nextSequence: state.worldSequence + 1,
                });
          const aid = plan?.ok ? plan : undefined;
          const aided = applyOpenSocietyEffects(state, { worldEvents: aid?.events ?? [] });
          const handled = decideTownBankLoanRepay({
            state: aided,
            manifest: this.manifest,
            policies: this.policies(),
            actorId,
            ...(loanId === undefined ? {} : { loanId }),
            amountCents: cents,
            requestId,
            nextSequence: aided.worldSequence + 1,
          });
          return { aid, handled };
        };
        let { aid, handled } = repayWithAid(amountCents);
        // More was offered than is owed: the spouse is asked only for what the debt takes.
        if (handled.ok && aid !== undefined && handled.paidCents < amountCents)
          ({ aid, handled } = repayWithAid(handled.paidCents));
        if (!handled.ok) {
          return aiErr(
            handled.error,
            handled.message,
            '请调用 query_table(topic="bank", scope="mine") 查看名下待还贷款 ID 与随身余额。',
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'bank.repay',
          { worldEvents: [...(aid?.events ?? []), ...handled.events] },
          {
            loanId: handled.loanId,
            paidCents: handled.paidCents,
            interestPaidCents: handled.interestPaidCents,
            principalPaidCents: handled.principalPaidCents,
            remainingDebtCents: handled.remainingDebtCents,
            status: handled.status,
            releasedLienId: handled.releasedLienId,
            ...(aid === undefined
              ? {}
              : { spouseId: aid.spouseId, spousePaidCents: aid.amountCents }),
          },
        );
        return aiOk(
          {
            loanId: handled.loanId,
            paidYuan: centsToYuan(handled.paidCents),
            interestPaidYuan: centsToYuan(handled.interestPaidCents),
            principalPaidYuan: centsToYuan(handled.principalPaidCents),
            remainingDebtYuan: centsToYuan(handled.remainingDebtCents),
            status: handled.status,
            ...(handled.releasedLienId === null
              ? {}
              : {
                  releasedLienId: handled.releasedLienId,
                  releasedPropertyId: handled.releasedPropertyId,
                }),
          },
          [
            `已偿还贷款 ${handled.loanId} 共 ${centsToYuan(handled.paidCents)} 元${aid === undefined ? '' : `，其中配偶（${residentNameOf(state, aid.spouseId, this.manifest)}）出 ${centsToYuan(aid.amountCents)} 元，你出 ${centsToYuan(handled.paidCents - aid.amountCents)} 元`}（剩余 ${centsToYuan(handled.remainingDebtCents)} 元）${handled.releasedLienId === null ? '' : `，抵押权 ${handled.releasedLienId} 已自动解押`}`,
          ],
        );
      },
      onFirmBankruptcy: ({
        action,
        firmId,
        actorId,
        extendDays,
        reducePercent,
        choice,
        requestId,
      }) => {
        const common = {
          state: this.state,
          manifest: this.manifest,
          policies: this.policies(),
          requestId,
        };
        const planned =
          action === 'open'
            ? planOpenFirmBankruptcy({
                ...common,
                actorId,
                enterpriseId: firmId,
                ...(extendDays === undefined ? {} : { extendDays }),
                ...(reducePercent === undefined ? {} : { reducePercent }),
              })
            : planVoteFirmBankruptcyPlan({
                ...common,
                actorId,
                enterpriseId: firmId,
                choice: choice ?? 'no',
              });
        if (!planned.ok) return explained(planned.reason, this.dayLengthMs());
        this.systemCommit(
          actorId,
          requestId,
          `bankruptcy.${action}`,
          planned.effects,
          planned.data,
        );
        return aiOk(planned.data, [...planned.lines]);
      },
      onAfterCaseRule: ({ actorId, caseId, requestId }) => {
        const enforced = buildPostRulingEnforcementEffects({
          state: this.state,
          manifest: this.manifest,
          policies: this.policies(),
          caseId,
          requestId: `${requestId}:enforce`,
        });
        if (enforced === undefined) return undefined;
        this.systemCommit(
          actorId,
          `${requestId}:enforce`,
          'gov.case_enforce',
          enforced.effects,
          enforced.report,
        );
        return enforced.report;
      },
      onBuyAtCourtSale: ({ actorId, caseId, requestId }) => {
        const { state, manifest } = this;
        const sale = courtSaleOfCase(state, manifest, caseId);
        if (sale === undefined) return explained(refusal('case:loan-is-paid'), this.dayLengthMs());
        const effects = courtSaleEffects({
          state,
          manifest,
          policies: this.policies(),
          sale,
          buyerId: actorId,
          requestId,
        });
        this.systemCommit(actorId, requestId, 'property.court_sale', effects, { caseId });
        return aiOk({ propertyId: sale.record.propertyId }, [
          `向法院买下 ${propertyName(state.world, manifest.townDefinition, sale.record.propertyId)}，付了 ${centsToYuan(sale.askCents)} 元，产权归你`,
        ]);
      },
      onPublicInfraUpgrade: ({
        actorId,
        target,
        maxBudgetCents,
        projectLoanId,
        note,
        requestId,
      }) => {
        const state = this.state;
        const handled = planPublicInfraUpgrade({
          state,
          manifest: this.manifest,
          actorId,
          rawTarget: target,
          maxBudgetCents,
          ...(projectLoanId === undefined ? {} : { projectLoanId }),
          ...(note === undefined ? {} : { note }),
          requestId,
          nextSequence: state.worldSequence + 1,
        });
        if (!handled.ok) {
          return aiErr(
            handled.error,
            handled.message,
            '先调用 query_table(topic="gov") 或 query_table(topic="utilities") 查看可投资的公共工程和现在还能拨多少。',
            handled.detail === undefined ? undefined : { current: handled.detail },
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'gov.public_infra_upgrade',
          { worldEvents: [...handled.events] },
          {
            targetId: handled.targetId,
            nextTier: handled.nextTier,
            deltaCapacity: handled.deltaCapacity,
            nextAddedCapacity: handled.nextAddedCapacity,
            localSpendCents: handled.localSpendCents,
            nextDoorSpendCents: handled.nextDoorSpendCents,
            importSpendCents: handled.importSpendCents,
            totalSpendCents: handled.totalSpendCents,
            materials: handled.materials,
          },
        );
        return aiOk(
          {
            targetId: handled.targetId,
            label: handled.label,
            tier: handled.nextTier,
            deltaCapacity: handled.deltaCapacity,
            addedCapacity: handled.nextAddedCapacity,
            unitLabel: handled.unitLabel,
            localSpendYuan: centsToYuan(handled.localSpendCents),
            nextDoorSpendYuan: centsToYuan(handled.nextDoorSpendCents),
            importSpendYuan: centsToYuan(handled.importSpendCents),
            totalSpendYuan: centsToYuan(handled.totalSpendCents),
            remainingDailyCapYuan: centsToYuan(handled.remainingDailyCapCents),
            materials: handled.materials,
          },
          [
            `「${handled.label}」第 ${handled.nextTier} 档扩容已付款开工，材料在路上，约 ${formatTownTime(handled.expectedAt, this.dayLengthMs())} 到齐，到齐即完工（+${handled.deltaCapacity} ${handled.unitLabel}；本地采购 ${centsToYuan(handled.localSpendCents)} 元，邻镇采购连运费 ${centsToYuan(handled.nextDoorSpendCents)} 元，口岸进口 ${centsToYuan(handled.importSpendCents)} 元，合计支出 ${centsToYuan(handled.totalSpendCents)} 元${handled.projectFundSpentCents !== undefined ? `，全部由本工程借款专户支付，不动镇库` : ''}）。${handled.projectFundSpentCents !== undefined ? '' : purseAfter(state, { onceCents: handled.totalSpendCents })}`,
            ...(handled.insiders.length === 0 ? [] : [insidersText(state.world, handled.insiders)]),
          ],
        );
      },
      onRecordDelegatedAction: ({ actorId, enterpriseId, action, detail, requestId }) => {
        // Read live `this.state` because the preceding world.* command has already incremented worldSequence.
        const auditEv = buildDelegatedActionEvent({
          world: this.state.world,
          simulationId: this.manifest.simulationId,
          requestId,
          nextSequence: this.state.worldSequence + 1,
          enterpriseId,
          actorId,
          action,
          detail,
        });
        this.systemCommit(
          actorId,
          `${requestId}:audit`,
          'business.delegated_audit',
          { worldEvents: [auditEv] },
          { enterpriseId, actorId, action },
        );
      },
      onMarkMessagesRead: ({ actorId, messageIds, requestId }) => {
        const resident = this.state.residents[actorId];
        if (resident === undefined || messageIds.length === 0) return;
        const readSet = new Set(messageIds);
        const nextUnread = resident.unreadMessageIds.filter((id) => !readSet.has(id));
        if (nextUnread.length === resident.unreadMessageIds.length) return;
        const cleared = resident.unreadMessageIds.filter((id) => readSet.has(id));
        this.systemCommit(
          actorId,
          `${requestId}:messages-read`,
          'query.messages_read',
          { residents: [{ ...resident, unreadMessageIds: nextUnread }] },
          { markedRead: cleared },
        );
      },
    };
  }
  constructor(
    rootDir: string,
    manifest?: OpenSocietyManifest,
    storage?: OpenSocietyJournalStorage,
    options: {
      /** Memory architecture phase 1: split graph/spontaneous overrides (default unchanged). */
      readonly experienceGraph?: boolean;
      readonly spontaneousRecall?: SpontaneousRecallOverride;
    } = {},
  ) {
    validateCapabilityBoundaries(OPEN_SOCIETY_TOOLS);
    this.journal = new OpenSocietyJournal(rootDir, manifest, storage);
    this.dueIndexes = this.journal.engineV3?.dueIndexes ? new InterruptDueIndexes() : undefined;
    this.residentDue = this.journal.engineV3?.dueIndexes ? new ResidentDueIndex() : undefined;
    const storedManifest = this.journal.manifest;
    this.effectiveManifest = storedManifest;
    try {
      this.effectiveManifest = effectiveManifestWithOverrides(storedManifest, options);
      this.townDefinition = verifiedTownDefinition(storedManifest);
      const envGuardrail = process.env.AIVILIZATION_RESIDENT_WAKE_STEPS;
      const fromEnv =
        envGuardrail === undefined || envGuardrail === ''
          ? undefined
          : (() => {
              const parsed = Number(envGuardrail);
              if (!Number.isSafeInteger(parsed) || parsed < 1)
                throw new Error('AIVILIZATION_RESIDENT_WAKE_STEPS must be a positive integer');
              return parsed;
            })();
      const guardrail = fromEnv ?? this.manifest.policy.maxCallsPerTurn;
      if (!Number.isSafeInteger(guardrail) || guardrail < 1)
        throw new Error('invalid-wake-step-guardrail');
      this.wakeStepGuardrail = guardrail;
      if (
        digest(
          serializableWorldPolicy(
            storedManifest.seed,
            storedManifest.initialWorld,
            storedManifest.rhythm,
            this.townDefinition,
          ),
        ) !== digest(storedManifest.worldPolicies)
      ) {
        throw new Error('world-policy-version-mismatch');
      }
      assertTownConsistency(this.state.world, storedManifest, this.policies(), this.townDefinition);
      if (
        !['resident-cognition-v1', 'resident-cognition-v2'].includes(this.manifest.cognitionVersion)
      )
        throw new Error('unsupported-cognition-version');
      if (this.manifest.provenance.cityChannels !== undefined) {
        if (this.manifest.provenance.cityChannels !== CITY_CHANNELS_VERSION)
          throw new Error('unsupported-city-apps-version');
        this.installCityApps();
      }
    } catch (error) {
      this.journal.close();
      throw error;
    }
  }
  /** The in-memory effective manifest (same as the journal's unless a replay override wove a feature). */
  private effectiveManifest: OpenSocietyManifest;
  get manifest() {
    return this.effectiveManifest;
  }
  get state() {
    return this.journal.state;
  }
  /** The W1 application ledgers; absent on every pre-W1 town. */
  get w1(): OpenSocietyW1State | undefined {
    return this.state.w1;
  }
  /** Every definition-transfer boundary in `(from, now]`, each paid once, in order. */
  private w1TransferEffects(
    working: OpenSocietyState,
    requestId: string,
    ordinal: number,
    from: number,
  ): OpenSocietyEffects {
    const w1 = working.w1;
    const transfers = this.townDefinition.w1?.transfers;
    if (w1 === undefined || transfers === undefined) return {};
    const now = working.world.clock.now;
    const start = Math.max(from, w1.lastTransferAt);
    if (now <= start) return {};
    const planned = planDefinitionTransferEvents({
      command: {
        id: `${requestId}:transfer-${ordinal}`,
        simulationId: this.manifest.simulationId,
        issuedAt: now,
        actorId: 'system',
      },
      schedule: transfers,
      from: start,
      at: now,
      eligiblePeople: Object.keys(working.world.agents).filter((id) => livesHere(working.world, id))
        .length,
      filledOffices: Object.keys(working.world.publicGovernance?.authority.offices ?? {}).length,
      nextSequence: working.worldSequence + 1,
      // What is sent to a family goes on coming to whoever is left of it, the grown first.
      projection: working.world,
      householdMembers: (householdId) =>
        [
          ...(countyOpeningOfDefinition(this.townDefinition)?.households.find(
            (one) => one.householdId === householdId,
          )?.memberIds ?? []),
        ].sort(
          (a, b) =>
            Number(legalCapacityOf(working, b) === 'full') -
              Number(legalCapacityOf(working, a) === 'full') || a.localeCompare(b, 'en'),
        ),
    });
    return planned.length === 0 ? {} : { worldEvents: planned };
  }
  /** The resident history store: experiences, reminder and cognition versions, read from disk. */
  get history() {
    return this.journal.history;
  }
  /** Every experience of the resident, oldest first (what `memory.search` searches). */
  experiences(actorId: string): ResidentExperience[] {
    return this.journal.history.records('experience', actorId);
  }
  close() {
    this.journal.close();
  }
  /** The tool call being carried out: what it commits is known again by what was asked. */
  private asked: { readonly requestId: string; readonly digest: string } | undefined;
  /** Whose own call is being carried out: what it takes out of a firm held with others is checked. */
  private spender: string | undefined;
  private spendingAs(actorId: string, run: () => AiToolResult): AiToolResult {
    const before = this.spender;
    this.spender = actorId;
    try {
      return run();
    } catch (error) {
      if (!(error instanceof ToolRefusal)) throw error;
      return explained(error.refused, this.dayLengthMs());
    } finally {
      this.spender = before;
    }
  }
  /** Every journal write goes through here: the due indexes follow every committed resident change. */
  private commitToJournal(input: Parameters<OpenSocietyJournal['commit']>[0]): OpenToolResult {
    const revision = this.state.revision;
    const over =
      this.spender === undefined
        ? undefined
        : soloSpendingProblem(this.state, input.effects, this.spender, input.capability);
    if (over !== undefined) throw new ToolRefusal(over);
    const effects = withGoodsBroughtHome(
      this.state,
      this.manifest,
      input.requestId,
      withJobsOver(this.state, this.manifest, input.requestId, input.effects),
    );
    const committed = this.journal.commit({ ...input, effects });
    if (this.state.revision > revision) {
      this.dueIndexes?.touch(effects);
      this.residentDue?.touch(effects);
    }
    return committed;
  }
  installCityApps(): OpenToolResult {
    const requestId = `install-${CITY_CHANNELS_VERSION}`;
    const cached = this.journal.lookup('city-services', requestId);
    if (cached !== undefined) return cached.result;
    if (this.state.cityChannels !== undefined)
      throw new Error('city-app-upgrade-requires-migration');
    const effects = prepareCityChannelInstallation(this.state, this.manifest);
    return this.commitToJournal({
      actorId: 'city-services',
      requestId,
      fingerprint: digest({ version: CITY_CHANNELS_VERSION, effects }),
      capability: 'system.install-city-apps',
      effects,
      result: {
        ok: true,
        data: { ...effects.cityChannels, sourceDigest: digest(effects.informationEvents) },
        revision: this.state.revision + 1,
        simulationTime: this.state.world.clock.now,
      },
    });
  }
  context(actorId: string) {
    const context = buildOpenResidentContext(
      this.state,
      this.manifest,
      actorId,
      this.policies(),
      undefined,
      this.wakeStepGuardrail,
      this.lifeSpineFor(actorId),
    );
    // money-cents-v1: the resident reads world amounts in 元.
    const view = residentMoneyView(context, {
      kind: 'text',
      currency: this.townDefinition.currencyUnit ?? '元',
    }) as typeof context;
    return inPeoplesWords(this.state.world, actorId, view);
  }
  beginTurn(actorId: string, reason?: string): ResidentTurn {
    this.drainRecoveredBody();
    // A vacant office is filled before anyone wakes: filling it later would drop the candidacies
    // and ballots of whoever woke first.
    this.settleAppointments();
    this.requireResident(actorId);
    // life-course-v2: a body without a mind is never woken (the scheduler never names one).
    if (!hasMindToWake(this.state, actorId)) throw Error(`no-mind-to-wake:${actorId}`);
    const resident = this.state.residents[actorId]!;
    const previous =
      resident.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
    if (previous?.status === 'running') return previous;
    // A journal written before `lastFinishedTurnId` existed still holds the finished turn as the
    // active one. Name it on the resident before it is replaced, with its driver session, so the
    // turn stays in the table and the next wake keeps its handoff.
    const carried =
      resident.lastFinishedTurnId === undefined ? lastFinishedTurn(this.state, actorId) : undefined;
    const carriedSessionId = resident.sessionId ?? carried?.sessionId;
    const id = `turn-${this.state.revision + 1}-${actorId}`;
    const at = this.state.world.clock.now;
    // resident-interrupts-v1: this opportunity consumes the signals whose delivery instant has
    // come; their facts become one observation so the reason survives in the resident's history.
    const delivered =
      this.manifest.policy.interrupts === undefined
        ? undefined
        : consumeDeliveredInterrupts(
            this.state,
            actorId,
            at,
            this.manifest.policy,
            id,
            this.interruptClock(),
            reason ?? resident.wakeReason,
          );
    const results = this.state.resultsToTell?.[actorId] ?? [];
    const replyPolicy = this.manifest.policy.interrupts?.replyWake;
    const speakerId =
      replyPolicy === undefined ? undefined : replyWakeSpeaker(reason ?? resident.wakeReason);
    const turn: ResidentTurn = {
      id,
      actorId,
      startedAt: at,
      reason: reason ?? resident.wakeReason,
      calls: 0,
      status: 'running',
      summary: '',
      ...(replyPolicy === undefined || speakerId === undefined
        ? {}
        : { replyWake: { speakerId, maxSteps: replyPolicy.maxSteps } }),
      ...(resident.unreadMessageIds.length === 0
        ? {}
        : {
            openedWithMessageIds: resident.unreadMessageIds.slice(
              0,
              this.manifest.policy.contextMessages,
            ),
          }),
      ...(results.length === 0 ? {} : { openedWithResultIds: results.map((one) => one.id) }),
      nextWakeAt:
        at + (resident.freeActivityIntervalMs ?? this.manifest.policy.freeActivityIntervalMs),
    };
    this.systemCommit(
      actorId,
      id,
      'turn.started',
      {
        turns: [turn],
        residents: [
          {
            ...resident,
            ...(carried === undefined ? {} : { lastFinishedTurnId: carried.id }),
            ...(carriedSessionId === undefined ? {} : { sessionId: carriedSessionId }),
            ...(delivered === undefined ? {} : { attention: delivered.attention }),
            activeTurnId: id,
            lastTurnOrdinal: this.state.revision + 1,
            wakeReason: 'turn-active',
          },
        ],
        ...(delivered === undefined || delivered.experiences.length === 0
          ? {}
          : { experiences: [...delivered.experiences] }),
      },
      turn,
    );
    return turn;
  }
  /**
   * Whether this waking has taken all its steps, asked before a tool begins: what is begun is done
   * whole, so a word to thirty people reaches all thirty.
   */
  private outOfSteps(actorId: string): OpenToolResult | undefined {
    const turn = this.state.turns[this.state.residents[actorId]?.activeTurnId ?? ''];
    if (turn === undefined || turn.calls < this.wakeStepGuardrail) return undefined;
    if (turn.status === 'running')
      this.systemCommit(
        actorId,
        `${turn.id}-budget`,
        'turn.budget-exhausted',
        { turns: [{ ...turn, status: 'budget-exhausted' }] },
        { status: 'budget-exhausted' },
      );
    return turn.status === 'running' || turn.status === 'budget-exhausted'
      ? this.failure('turn-budget-exhausted')
      : undefined;
  }
  /** Ends the opportunity, and settles when they wake again. */
  finishTurn(
    actorId: string,
    input: {
      summary: string;
      status?: 'completed' | 'provider-error';
      sessionId?: string;
      loopStopped?: ResidentTurn['loopStopped'];
      requeue?: true;
      notAsked?: true;
    },
  ): ResidentTurn {
    const resident = this.state.residents[actorId];
    const turn =
      resident?.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
    if (resident === undefined || turn === undefined) throw new ToolRefusal('no-active-turn');
    // The death ended the opportunity; a driver that finishes it afterwards changes nothing.
    if (resident.gone) return turn;
    if (input.requeue && input.status === 'provider-error' && turn.calls === 0) {
      const failed: ResidentTurn = {
        ...turn,
        status: 'provider-error',
        summary: input.summary.slice(0, 4000),
        nextWakeAt: resident.nextWakeAt,
        requeued: true,
        unreadSince: unreadSince(lastFinishedTurn(this.state, actorId)),
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      };
      // beginTurn marked the resident `turn-active`; restore why they were woken, unless a
      // message arrived meanwhile (it keeps its own reason, as in a normal finish).
      const restored = {
        ...resident,
        wakeReason: resident.wakeReason === 'turn-active' ? turn.reason : resident.wakeReason,
        lastFinishedTurnId: turn.id,
        ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      };
      this.systemCommit(
        actorId,
        `${turn.id}-finished`,
        'turn.finished',
        { turns: [failed], residents: [restored] },
        failed,
      );
      return failed;
    }
    const status =
      input.status === 'provider-error'
        ? 'provider-error'
        : turn.status === 'waiting' || turn.status === 'budget-exhausted'
          ? turn.status
          : (input.status ?? 'completed');
    const rawFreeActivityMs =
      resident.freeActivityIntervalMs ?? this.manifest.policy.freeActivityIntervalMs;
    const effectiveFreeActivityMs =
      this.manifest.townDefinition?.gen2?.lifeScheduler !== undefined
        ? Math.max(rawFreeActivityMs, MIN_CALM_FREE_ACTIVITY_MS)
        : rawFreeActivityMs;
    const plannedWakeAt =
      turn.status === 'waiting'
        ? turn.nextWakeAt
        : Math.max(
            this.state.world.clock.now + effectiveFreeActivityMs,
            // With attention pacing, nobody is polled in the middle of their own sleep, work or
            // journey; its completion wakes them anyway.
            this.manifest.policy.messageWake?.deferDuringActivity
              ? residentBusyUntil(this.state, actorId)
              : 0,
          );
    // A message (or, with addressed wakes, a request) that arrived during this opportunity wakes
    // the resident again: immediately in historical manifests, or paced (never later than their
    // own planned wake) when enabled.
    const pending = isAttentionWake(resident.wakeReason);
    const attentionAt =
      pending && this.manifest.policy.messageWake
        ? messageWakeAt(this.state, this.manifest.policy, resident, this.state.world.clock.now)
        : this.state.world.clock.now;
    let nextWakeAt = !pending
      ? plannedWakeAt
      : this.manifest.policy.messageWake
        ? Math.min(plannedWakeAt, attentionAt)
        : attentionAt;
    let wakeReason = pending ? resident.wakeReason : 'free-activity';
    // A body step/activity/reminder wake that fell due while this opportunity was still running
    // is still owed: the resident's own wait must not swallow it.
    if (!pending && isEventWake(resident.wakeReason) && resident.nextWakeAt <= nextWakeAt) {
      nextWakeAt = resident.nextWakeAt;
      wakeReason = resident.wakeReason;
    }
    // What arrived meanwhile, or did not fit, has not been seen yet.
    const nextUnreadMessageIds =
      status === 'provider-error' || turn.openedWithMessageIds === undefined
        ? undefined
        : resident.unreadMessageIds.filter((id) => !turn.openedWithMessageIds!.includes(id));
    const owed = owedWake(
      resident,
      nextUnreadMessageIds ?? resident.unreadMessageIds,
      this.state.world.clock.now,
    );
    if (owed !== undefined && owed.at < nextWakeAt) {
      nextWakeAt = owed.at;
      wakeReason = owed.reason;
    }
    const next: ResidentTurn = {
      ...turn,
      status,
      summary: (input.status === 'provider-error' && turn.status === 'waiting' && turn.summary
        ? turn.summary
        : input.summary || turn.summary
      ).slice(0, 4000),
      ...(input.status === 'provider-error' &&
      turn.status === 'waiting' &&
      turn.summary &&
      input.summary
        ? { providerSummary: input.summary.slice(0, 4000) }
        : {}),
      nextWakeAt,
      ...(input.notAsked === true
        ? { unreadSince: unreadSince(lastFinishedTurn(this.state, actorId)) }
        : {}),
      ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
      ...(input.loopStopped === undefined ? {} : { loopStopped: input.loopStopped }),
    };
    // reply-wake-v1: a reply wake's calls (at least one step) come out of the day's allowance.
    const attention =
      turn.replyWake === undefined || resident.attention === undefined
        ? undefined
        : {
            ...resident.attention,
            replyWake: chargeReplyWake(
              resident.attention.replyWake,
              turn.calls,
              this.state.world.clock.now,
              this.interruptClock().dayLengthMs,
            ),
          };
    this.systemCommit(
      actorId,
      `${turn.id}-finished`,
      'turn.finished',
      {
        turns: [next],
        residents: [
          {
            ...resident,
            ...(attention === undefined ? {} : { attention }),
            ...(nextUnreadMessageIds === undefined
              ? {}
              : { unreadMessageIds: nextUnreadMessageIds }),
            nextWakeAt,
            wakeReason,
            lastFinishedTurnId: turn.id,
            ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
          },
        ],
      },
      next,
    );
    this.runDueBody();
    return next;
  }
  /**
   * Stage 1 body hook: carry out due body intents. Track 1 fills `body/bodyExecutor.ts`; without
   * the body policy it returns at once, so finishing a turn is exactly as before.
   */
  runDueBody(): void {
    if (this.state.body === undefined) return;
    const stateOf = () => this.state;
    runDueBody({
      // The executor commits between steps; it must always read the state after its own commit.
      get state() {
        return stateOf();
      },
      manifest: this.manifest,
      invoke: (actorId, request, options) => this.invoke(actorId, request, options),
      receipt: (actorId, requestId) => this.journal.lookup(actorId, requestId)?.result,
      commit: (actorId, requestId, capability, effects, data) =>
        this.systemCommit(actorId, requestId, capability, effects, data),
      ...(this.residentDue === undefined
        ? {}
        : {
            visitDue: (run: (actorId: string) => void) =>
              this.residentDue!.visit('body', stateOf, run),
          }),
    });
  }
  /**
   * Recovery barrier: a reopened town may hold a step that was prepared (or even committed) before
   * the crash. Drain it once before time advances or a fresh command is admitted, so it is never
   * executed late and never left unacknowledged until an unrelated activity ends.
   */
  private drainRecoveredBody(): void {
    if (!this.bodyRecoveryPending || this.recoveringBody || this.state.body === undefined) return;
    this.recoveringBody = true;
    try {
      this.runDueBody();
    } finally {
      this.recoveringBody = false;
      this.bodyRecoveryPending = false;
    }
  }
  /**
   * Stage 1 routine hook: fire due routine occurrences. Track 3 fills
   * `routines/routineScheduler.ts`; without the routines policy it returns at once.
   */
  fireDueRoutines(): void {
    if (this.state.routines === undefined) return;
    fireDueRoutines({
      state: this.state,
      manifest: this.manifest,
      invoke: (actorId, request, options) => this.invoke(actorId, request, options),
      commit: (actorId, requestId, capability, effects, data) =>
        this.systemCommit(actorId, requestId, capability, effects, data),
    });
  }
  /**
   * The request a call actually runs as: a `city.act` app act, a `do(handle)` menu line and the
   * gen2 routings rewritten to the capability they name, with readable times in simulated
   * milliseconds. `observe` remembers the menu terms the resolution saw (the real invoke); the
   * pre-commit necessary-facts check resolves with it off and changes nothing.
   */
  private resolveInvokeRequest(
    actorId: string,
    request: OpenToolRequest,
  ):
    | {
        readonly request: OpenToolRequest;
      }
    | { readonly failure: OpenToolResult } {
    // gen2: say-to-someone-here is face to face, giving a creditor the sum owed pays it.
    request = routeGen2Request(this.state, actorId, request);
    // human-units-v1 (gen2): readable town times in, simulated milliseconds to the capability.
    // The town moves on while a resident thinks: "16:20" in a wait is the first one since they
    // woke, not tomorrow's because it has just gone by.
    const now = this.state.world.clock.now;
    const turnId = this.state.residents[actorId]?.activeTurnId;
    const wokeAt =
      request.name === 'schedule.wait' && turnId !== undefined
        ? this.state.turns[turnId]?.startedAt
        : undefined;
    request = {
      ...request,
      arguments: readableInputs(
        request.arguments,
        now,
        dayLengthOf(this.policies()),
        wokeAt === undefined ? now : Math.min(now, wokeAt + 1),
      ),
    };
    return { request };
  }
  /**
   * The capability a resident's tool call comes down to, with everyone it names resolved, without
   * running it: the executor is stopped at its first step that would touch the town.
   */
  private firstCapabilityOf(
    actorId: string,
    request: OpenToolRequest & { readonly name: TownToolName },
  ): OpenToolRequest | undefined {
    const reached = new Error('first-capability-reached');
    let first: OpenToolRequest | undefined;
    const stop = () => {
      throw reached;
    };
    const hooks = new Proxy({} as AiNativeHooks, { get: () => stop });
    try {
      runTownTool(
        this.toolContext(actorId, request.requestId, hooks),
        request.name,
        request.arguments,
        (child) => {
          first = child;
          return stop();
        },
      );
    } catch (error) {
      if (error !== reached) throw error;
    }
    return first;
  }
  /**
   * Memory architecture phase 2 (lane B): the read-only pre-commit check of one call. A call that
   * comes down to nothing guarded, or that the town would refuse anyway, is not checked. See
   * `ledger/highRiskAction.ts`.
   */
  highRiskActionCheck(
    actorId: string,
    request: OpenToolRequest,
    options: { readonly residentDailyIncomeCents?: number } = {},
  ): HighRiskActionCheck {
    this.requireResident(actorId);
    const { name } = request;
    const canonical = isTownTool(name)
      ? this.firstCapabilityOf(actorId, { ...request, name })
      : request;
    const resolved =
      canonical === undefined ? undefined : this.resolveInvokeRequest(actorId, canonical);
    if (resolved === undefined || 'failure' in resolved)
      return {
        version: HIGH_RISK_ACTION_CHECK_VERSION,
        skipped: 'not-resolvable',
        counterparties: [],
      };
    return checkHighRiskAction({
      state: this.state,
      manifest: this.manifest,
      actorId,
      request: resolved.request,
      ...(options.residentDailyIncomeCents === undefined
        ? {}
        : { residentDailyIncomeCents: options.residentDailyIncomeCents }),
    });
  }
  invoke(
    actorId: string,
    request: OpenToolRequest,
    /**
     * `plan`: a queued step of the resident's own action plan, run without an opportunity.
     * `body`: a step of the resident's own body intent, likewise (the allowed set is the body
     * policy's).
     */
    options: { readonly body?: true; readonly withinTool?: true } = {},
  ): OpenToolResult {
    // scale-engine-v3 E3: the decision and the preview of its effects read overlays, not copies;
    // E4: declared resident-keyed events are applied narrowed there too.
    const engine = this.journal.engineV3;
    if (engine !== undefined && this.engineScope !== 'invoke')
      return this.inEngine('invoke', engine, () =>
        withOverlayDrafts(engine.previewScope, () =>
          withPreciseBatchNarrowing(engine.preciseBatchNarrowing, () =>
            this.invoke(actorId, request, options),
          ),
        ),
      );
    this.drainRecoveredBody();
    this.requireResident(actorId);
    if (!validInformationId(request.requestId)) return this.failure('invalid-request-id');
    if (isTownTool(request.name)) {
      const turnId = this.state.residents[actorId]!.activeTurnId;
      if (!options.body && (turnId === undefined || this.state.turns[turnId]?.status !== 'running'))
        return this.outOfSteps(actorId) ?? this.failure('no-active-turn');
      const outOfSteps = options.body ? undefined : this.outOfSteps(actorId);
      if (outOfSteps !== undefined) return outOfSteps;
      const { name, arguments: args } = request;
      this.asked = { requestId: request.requestId, digest: digest({ name, args }) };
      const answer = this.spendingAs(actorId, () =>
        runTownTool(
          this.toolContext(actorId, request.requestId, this.aiNativeHooks()),
          name,
          args,
          (child) => this.invoke(actorId, child, { ...options, withinTool: true }),
          () => this.state,
        ),
      );
      return {
        ...answer,
        revision: this.state.revision,
        simulationTime: this.state.world.clock.now,
      };
    }
    const resolved = this.resolveInvokeRequest(actorId, request);
    if ('failure' in resolved) return resolved.failure;
    request = resolved.request;
    const fingerprint = digest({ name: request.name, arguments: request.arguments });
    const cached = this.journal.lookup(actorId, request.requestId);
    if (cached !== undefined) {
      if (cached.fingerprint !== fingerprint) return this.failure('request-id-conflict');
      const result =
        request.name === 'feature.invoke' ? this.featureMoneyView(cached.result) : cached.result;
      return result;
    }
    if (request.name === 'feature.invoke') {
      // The institutional operations (land, credit, firms, family law, …) are an adult's.
      const refused = capacityRefusal(this.state, actorId, request.name, true, request.arguments);
      if (refused !== undefined)
        return { ...this.failure(refused.reason), data: this.humanized(refused.data) };
      const result = this.featureInvoke(actorId, request);
      return result;
    }
    const resident = this.state.residents[actorId]!;
    const activeTurn =
      resident.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
    if (options.body && this.state.body === undefined) return this.failure('body-not-enabled');
    const unattended = options.body === true;
    const turn = unattended ? undefined : activeTurn;
    if (!unattended && (turn === undefined || turn.status !== 'running'))
      return this.failure('no-active-turn');
    if (turn !== undefined && !options.withinTool) {
      const outOfSteps = this.outOfSteps(actorId);
      if (outOfSteps !== undefined) return outOfSteps;
    }
    let execution: ToolExecution = { data: null, effects: {} };
    let error: RefusalReason | undefined;
    let filled: Readonly<Record<string, unknown>> = {};
    try {
      const definition =
        OPEN_SOCIETY_TOOLS_BY_NAME.get(request.name) ??
        // city-apps-v2 stays outside catalogue v90 until Wave 2; the facade tools are still
        // resolvable for their own query/review dispatch (an act was already rewritten above).
        BODY_TOOLS_BY_NAME.get(request.name) ??
        NEARBY_TOOLS_BY_NAME.get(request.name) ??
        // [STAGE2-T3-ANCHOR] attested-reviews-v1 tools are invokable before Wave 2 adds them to
        // the shared catalog, exactly as the stage 1 body tools were.
        REVIEW_TOOLS_BY_NAME_V1.get(request.name) ??
        // gen2: agreements and the affordance menu, refused by name where the town lacks them.
        AGREEMENT_TOOLS_BY_NAME.get(request.name) ??
        HABIT_TOOLS_BY_NAME.get(request.name);
      if (definition === undefined) throw new ToolRefusal('unknown-capability');
      // life-course-v2: what this resident may do in their own name (an infant nothing, a minor
      // everyday things), whoever asks: a wake, a habit, a body step or a menu handle.
      const incapable = capacityRefusal(
        this.state,
        actorId,
        request.name,
        definition.mutates,
        request.arguments,
        largePaymentThreshold(this.state, this.manifest, actorId, undefined)?.cents,
      );
      if (incapable !== undefined) throw new ToolRefusal(incapable.reason, incapable.data);
      for (const [key, value] of Object.entries(request.arguments))
        if (
          (key === 'id' || key.endsWith('Id')) &&
          typeof value === 'string' &&
          Object.hasOwn(Object.prototype, value)
        )
          throw new ToolRefusal('reserved-record-id');
      const invalid = validateOpenToolArguments(definition, request.arguments);
      if (invalid !== undefined) throw new ToolRefusal(invalid);
      // money-cents-v1: a resident writes money in 元 (the schemas describe what they write); the
      // capability takes cents. A body step replays legs its owner already wrote through here.
      const written = unattended
        ? request.arguments
        : residentMoneyArguments(request.name, request.arguments);
      const limited =
        definition.inputSchema.properties.limit === undefined
          ? written
          : {
              ...written,
              limit: Math.min(
                Number(request.arguments.limit ?? 10),
                this.manifest.policy.maxQueryItems,
              ),
            };
      // IDs and own revisions the resident left out; a call that gives them is untouched.
      const mechanical = withMechanicalArguments(
        this.state,
        actorId,
        request.name,
        limited,
        request.requestId,
      );
      filled = mechanical.filled;
      const args = mechanical.args;
      if (AGREEMENT_TOOLS_BY_NAME.has(request.name))
        execution = executeAgreementTool({
          state: this.state,
          manifest: this.manifest,
          definition: this.townDefinition,
          actorId,
          name: request.name,
          args,
          requestId: request.requestId,
          ports: this.agreementPorts(),
        });
      else if (request.name.startsWith('body.'))
        execution = executeBodyTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
          (stopActorId, stopRequest) => this.invoke(stopActorId, stopRequest, { body: true }),
        );
      else if (request.name.startsWith('routines.') || request.name === 'habits.set')
        execution = executeRoutineTool(
          this.state,
          this.manifest,
          actorId,
          // habit-v2: a habit is a routine with the generation-2 kinds and tolerance.
          request.name === 'habits.set' ? 'routines.set' : request.name,
          // A habit of going to work is the resident's own job unless it names another (live run
          // 2: every commute-work habit was refused for leaving out the occupation it already has).
          request.name === 'habits.set' &&
            args.kind === 'commute-work' &&
            args.occupationName === undefined &&
            typeof this.state.world.agents[actorId]?.job === 'string'
            ? { ...args, occupationName: this.state.world.agents[actorId]?.job }
            : args,
          request.requestId,
        );
      else if (request.name === 'housing.leave')
        execution = executeHousingOccupancyTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('governance.'))
        execution = executePublicGovernanceTool(
          this.state,
          this.manifest,
          this.policies(),
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('world.')) {
        const act = (state: OpenSocietyState) =>
          executeOpenWorldTool({
            state,
            manifest: this.manifest,
            policies: this.policies(),
            actorId,
            requestId: request.requestId,
            name: request.name,
            args,
          });
        const meal =
          request.name === 'world.sleep' && this.state.childhood !== undefined
            ? bodyEatForResident({
                state: this.state,
                manifest: this.manifest,
                policies: this.policies(),
                residentId: actorId,
                requestId: `${request.requestId}:before-sleep`,
                beforeSleepMs: Number(args.durationSeconds) * 1000,
              })
            : undefined;
        const mealEvents = meal?.effects.worldEvents ?? [];
        const fed = meal === undefined || mealEvents.length === 0 ? undefined : act(meal.state);
        if (meal === undefined || fed === undefined || fed.error !== undefined) {
          const world = act(this.state);
          execution = world;
          error = world.error;
        } else
          execution = {
            data: {
              ...fed.data,
              ...(meal.commodity === undefined
                ? {}
                : { ateFirst: { commodity: meal.commodity, portions: meal.portions } }),
            },
            effects: {
              ...fed.effects,
              worldEvents: [...mealEvents, ...fed.effects.worldEvents],
            },
          };
      } else if (request.name.startsWith('parcels.'))
        execution = executeLogisticsTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (
        ['offers.', 'orders.', 'payments.', 'deposits.'].some((p) => request.name.startsWith(p))
      )
        execution = executeCommerceTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
          this.policies(),
        );
      else if (request.name.startsWith('groups.'))
        execution = executeGroupTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('schedule.'))
        execution = executeScheduleTool(
          this.state,
          this.manifest,
          this.history,
          actorId,
          request.name,
          args,
        );
      else if (request.name.startsWith('nearby.'))
        execution = executeNearbyTool(
          this.state,
          actorId,
          request.name,
          args,
          request.requestId,
          this.manifest.policy.interrupts?.replyWake === undefined
            ? undefined
            : {
                policy: this.manifest.policy.interrupts.replyWake,
                interrupts: this.manifest.policy.interrupts,
                dayLengthMs: this.interruptClock().dayLengthMs,
                quantumMs: this.interruptClock().wakeGridQuantumMs,
              },
          this.manifest.policy.overhearing,
        );
      // [STAGE2-T3-ANCHOR] Track T3 only: attested-reviews-v1 tools. Their effect family is
      // `reviewEvents`; eligibility is decided by the one FactRef resolver before the domain
      // decision. The `orders.review-reply` alias is handled by the commerce adapter below.
      else if (request.name.startsWith('reviews.'))
        execution = executeReviewTool(this.state, actorId, request.name, args);
      else
        execution = executeInformationTool({
          state: this.state,
          manifest: this.manifest,
          actorId,
          requestId: request.requestId,
          name: request.name,
          args,
        });
      assertCapabilityEffects(definition, execution.effects);
    } catch (caught) {
      if (!(caught instanceof ToolRefusal)) throw caught;
      error = caught.refused;
      // Advice on a refusal (what would work instead) reaches the resident with the error.
      if (caught.data !== undefined) execution = { data: caught.data, effects: {} };
    }
    const changedTurn =
      turn === undefined
        ? undefined
        : (execution.effects.turns?.find((entry) => entry.id === turn.id) ?? turn);
    const automaticExperience = this.toolExperience(actorId, request, execution, error);
    const baseEffects = {
      ...execution.effects,
      experiences: [
        ...(execution.effects.experiences ?? []),
        ...(execution.effects.worldEvents && !request.name.startsWith('world.')
          ? worldExperiences(this.state, execution.effects.worldEvents).filter(
              (e) => !execution.effects.experiences?.some((existing) => existing.id === e.id),
            )
          : []),
        ...automaticExperience,
      ],
      ...(turn === undefined || changedTurn === undefined
        ? execution.effects.turns
          ? { turns: execution.effects.turns }
          : {}
        : {
            turns: [
              ...(execution.effects.turns ?? []).filter((entry) => entry.id !== turn.id),
              { ...changedTurn, calls: turn.calls + 1 },
            ],
          }),
    };
    const changed = domainChanged(baseEffects);
    // One authoritative post-command world projection serves both provenance reconciliation and
    // interrupt detection. It is only needed when one of those features is enabled; interrupt-only
    // towns need it too, because body-threshold compares this post-state with the previous one.
    const afterBase =
      changed &&
      (this.state.body !== undefined ||
        this.state.interrupts !== undefined ||
        this.state.household !== undefined)
        ? applyOpenSocietyEffects(this.state, baseEffects)
        : undefined;
    // A direct leave/cancel followed by an independent restart must invalidate the old `started`
    // generation in this same commit. Read-only commands (no domain change) never reach this.
    const reconciled =
      changed && this.state.body !== undefined && afterBase !== undefined
        ? this.reconcileStarted(baseEffects, afterBase)
        : baseEffects;
    const withCare =
      afterBase === undefined ? reconciled : this.withCareEpisodeEvents(afterBase, reconciled);
    const afterForInterrupt =
      afterBase === undefined || withCare === reconciled
        ? afterBase
        : applyOpenSocietyEffects(this.state, withCare);
    // Read-only previews and queries must not pass through the interrupt detector: it writes
    // attention and can even stop an intent. Signals run only on a commit that changes domain
    // state, and on the post-commit state, exactly as time advancement does.
    const effects =
      changed &&
      this.state.interrupts !== undefined &&
      afterBase !== undefined &&
      afterForInterrupt !== undefined
        ? withInterruptSignals(
            this.state,
            this.manifest.policy,
            withCare,
            actorId,
            this.state.world.clock.now,
            afterForInterrupt,
            this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
            this.dueIndexes,
            this.policies().firmRecipes,
            this.manifest,
          )
        : withCare;
    // Only a SimulationTimeAdvanced event moves the clock. The journal applies (and validates) the
    // effects when it commits; applying them here as well only to read the clock doubled the cost.
    const clock = (effects.worldEvents ?? [])
      .filter((event) => event.type === 'SimulationTimeAdvanced')
      .at(-1);
    let data = this.humanized(
      error === undefined ? withFilled(execution.data, filled) : execution.data,
    );
    if (JSON.stringify(data).length > this.manifest.policy.maxResultChars) {
      data = {
        truncated: true,
        instruction: 'Result exceeds the configured budget. Reduce limit or read one record.',
        originalCharacters: JSON.stringify(data).length,
      };
    }
    const result: OpenToolResult = {
      ok: error === undefined,
      data,
      ...(error === undefined ? {} : refusedResult(error)),
      revision: this.state.revision + 1,
      simulationTime:
        clock?.type === 'SimulationTimeAdvanced'
          ? clock.payload.next.now
          : this.state.world.clock.now,
    };
    const committed = this.commitToJournal({
      actorId,
      requestId: request.requestId,
      fingerprint,
      capability: request.name,
      result,
      effects,
    });
    this.afterLifeCommit();
    // gen2: every do exit (including feature.invoke) uses one concise receipt: result, time,
    // differences and source first, then the current menu here/app as it now stands.
    return committed;
  }
  /**
   * [STAGE2-T1-ANCHOR] Stage 2 post-commit hook, called after every resident command commit. T1
   * keeps it a strict no-op: the presence record and per-location index are derived by the state
   * reducer (`nearby/nearbyIndex.ts` through `applyUnsettled...` in `state.ts`) so a replay rebuilds
   * exactly the same facts instead of depending on a runtime-only hook.
   */
  private afterLifeCommit(): void {
    void this.state;
  }
  /**
   * [STAGE2-T2-ANCHOR] [STAGE2-T5-ANCHOR] Stage 2 end-of-advance hooks: mood/stress settlement and
   * the household agreements that fall due, delegated to `mood/moodHook.ts` and
   * `household/householdSettlement.ts`. Wave 0 is a strict no-op with every stage 2 policy off.
   */
  private settleLifeAfterAdvance(): void {
    // [STAGE2-T2-ANCHOR] mood: the authoritative settlement lives in the world events; this hook
    // only validates the worker-visible slice after the advance.
    const policy = this.state.mood;
    if (policy !== undefined) {
      settleMoodAfterAdvance({
        state: this.state,
        policy,
        at: this.state.world.clock.now,
      });
    }
  }
  /**
   * `reconcileStartedEffects` on the current state. scale-engine-v3 E6: when no resident before or
   * in this commit holds a started activity there is nothing to reconcile, so the whole-town read of
   * the preview is skipped (the same effects).
   */
  private reconcileStarted(
    effects: OpenSocietyEffects,
    after: OpenSocietyState | undefined,
  ): OpenSocietyEffects {
    if (this.residentDue !== undefined && !this.residentDue.anyStarted(this.state, effects))
      return effects;
    return reconcileStartedEffects(this.state, effects, after);
  }
  /** Care-incident transitions derived from one post-command/post-advance state. */
  private withCareEpisodeEvents(
    after: OpenSocietyState,
    effects: OpenSocietyEffects,
  ): OpenSocietyEffects {
    const households = after.households;
    if (!after.household || !households) return effects;
    const events: HouseholdEvent[] = [];
    const seen = new Set<string>();
    for (const household of [
      ...Object.values(households.partnerships),
      ...Object.values(households.kin),
    ]) {
      if ('status' in household && household.status !== 'active') continue;
      for (const patientId of household.memberIds) {
        if (seen.has(patientId)) continue;
        seen.add(patientId);
        const body = after.world.agents[patientId]?.physiology;
        const active =
          householdCareReasons(body, after.world.moodByAgent?.[patientId]?.illness !== undefined)
            .length > 0;
        const previous = households.careEpisodes?.[patientId]?.active ?? false;
        if (active !== previous)
          events.push({
            type: 'HouseholdCareEpisodeObserved',
            patientId,
            active,
            at: after.world.clock.now,
          });
      }
    }
    return events.length === 0
      ? effects
      : { ...effects, householdEvents: [...(effects.householdEvents ?? []), ...events] };
  }
  /**
   * W5 (Wave 0 seam, RFC W5 §6 S11): receive envelopes the civilization coordinator delivers, each
   * as one `system` commit at exactly its `deliverAt` (the coordinator advances the town there
   * first; a clock past it is `civ:delivery-overrun`). The same envelope id again is refused by
   * name and commits nothing (CA3); so is a kind no block has wired. One result per envelope.
   */
  receiveFederationEnvelopes(envelopes: readonly CivEnvelope[]): OpenToolResult[] {
    this.drainRecoveredBody();
    return envelopes.map((envelope) => {
      const requestId = `civ-envelope:${envelope.envelopeId}`;
      if (this.journal.lookup('system', requestId) !== undefined)
        return this.failure('civ-envelope-duplicate');
      const now = this.state.world.clock.now;
      if (envelope.deliverAt > now) return this.failure('envelope-not-due');
      if (envelope.deliverAt < now) return this.failure('civ:delivery-overrun');
      const receipt = receiveFederationEnvelope({
        state: this.state,
        manifest: this.manifest,
        definition: this.townDefinition,
        policies: this.policies(),
        envelope,
      });
      if (receipt.kind === 'refused') return this.failure(receipt.reason);
      return this.systemCommit(
        'system',
        requestId,
        'federation.receive',
        receipt.effects,
        { envelopeId: envelope.envelopeId, kind: envelope.kind },
        digest({ envelope }),
      );
    });
  }
  /** The envelopes sent in the commits `(from, to]`, each of which is read once. */
  private outbox = { from: 0, to: 0, entries: [] as OutboxEntry[] };
  /** The envelopes this town committed after journal sequence `sinceSequence`. Read-only. */
  committedOutbox(sinceSequence: number): OutboxEntry[] {
    if (sinceSequence < this.outbox.from || this.outbox.to === 0)
      this.outbox = { from: sinceSequence, to: sinceSequence, entries: [] };
    const { outbox } = this;
    for (; outbox.to < this.journal.commitCount; outbox.to += 256)
      outbox.entries.push(
        ...outboxOfCommits(this.journal.readCommits(outbox.to + 1, 256), outbox.to),
      );
    outbox.to = Math.min(outbox.to, this.journal.commitCount);
    return outbox.entries.filter((entry) => entry.sequence > sinceSequence);
  }
  /** Advances the clock, and settles whatever falls due on the way. */
  advanceTime(deltaMs: number, requestId: string): OpenToolResult {
    // scale-engine-v3: an advance settles every resident (O(N) by nature) and copies each table
    // once; E3's overlays there only add indirection (a command run from it opens its own). E4
    // narrows its declared resident-keyed events (arrivals).
    const engine = this.journal.engineV3;
    if (engine !== undefined && this.engineScope !== 'advance')
      return this.inEngine('advance', engine, () =>
        withOverlayDrafts(false, () =>
          withPreciseBatchNarrowing(engine.preciseBatchNarrowing, () =>
            this.advanceTime(deltaMs, requestId),
          ),
        ),
      );
    this.drainRecoveredBody();
    if (
      !Number.isSafeInteger(deltaMs) ||
      deltaMs < 1 ||
      deltaMs > 86_400_000 ||
      !validInformationId(requestId)
    )
      return this.failure('invalid-time-advance');
    const cached = this.journal.lookup('system', requestId);
    const fingerprint = digest({ deltaMs });
    if (cached !== undefined) {
      // Validate the request fingerprint before any recovery work; a conflicting cached request
      // must not trigger a settlement as a side effect.
      if (cached.fingerprint !== fingerprint) return this.failure('request-id-conflict');
      const beforeRevision = this.state.revision;
      return this.state.revision === beforeRevision
        ? cached.result
        : { ...cached.result, revision: this.state.revision };
    }
    // Household obligations due at this instant settle before any death at the same instant: the
    // living wallet pays or records arrears, and only then does the estate process the death.
    // Deaths due at the current instant (an earlier advance stopped there) come first.
    this.settleDeaths();
    this.settleOffices();
    this.settleAppointments();
    this.settleOfficeNotices();
    this.settleDecisions();
    this.settleRelief();
    this.settleLandPrices();
    this.settleTownLeases();
    this.settleSpoilage();
    this.settleOutside();
    this.settleDepreciation();
    this.servePassersBy();
    this.settleSettlement();
    this.settleTraffic();
    this.settleFreight();
    this.settleOnlineSales();
    this.settleMortgages();
    this.settleSuperiorAdvance();
    this.settleAgreements();
    this.settleServices();
    this.settleTerms();
    this.settleOrderConfirmations();
    this.settleVotingStandings();
    this.settleOutsideMarket();
    this.settleTownStats();
    const events: WorldEvent[] = [];
    let working = this.state;
    // One advance's time steps share the full-table copies: a table copied for the first step is
    // the one later steps write into. A body's death probes different end instants from the same
    // pre-step state (see `firstDeathInstant`), so a town with vitality keeps per-step copies.
    const stepTables =
      this.state.world.residentVitality === undefined ? new WeakSet<object>() : undefined;
    const requested = working.world.clock.now + deltaMs;
    if (!Number.isSafeInteger(requested)) return this.failure('invalid-time-target');
    // An advance ends at the midnight that counts who may vote, and at the next public-office
    // boundary (public-offices-v1): salaries and elections.
    let target = Math.min(
      requested,
      nextVotingCount(working) ?? requested,
      nextPublicOfficesBoundary(working.world.publicGovernance?.authority.offices) ?? requested,
      // town-stats-bulletin-v1 (gen2): publish one immutable bulletin every 2 simulated days.
      this.nextTownStatsBoundary(working) ?? requested,
      // gen2: a vote's deadline is counted and its decision carried out at that instant.
      this.nextDecisionBoundary(working) ?? requested,
      // resident-driven-provision-v1: enacted relief is decided on the world at its boundary.
      nextPublicReliefBoundary(working.world) ?? requested,
      // The full hour, when who is on the streets is listed anew.
      nextTrafficBoundary(working.world) ?? requested,
      // A lorry is there with goods somebody waits for.
      nextFreightArrival(working.world) ?? requested,
      // order-settlement-v2: a delivered order confirms itself on the world at its due instant.
      nextOrderConfirmationBoundary(working.world) ?? requested,
      // agreements-v1 (gen2): an offer lapses, an obligation falls due or its grace ends.
      nextAgreementBoundary(working) ?? requested,
      // service-orders-v1: a use right reaches its end or an order passes its deadline.
      nextServiceBoundary(working) ?? requested,
      // People on a building site are done with it, or with its material.
      nextSiteDone(working.world) ?? requested,
      // perishable-loss-v1: a town midnight, when a day's spoilage is taken.
      nextSpoilageBoundary(working, this.townDefinition?.gen2?.perishables) ?? requested,
      nextDepreciationBoundary(working, this.townDefinition?.gen2?.equipment) ?? requested,
      // The outside looks at the day that closed, or its visitors come to the rescue.
      nextOutsideBoundary(working, this.manifest) ?? requested,
      // Ordinary households: their town's day, and their rounds of the shops.
      nextSettlementBoundary(working, this.townDefinition) ?? requested,
      // passers-by-v1: a meal time, when people on the road stop at the town's counters.
      nextPassersByBoundary(working, this.townDefinition, this.dayLengthMs()) ?? requested,
      // online-trade-v1: the daily instant outside buyers settle online listings.
      (this.townDefinition?.gen2?.onlineTrade === undefined
        ? undefined
        : nextOnlineSaleBoundary(
            working.world.onlineTrade,
            this.townDefinition.gen2.onlineTrade,
            working.world.clock.now,
            this.dayLengthMs(),
          )) ?? requested,
      // outside-market-trader-v1: the outside's day is decided on the world at its boundary.
      requested,
      // resident-interrupts-v1: stop at a pending delivery checkpoint or a predicted threshold.
      nextBodyBoundary(
        working,
        undefined,
        this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
      ) ?? requested,
    );
    // An advance is recorded in the order it happened, across every family of events.
    const initialEffects: OpenSocietyEffects = {
      effectOrder: { version: 'ordered-society-effects-v1', entries: [] },
    };
    const batches: OpenSocietyEffects[] = [];
    const appendEffects = (batch: OpenSocietyEffects, apply = applyOpenSocietyEffects) => {
      batches.push(batch);
      // A loop, not push(...): one advance of a large town can exceed the engine's argument limit.
      for (const event of batch.worldEvents ?? []) events.push(event);
      working = apply(working, batch);
    };
    while (working.world.clock.now < target) {
      // The instant this iteration's cadences have already settled; W1 checkpoints enumerate the
      // boundaries in `(stepFrom, now]` so a step that jumps over one still runs it, once.
      const stepFrom = working.world.clock.now;
      const stepEventStart = events.length;
      // A hand-back point newly discovered inside this advance (a session starting part-way can
      // create one) ends the outer advance here, not just its internal step.
      const handBack = nextBodyBoundary(
        working,
        undefined,
        this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
      );
      if (handBack !== undefined && handBack > working.world.clock.now && handBack < target)
        target = handBack;
      let until = Math.min(
        target,
        // resident-interrupts-v1: a threshold or reflection point can fall inside a step too
        // (for example when a session starts part-way), so re-read it at every boundary.
        nextBodyBoundary(
          working,
          undefined,
          this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
        ) ?? target,
      );
      if (until > working.world.clock.now) {
        const before = working;
        // A step is a pure function of its end instant here: each is advanced at most once.
        const steps = new Map<number, ReturnType<typeof advanceTo>>();
        const stepTo = (to: number) => {
          let stepped = steps.get(to);
          if (stepped === undefined) steps.set(to, (stepped = advanceTo(to)));
          return stepped;
        };
        // resident-mood-v3: the residents' social situation at the step's start.
        const moodSocial = moodSocialByAgent(before, this.manifest, this.townDefinition);
        const advanceTo = (to: number) => {
          const step = dispatchOpenWorldCommand({
            state: before,
            manifest: this.manifest,
            policies: this.policiesFor(before.world),
            actorId: 'system',
            requestId: `${requestId}-step-${events.length}`,
            commandType: 'AdvanceSimulationTime',
            payload: { deltaMs: to - before.world.clock.now },
            ...(moodSocial === undefined ? {} : { moodSocialByAgent: moodSocial }),
            ...(before.childhood?.dependentBodies === 'not-simulated'
              ? { bodyDecayExemptAgentIds: new Set(wardsWithoutMind(before)) }
              : {}),
          });
          return { step, after: applyTimeStep(before, { worldEvents: step }, stepTables) };
        };
        let stepped = stepTo(until);
        // resident-vitality-v1: a body dies at the first millisecond its health is 0. Health only
        // falls while time passes, so that instant is unique; it is found from the dying bodies'
        // rates of loss and confirmed by stepping (`firstDeathInstant`: the instant halving the
        // step finds). The advance ends there and the death is committed at its own time,
        // whatever the length of the advance.
        const dying = residentsDueToDie(stepped.after.world);
        if (dying.length) {
          const healthOf = (world: WorldProjection) =>
            Object.fromEntries(
              dying.flatMap((id) => {
                const agent = world.agents[id];
                return agent === undefined ? [] : [[id, agent.physiology.health]];
              }),
            );
          const { at: dead } = firstDeathInstant({
            alive: before.world.clock.now,
            aliveHealth: healthOf(before.world),
            dead: until,
            watched: dying,
            tolerance: RESIDENT_DEATH_HEALTH_TOLERANCE,
            probe: (at) => {
              const world = stepTo(at).after.world;
              return { dies: residentsDueToDie(world).length > 0, health: healthOf(world) };
            },
          });
          if (dead < until) stepped = stepTo(dead);
          until = dead;
          target = dead;
        }
        appendEffects({ worldEvents: stepped.step }, () => stepped.after);
      }
      appendEffects(this.w1TransferEffects(working, requestId, events.length, stepFrom));
      // gen2 loan-due-settlement-v1: every bilateral loan settles at its due instants.
      // W3 cadences: one call point. Wave 0 returns nothing; a block fills its own entry.
      const w3CadenceEffects = advanceW3Cadences({
        state: working,
        manifest: this.manifest,
        requestId,
        from: stepFrom,
        now: working.world.clock.now,
      });
      if (w3CadenceEffects !== undefined) appendEffects(w3CadenceEffects);
      // W5 (Wave 0 seam, RFC W5 §6 S10): the domain cadence registry, right after W4 (W3 → W4 →
      // registry). Nothing runs unless live cadences and the entry's own key are both on.
      const domainCadenceEffects = advanceDomainCadences({
        state: working,
        manifest: this.manifest,
        policies: () => this.policiesFor(working.world),
        requestId,
        from: stepFrom,
        now: working.world.clock.now,
      });
      if (domainCadenceEffects !== undefined) appendEffects(domainCadenceEffects);
      // Circuit A (enterprise-policy-v1): unified 6-hour auto-restock & shelf cadence for both
      // private enterprises and state-owned utilities. No-op when neither exists.
      const restockCadenceEffects = advanceEnterpriseRestockCadences({
        state: working,
        manifest: this.manifest,
        requestId,
        from: stepFrom,
        now: working.world.clock.now,
      });
      if (restockCadenceEffects !== undefined) appendEffects(restockCadenceEffects);
      // Batch B2 (enterprise-org-v1): piecework output bonuses + standing B2B supply contracts.
      const orgCadenceEffects = advanceEnterpriseOrgCadences({
        state: working,
        manifest: this.manifest,
        requestId,
        emittedEvents: events,
        emittedStartIndex: stepEventStart,
      });
      if (orgCadenceEffects !== undefined) appendEffects(orgCadenceEffects);
      if (until <= this.state.world.clock.now) throw new Error('advance-clock-stalled');
    }
    const advanceEffects = mergeEffectsInOrder(initialEffects, batches);
    const next = working;
    const experiences = [
      ...worldExperiences(this.state, events),
      ...(advanceEffects.experiences ?? []),
    ];
    const residents = new Map<string, ResidentRuntimeState>(
      (advanceEffects.residents ?? []).map((r) => [r.actorId, r]),
    );
    for (const actorId of Object.keys(next.residents)) {
      if (suppressActivityCompletedWake(next, actorId)) continue;
      const oldActivity = this.state.world.activityTimeByAgent[actorId];
      if (
        oldActivity !== undefined &&
        oldActivity.availableAt > this.state.world.clock.now &&
        oldActivity.availableAt <= next.world.clock.now
      ) {
        const resident = next.residents[actorId]!;
        // The exact end, not the end of whichever advance crossed it.
        residents.set(actorId, {
          ...resident,
          nextWakeAt: oldActivity.availableAt,
          wakeReason: `activity-completed:${oldActivity.activity}`,
        });
      }
    }
    const reminders = Object.values(next.reminders)
      .filter((reminder) => !reminder.done && reminder.at <= next.world.clock.now)
      .map((reminder) => ({ ...reminder, done: true }));
    for (const reminder of reminders) {
      const resident = residents.get(reminder.ownerId) ?? next.residents[reminder.ownerId];
      if (resident !== undefined)
        residents.set(reminder.ownerId, {
          ...resident,
          nextWakeAt: reminder.at,
          wakeReason: `reminder:${reminder.text}`,
        });
      experiences.push({
        id: `reminder-${reminder.id}`,
        ownerId: reminder.ownerId,
        at: reminder.at,
        kind: 'observation',
        summary: `Your reminder: ${reminder.text}`,
        sourceIds: [reminder.id],
        people: [],
        provenance: 'firsthand',
      });
    }
    // Passive per-cadence progress is recorded as its outcome: one event, not one per resident,
    // kind and cadence.
    const recorded = compactPassiveTime({
      state: this.state,
      effects: advanceEffects,
      settled: next,
      simulationId: this.manifest.simulationId,
      id: `time-${digest(['system', requestId]).slice(0, 32)}`,
    });
    const advanceBase = {
      ...recorded,
      experiences,
      residents: [...residents.values()],
      reminders,
      ...(recorded.worldSequenceThrough === undefined
        ? {}
        : { worldSequenceThrough: recorded.worldSequenceThrough }),
    };
    const afterAdvance: OpenSocietyState = {
      ...next,
      residents: {
        ...next.residents,
        ...Object.fromEntries(
          (advanceBase.residents ?? []).map((resident) => [resident.actorId, resident]),
        ),
      },
    };
    const reconciledAdvance = this.reconcileStarted(advanceBase, afterAdvance);
    const withCare = this.withCareEpisodeEvents(afterAdvance, reconciledAdvance);
    const afterForInterrupt =
      withCare === reconciledAdvance ? afterAdvance : applyOpenSocietyEffects(this.state, withCare);
    const advanced = this.commitToJournal({
      actorId: 'system',
      requestId,
      fingerprint,
      capability: 'system.advance-time',
      // Collective deadlines can address residents too.
      effects: withInterruptSignals(
        this.state,
        this.manifest.policy,
        withCare,
        'system',
        next.world.clock.now,
        afterForInterrupt,
        this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
        this.dueIndexes,
        this.policies().firmRecipes,
        this.manifest,
      ),
      result: {
        ok: true,
        data: {
          eventCount: recorded.worldEvents?.length ?? 0,
          ...(target < requested ? { shortenedFrom: requested } : {}),
        },
        revision: this.state.revision + 1,
        simulationTime: next.world.clock.now,
      },
    });
    this.settleDeaths();
    this.settleOffices();
    this.settleAppointments();
    this.settleOfficeNotices();
    this.settleDecisions();
    this.settleRelief();
    this.settleLandPrices();
    this.settleTownLeases();
    this.settleSpoilage();
    this.settleOutside();
    this.settleDepreciation();
    this.settleFreight();
    this.servePassersBy();
    this.settleSettlement();
    this.settleOnlineSales();
    this.settleMortgages();
    this.settleSuperiorAdvance();
    this.settleAgreements();
    this.settleServices();
    this.settleTerms();
    this.settleOrderConfirmations();
    this.settleVotingStandings();
    this.settleOutsideMarket();
    this.settleLifeCourse();
    this.settleAging();
    this.settlePregnancies();
    this.settleWardCare();
    this.settleWardSupport();
    this.settleBodySurvival();
    this.settleBodySleep();
    this.settleLowCashReminders();
    this.settleTownStats();
    // Fire due routine occurrences first: they only record `routine.fired` and a bound body
    // intent, which the one body executor then carries out at this same boundary.
    this.fireDueRoutines();
    this.runDueBody();
    this.settleLifeAfterAdvance();
    return advanced;
  }
  /**
   * childhood-v1: growing old (wiring audit P0-9: the aging laws had tests and no caller). Once a
   * town day, each living resident's health falls by the age law's daily decline, and one draw
   * from the town's seed against the day's age hazard may end a life (its health to 0; the body
   * then dies as any body does, its estate settled). Deterministic: a replay draws the same.
   */
  private settleAging(): void {
    const ledger = this.state.lifeCourse;
    if (ledger === undefined || this.state.childhood === undefined) return;
    const day = dayLengthOf(this.policies());
    const at = this.state.world.clock.now;
    const dayIndex = Math.floor(at / day);
    if (dayIndex < 1) return;
    const requestId = `aging:${dayIndex}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const events: WorldEvent[] = [];
    const died: string[] = [];
    const ended: string[] = [];
    for (const id of Object.keys(ledger.residents).sort()) {
      const agent = this.state.world.agents[id];
      if (agent === undefined || this.state.residents[id]?.gone !== undefined) continue;
      if (agent.physiology.health <= 0) continue;
      // Dependents are not simulated item by item (`childhood.dependentBodies`): no decline, no death.
      if (
        this.state.childhood?.dependentBodies === 'not-simulated' &&
        ledger.residents[id]?.brain === 'none'
      )
        continue;
      const age = residentAgeDays(ledger, id, at);
      const decline = healthDeclinePerDay(age, ledger.aging);
      const roll = createSeededRandom(
        `${this.manifest.seed}:mortality:${id}:${dayIndex}`,
      ).nextFloat();
      const dies = mortalityDrawKills(roll, mortalityHazardPerDay(age, ledger.aging));
      const health = dies ? 0 : Math.max(0, agent.physiology.health - decline);
      if (health === agent.physiology.health) continue;
      if (dies) died.push(id);
      if (health === 0) ended.push(id);
      events.push(
        createEventEnvelope({
          id: `${requestId}:${id}`,
          simulationId: this.manifest.simulationId,
          type: 'PhysiologyChanged' as const,
          occurredAt: at,
          sequence: this.state.worldSequence + 1 + events.length,
          payload: {
            agentId: agent.agentId,
            previous: agent.physiology,
            next: { ...agent.physiology, health },
            reason: health === 0 ? 'old-age' : 'aging',
          },
        }),
      );
    }
    this.systemCommit(
      'system',
      requestId,
      'life-course.aging',
      { worldEvents: events },
      {
        day: dayIndex,
        declined: events.length - died.length,
        ...(died.length === 0 ? {} : { endOfLife: died }),
      },
    );
    if (ended.length > 0) this.settleDeaths();
  }
  /**
   * childhood-v1: a pregnancy as lived (wiring audit P0-9: its cost and its labour capacity were
   * recorded at the start and never applied). The carrier works at the pregnancy's capacity until
   * the birth (`ResidentLaborCapacityChanged`), and pays each whole day's prenatal care and
   * nutrition from their own account (a charge to medical services, the same money path as a
   * consultation); a day they cannot pay is left unpaid. One system commit per change.
   */
  private settlePregnancies(): void {
    const ledger = this.state.lifeCourse;
    if (ledger === undefined || this.state.childhood === undefined) return;
    const at = this.state.world.clock.now;
    const day = dayLengthOf(this.policies());
    const expecting = Object.values(ledger.pregnancies).filter((p) => p.status === 'expecting');
    const carriers = new Set(expecting.map((p) => p.carryingPartnerId));
    const capacity = (id: string, multiplier: number, reason: 'pregnancy' | 'birth') => {
      const requestId = `labor-capacity:${id}:${reason}:${at}`;
      if (this.journal.lookup('system', requestId) !== undefined) return;
      const event = createEventEnvelope({
        id: requestId,
        simulationId: this.manifest.simulationId,
        type: 'ResidentLaborCapacityChanged' as const,
        occurredAt: at,
        sequence: this.state.worldSequence + 1,
        payload: { residentId: id, multiplier, reason, at },
      });
      this.systemCommit(
        'system',
        requestId,
        'life-course.labor-capacity',
        { worldEvents: [event] },
        {
          residentId: id,
          multiplier,
          reason,
        },
      );
    };
    for (const pregnancy of expecting) {
      const carrier = pregnancy.carryingPartnerId;
      const agent = this.state.world.agents[carrier];
      if (agent === undefined || this.state.residents[carrier]?.gone !== undefined) continue;
      if ((readAgentLaborCapacity(agent) ?? 1) !== pregnancy.laborCapacityMultiplier)
        capacity(carrier, pregnancy.laborCapacityMultiplier, 'pregnancy');
      // Days lived in the town's records: a pregnancy the opening carries is charged from then.
      const from = Math.max(pregnancy.startedAt, this.manifest.initialWorld.clock.now);
      const days = Math.floor((at - from) / day);
      for (let d = 1; d <= days; d++) {
        const requestId = `prenatal:${pregnancy.pregnancyId}:${Math.floor(from / day) + d}`;
        if (this.journal.lookup('system', requestId) !== undefined) continue;
        const payer = this.state.world.agents[carrier]!;
        const cost = Math.round(pregnancy.dailyCost);
        if (cost <= 0 || payer.balance < cost) continue;
        const event = createEventEnvelope({
          id: requestId,
          simulationId: this.manifest.simulationId,
          type: 'MedicalTreatmentCharged' as const,
          occurredAt: at,
          sequence: this.state.worldSequence + 1,
          payload: {
            agentId: payer.agentId,
            amount: cost,
            previousBalance: payer.balance,
            nextBalance: payer.balance - cost,
            reason: 'prenatal-care',
          },
        });
        this.systemCommit(
          'system',
          requestId,
          'life-course.prenatal-care',
          { worldEvents: [event] },
          {
            pregnancyId: pregnancy.pregnancyId,
            day: d,
            amount: cost,
          },
        );
      }
    }
    // The birth (or a pregnancy otherwise ended) restores the carrier's capacity.
    for (const agent of Object.values(this.state.world.agents))
      if (readAgentLaborCapacity(agent) !== undefined && !carriers.has(agent.agentId))
        capacity(agent.agentId, 1, 'birth');
  }
  /**
   * childhood-v1 (`guardian-household-routine-v1`): at this instant each child without a mind who
   * is getting hungry is fed by their guardian in person, from the household's food or bought with
   * the guardian's money; one system commit per child fed. A guardian away or without food or
   * money commits nothing: the child stays hungry, which their family and the people there see.
   */
  private settleWardCare(): void {
    if (this.state.childhood === undefined) return;
    const at = this.state.world.clock.now;
    for (const wardId of wardsWithoutMind(this.state)) {
      const requestId = `ward-care:${at}:${wardId}`;
      if (this.journal.lookup('system', requestId) !== undefined) continue;
      const cared = careForWard({
        state: this.state,
        manifest: this.manifest,
        policies: this.policies(),
        definition: this.townDefinition,
        wardId,
        requestId,
      });
      if (cared === undefined || (cared.effects.worldEvents ?? []).length === 0) continue;
      this.systemCommit('system', requestId, 'household.ward-care', cared.effects, {
        wardId,
        outcome: cared.outcome,
        ...(cared.guardianId === undefined ? {} : { guardianId: cared.guardianId }),
        ...(cared.commodity === undefined ? {} : { commodity: cared.commodity }),
        ...(cared.portions === undefined ? {} : { portions: cared.portions }),
        ...(cared.offerId === undefined ? {} : { offerId: cared.offerId }),
        ...(cared.sellerId === undefined ? {} : { sellerId: cared.sellerId }),
        ...(cared.sellerEnterpriseId === undefined
          ? {}
          : { sellerEnterpriseId: cared.sellerEnterpriseId }),
      });
    }
  }
  /**
   * ward-support-v1 (`childhood.support`): once a day, the keep of each child without a mind is
   * bought by their guardian at a local food counter (the shop is paid), or recorded as a debt the
   * guardian owes when they cannot pay. One system commit per child and day.
   */
  private settleWardSupport(): void {
    if (this.state.childhood?.support === undefined) return;
    const at = this.state.world.clock.now;
    const dayMs = this.dayLengthMs();
    const dayIndex = Math.floor(at / dayMs);
    if (dayIndex <= this.wardSupportDay) return;
    this.wardSupportDay = dayIndex;
    for (const wardId of wardsWithoutMind(this.state)) {
      const requestId = `ward-support:${dayIndex}:${wardId}`;
      if (this.journal.lookup('system', requestId) !== undefined) continue;
      const kept = supportForWard({
        state: this.state,
        manifest: this.manifest,
        policies: this.policies(),
        definition: this.townDefinition,
        wardId,
        dayIndex,
        requestId,
        dayMs,
      });
      if (kept === undefined) continue;
      this.systemCommit('system', requestId, 'household.ward-support', kept.effects, {
        wardId,
        guardianId: kept.guardianId,
        outcome: kept.outcome,
        cents: kept.cents,
      });
    }
  }
  /**
   * Body-layer daily eating for generation-2 residents with a simulated mind: eats from own
   * inventory or buys from a stocked local town counter (falling back to outside market only when
   * no local seller has food) when satiety falls below the resident's eat tolerance. Only runs
   * when `childhood` (gen2) is enabled so v0/gen-1 towns stay byte-identical.
   */
  private settleBodySurvival(): void {
    if (this.state.childhood === undefined) return;
    const at = this.state.world.clock.now;
    const requestId = `body-meals:${at}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const ids = Object.keys(this.state.residents).sort((a, b) => a.localeCompare(b, 'en'));
    // One commit per settlement instant: each resident's meal still runs on the state the
    // previous one left, through the ordinary world commands, and all their events are applied
    // together. A town of dozens of residents otherwise appends one journal line, hash chain and
    // replay per resident per boundary for what is one passive survival settlement.
    let working = this.state;
    const worldEvents: WorldEvent[] = [];
    const meals: {
      readonly residentId: string;
      readonly outcome: string;
      readonly commodity?: string;
      readonly portions?: number;
      readonly offerId?: string;
      readonly sellerId?: string;
      readonly sellerEnterpriseId?: string;
    }[] = [];
    for (const residentId of ids) {
      if (this.journal.lookup('system', `body-meal:${at}:${residentId}`) !== undefined) continue;
      const meal = bodyEatForResident({
        state: working,
        manifest: this.manifest,
        policies: this.policies(),
        residentId,
        requestId: `body-meal:${at}:${residentId}`,
      });
      const events = meal?.effects.worldEvents ?? [];
      if (meal === undefined || events.length === 0) continue;
      // bodyEatForResident already applied its own effects while choosing the meal.
      working = meal.state;
      for (const event of events) worldEvents.push(event);
      meals.push({
        residentId,
        outcome: meal.outcome,
        ...(meal.commodity === undefined ? {} : { commodity: meal.commodity }),
        ...(meal.portions === undefined ? {} : { portions: meal.portions }),
        ...(meal.offerId === undefined ? {} : { offerId: meal.offerId }),
        ...(meal.sellerId === undefined ? {} : { sellerId: meal.sellerId }),
        ...(meal.sellerEnterpriseId === undefined
          ? {}
          : { sellerEnterpriseId: meal.sellerEnterpriseId }),
      });
    }
    if (meals.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'body.daily-meal',
      { worldEvents },
      meals.length === 1 ? meals[0]! : { residents: meals },
    );
  }
  /**
   * Body-layer sleep (the sleep side of `settleBodySurvival`): a child without a mind sleeps at
   * night and when tired; a resident with a mind is put to bed at the floor above exhaustion. Only
   * runs when `childhood` (gen2) is enabled so v0/gen-1 towns stay byte-identical.
   */
  private settleBodySleep(): void {
    if (this.state.childhood === undefined) return;
    const at = this.state.world.clock.now;
    const requestId = `body-sleeps:${at}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const ids = Object.keys(this.state.residents).sort((a, b) => a.localeCompare(b, 'en'));
    // One commit per settlement instant, as for meals: each resident keeps the same ordinary
    // AgentSleep command and request id, while the journal write is shared.
    let working = this.state;
    const worldEvents: WorldEvent[] = [];
    const sleeps: {
      readonly residentId: string;
      readonly outcome: 'slept';
      readonly seconds: number;
    }[] = [];
    for (const residentId of ids) {
      if (this.journal.lookup('system', `body-sleep:${at}:${residentId}`) !== undefined) continue;
      const slept = bodySleepForResident({
        state: working,
        manifest: this.manifest,
        policies: this.policies(),
        residentId,
        requestId: `body-sleep:${at}:${residentId}`,
      });
      const events = slept?.effects.worldEvents ?? [];
      if (slept === undefined || events.length === 0) continue;
      working = applyOpenSocietyEffects(working, slept.effects);
      for (const event of events) worldEvents.push(event);
      sleeps.push({ residentId, outcome: slept.outcome, seconds: slept.seconds });
    }
    if (sleeps.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'body.sleep',
      { worldEvents },
      sleeps.length === 1 ? sleeps[0]! : { residents: sleeps },
    );
  }
  /**
   * `life-course-v2`: advance the age laws at this instant and post Track V's pension for a
   * retirement the checkpoint records. The ledger fold and the transfer are ordinary commits; a
   * town without the feature has no `lifeCourse` state and this returns without a commit.
   */
  private settleLifeCourse(): void {
    const lifeCourse = this.state.lifeCourse;
    if (lifeCourse === undefined) return;
    const definition = this.townDefinition;
    const policy = definition === undefined ? undefined : lifeCourseV2PolicyOf(definition);
    if (definition === undefined || policy === undefined) return;
    const at = this.state.world.clock.now;
    const requestId = `life-course:${at}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const ages = (this.countyAgeDays ??= openingAgeDays(this.manifest));
    const checkpoint = checkpointLifeCourse({
      policy,
      state: lifeCourse,
      world: this.state.world,
      now: at,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
      pension: createDefinitionPensionPort({
        schedule: (this.pensionSchedule ??= pensionScheduleForTerms(policy.terms)),
      }),
      // A founding resident's measured age is their opening age plus the whole days since the
      // opening: without the elapsed days nobody founded with the town would ever cross a stage,
      // brain or retirement threshold.
      measuredAgeDaysOf: (residentId) => {
        const opening = ages[residentId];
        if (opening === undefined) return undefined;
        const elapsed = at - this.manifest.initialWorld.clock.now;
        return opening + Math.max(0, Math.floor(elapsed / policy.aging.dayLengthMs));
      },
    });
    const events: WorldEvent[] = [...checkpoint.events];
    const newResidents: ResidentRuntimeState[] = [];
    const newIdentities: ResidentIdentity[] = [];
    // Births: a pregnancy whose due instant has passed becomes a body, a registration and a
    // statutory guardianship. The family names the guardian; code decides neither birth nor who.
    for (const due of checkpoint.birthsDue) {
      const pregnancy = checkpoint.state.pregnancies[due.pregnancyId];
      if (pregnancy === undefined) continue;
      const newbornId = birthResidentId(due.pregnancyId);
      // A newborn is known by family until named: 「罗秀兰家的孩子」, never by the record id.
      const parent = residentIdentity(this.state, this.manifest, due.partnerIds[0])?.displayName;
      // The next one, while the first still goes by it: 「罗秀兰家的二娃」.
      const borne = new Set([
        ...Object.keys(this.state.world.agents).map(
          (id) => residentIdentity(this.state, this.manifest, id)?.displayName,
        ),
        ...newIdentities.map(({ displayName }) => displayName),
      ]);
      const newbornName =
        parent === undefined
          ? '新生儿'
          : (['孩子', '二娃', '三娃', '四娃', '五娃']
              .map((what) => `${parent}家的${what}`)
              .find((name) => !borne.has(name)) ?? `${parent}家的小娃`);
      const birth = completeBirth({
        pregnancy,
        nowMs: at,
        newbornId,
        guardianId: due.guardianId,
        birthId: `birth:${due.pregnancyId}`,
      });
      if (!birth.accepted) continue;
      const home =
        this.state.world.agents[due.partnerIds[0]]?.residenceLocationId ??
        this.state.world.agents[due.partnerIds[1]]?.residenceLocationId ??
        null;
      const born = createEventEnvelope({
        id: `${requestId}:born:${newbornId}`,
        simulationId: this.manifest.simulationId,
        type: 'ResidentBorn' as const,
        occurredAt: at,
        sequence: this.state.worldSequence + 1 + events.length,
        payload: {
          residentId: newbornId,
          at,
          change: 'born' as const,
          stage: 'infant' as const,
          partnerIds: [due.partnerIds[0], due.partnerIds[1]],
          pregnancyId: due.pregnancyId,
          birthId: birth.registration.birthId,
          guardianId: birth.registration.guardianId,
          newResident: {
            residentId: newbornId,
            displayName: newbornName,
            householdId: due.householdId,
            // Born at home: a child with no place cannot be fed, found or cared for.
            locationId: home,
            residenceLocationId: home,
          },
        },
      });
      events.push(born);
      events.push(
        createEventEnvelope({
          id: `${requestId}:guardianship:${newbornId}`,
          simulationId: this.manifest.simulationId,
          type: 'GuardianshipEstablished' as const,
          occurredAt: at,
          sequence: this.state.worldSequence + 1 + events.length,
          payload: {
            residentId: newbornId,
            at,
            change: 'guardianship-established' as const,
            guardianId: birth.registration.guardianId,
            wardId: newbornId,
          },
        }),
      );
      // The identity an opening infant has: a dependent, whose acquaintances are their family.
      newIdentities.push({
        id: newbornId,
        displayName: newbornName,
        background: 'dependent',
        acquaintances: [...due.partnerIds],
      });
      newResidents.push({
        actorId: newbornId,
        lastTurnOrdinal: 0,
        nextWakeAt: at,
        wakeReason: 'birth',
        unreadMessageIds: [],
      });
    }
    // Periodic pension: every schedule boundary at or after retirement and at or before now is
    // paid once, keyed by (schedule, period, beneficiary) in the committed projection.
    const schedule = (this.pensionSchedule ??= pensionScheduleForTerms(policy.terms));
    const postings = transferScheduleProjectionOf(this.state.world)?.postings ?? {};
    for (const record of Object.values(checkpoint.state.retirements).sort((a, b) =>
      a.residentId.localeCompare(b.residentId, 'en'),
    )) {
      if (record.pensionElsewhere === true) continue;
      if (this.state.world.agents[record.residentId] === undefined) continue;
      const cohort = pensionCohortFor({
        schedule,
        insuranceClass: 'standard',
        ageDays: record.ageDays,
      });
      if (cohort === undefined) continue;
      const periodMs = cohort.periodDays * 86_400_000;
      for (let index = 0; index < 240; index += 1) {
        const dueAt = record.retiredAt + index * periodMs;
        if (dueAt > at) break;
        const plan = planPensionTransfer({
          schedule,
          scheduleId: record.pensionScheduleId,
          residentId: record.residentId,
          insuranceClass: 'standard',
          ageDays: record.ageDays,
          retiredAt: record.retiredAt,
          at: dueAt,
          projection: this.state.world,
          simulationId: this.manifest.simulationId,
          requestId: `${requestId}:pension:${record.residentId}:${index}`,
          nextSequence: this.state.worldSequence + 1 + events.length,
        });
        if (!plan.accepted) continue;
        const period = plan.event.payload.period;
        const key = `${record.pensionScheduleId}|${period}|${record.residentId}`;
        if (postings[key] !== undefined) continue;
        events.push(plan.event);
      }
    }
    if (events.length === 0 && newResidents.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.life-course',
      {
        ...(events.length === 0 ? {} : { worldEvents: events }),
        ...(newResidents.length === 0 ? {} : { residents: newResidents }),
        ...(newIdentities.length === 0 ? {} : { arrivals: newIdentities }),
      },
      {
        at,
        events: events.map((event) => event.type),
        births: events.filter((event) => event.type === 'ResidentBorn').length,
        retirements: events.filter((event) => event.type === 'ResidentRetired').length,
        pensions: events.filter((event) => event.type === 'TransferSchedulePosted').length,
      },
    );
  }
  /**
   * Track H's remind-only low-cash scan at a time advance: one private reminder per firm below the
   * definition's threshold, no closure and no other consequence. The projection's last-reminded
   * instant dedupes a repeated scan at the same moment; a town without the policy commits nothing.
   */
  private settleLowCashReminders(): void {
    const policy = this.townDefinition.w2?.lowCashReminder;
    if (policy === undefined || policy.mode !== 'remind-only') return;
    const at = this.state.world.clock.now;
    const requestId = `low-cash-reminders:${at}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const result = handleLowCashReminderScanCommand({
      command: {
        id: requestId,
        simulationId: this.manifest.simulationId,
        issuedAt: at,
        payload: {},
      },
      projection: this.state.world,
      policy,
      nextSequence: this.state.worldSequence + 1,
    });
    if (result.status !== 'accepted' || result.events.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.low-cash-reminders',
      {
        worldEvents: result.events,
      },
      { at, reminders: result.events.length },
    );
  }
  /**
   * resident-vitality-v1: everyone whose health has reached 0 dies at this instant, in one system
   * commit. Their departure (world events from `prepareResidentDeath`) ends their activities and
   * places their cash and goods in estate custody, and the estate is settled at once by the public
   * rule (`prepareResidentEstateSettlement`): what was open with them is closed, debts are paid,
   * the rest passes to the public. From the same instant they stop counting in collectives,
   * groups and proposals. Their runtime record keeps the time and cause, their running
   * opportunity and plan end and their reminders are done. Nobody is woken: the death is a public
   * fact others find through their own reads, and a resident whose dealings with them were closed
   * finds it in their own record. Nothing happens when nobody is due, which is always the case
   * without the policy.
   */
  private settleDeaths(): void {
    const due = residentsDueToDie(this.state.world);
    if (!due.length) return;
    // One eligibility snapshot for the whole simultaneous batch: a beneficiary who is also due to
    // die in this same instant does not receive assets before their own turn.
    const at = this.state.world.clock.now;
    const threshold = this.policies().sleepDeprivation?.energyThreshold ?? 0;
    // A town can settle two death waves at the same instant (an illness death at the boundary,
    // then an aging death right after); each batch is keyed by its dead residents and their causes
    // so the second commit does not collide with the first one's request id. The digest keeps the
    // id short and inside the population-event id alphabet while still distinguishing batches.
    const deathKeys = due.map((actorId) => {
      const agent = this.state.world.agents[actorId]!;
      const cause = agent.deathCause ?? residentDeathCause(agent.physiology, threshold);
      return `${actorId}:${cause}`;
    });
    const requestId = `death-${at}:${digest(deathKeys).slice(0, 24)}`;
    const { effects, deaths } = effectsOfDeaths({
      state: this.state,
      manifest: this.manifest,
      definition: this.townDefinition,
      requestId,
      exhaustionEnergyThreshold: threshold,
      dead: due,
    });
    this.systemCommit('system', requestId, 'system.death', effects, { at, deaths });
  }
  /**
   * public-offices-v1: at an office boundary (a daily salary settlement or an election close), or
   * when a holder has died, commits the settlement in one system commit: salaries paid from the
   * treasury (what it cannot pay lapses), seats a death emptied, and the elections that close.
   * Re-decided on replay from the same state. Nobody is woken: seats and results are public facts
   * residents find in their context. Nothing happens without the policy.
   */
  private settleOffices(): void {
    const at = this.state.world.clock.now;
    const requestId = `offices-${at}-${this.state.revision}`;
    const event = publicOfficesSettledEvent({
      projection: this.state.world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    if (event?.type !== 'PublicOfficesSettled') return;
    const s = event.payload.settlement;
    this.systemCommit(
      'system',
      requestId,
      'system.offices',
      { worldEvents: [event] },
      {
        at,
        policyVersion: s.policyVersion,
        elections: s.elections.map((e) => ({ officeId: e.officeId, winnerId: e.winnerId })),
        vacated: s.vacated.map((v) => v.officeId),
        salariesPaid: s.salaries.reduce((sum, p) => sum + p.paid, 0),
        salariesLapsed: s.salaries.reduce((sum, p) => sum + p.lapsed, 0),
      },
    );
  }
  /**
   * public-offices-v4: at the office boundary, after salaries and elections, every published act
   * whose deadline has arrived is re-decided on this world and recorded in force or lapsed. One
   * system commit carries all of them in act-id order; the next event was computed on the state
   * after the previous one. Nothing happens when no act is due.
   */
  private settleOfficeNotices(): void {
    const at = this.state.world.clock.now;
    const requestId = `office-notices-${at}-${this.state.revision}`;
    const policies = this.policiesFor(this.state.world);
    const catalogs = publicTermsCatalogsOf(policies);
    const events = publicOfficeNoticesDueEvents({
      projection: this.state.world,
      actorId: 'system',
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
      standingPolicies: policies,
      ...(catalogs === undefined ? {} : { catalogs }),
      ...(this.townDefinition.gen2?.townRules === undefined
        ? {}
        : { townRules: this.townDefinition.gen2.townRules }),
    });
    if (events.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.office-notices',
      { worldEvents: events },
      {
        at,
        notices: events.length,
      },
    );
  }
  /**
   * town-voice-v1 (gen2): a seat with no holder (the opening, a death, a recall) is given to an
   * acting holder by the county until the next vote; the households choose the permanent one. The
   * pick (`gen2/townVoice.ts`) is by the county's rough read and its hard conditions, one system
   * commit per seat, with a notice (告示) the town reads. The code never removes or reviews anyone.
   */
  private settleAppointments(): void {
    const rules = this.townDefinition.gen2?.governance?.appointments;
    if (rules === undefined) return;
    for (const rule of rules) {
      const now = this.state.world.clock.now;
      const offices = this.state.world.publicGovernance?.authority.offices;
      const seat = offices?.seats[rule.officeId];
      if (offices === undefined || seat === undefined) continue;
      if (seat.holder !== undefined || seat.elect !== undefined) continue;
      const title = offices.offices.find((o) => o.id === rule.officeId)?.title ?? rule.officeId;
      const residentId = pickAppointee(
        this.state,
        this.manifest,
        rule,
        now,
        recalledFrom(this.state, rule.officeId),
      );
      if (residentId === undefined) continue;
      const name =
        residentIdentity(this.state, this.manifest, residentId)?.displayName ?? residentId;
      const note = `县里指定 ${name} 暂代${title}，到下一次投票为止`;
      const requestId = `appoint-${rule.officeId}-${now}-${residentId}`;
      const event = publicOfficeAppointedEvent({
        projection: this.state.world,
        simulationId: this.manifest.simulationId,
        requestId,
        nextSequence: this.state.worldSequence + 1,
        officeId: rule.officeId,
        residentId,
        change: 'filled',
        note,
      });
      this.systemCommit(
        'system',
        requestId,
        'system.appointment',
        { worldEvents: [event] },
        { officeId: rule.officeId, residentId, change: 'filled', note },
      );
    }
    this.settleRecusals();
  }
  /**
   * A judge does not hear a case they are a party to, that of a firm they run, or any while they
   * are away: the county names somebody else for that one case, by the same rule it fills an empty
   * seat with. Without this such a case waited for another judge, whom no vote or appointment has
   * to bring.
   */
  private settleRecusals(): void {
    const { agreements } = this.state;
    if (agreements === undefined || agreements.openCases.length === 0) return;
    const rule = this.townDefinition.gen2?.governance?.appointments.find((one) =>
      this.state.world.publicGovernance?.authority.offices?.offices
        .find((office) => office.id === one.officeId)
        ?.actions.includes('rule-case'),
    );
    if (rule === undefined) return;
    const now = this.state.world.clock.now;
    for (const id of agreements.openCases) {
      const kase = agreements.cases[id]!;
      const judge = caseJudgeOf(this.state.world, kase);
      if (kase.judgeKind !== 'court' || (judge !== undefined && sitsHere(this.state.world, judge)))
        continue;
      const acting = pickAppointee(
        this.state,
        this.manifest,
        rule,
        now,
        new Set([
          ...recalledFrom(this.state, rule.officeId),
          ...[kase.filerId, kase.respondentId].map((party) =>
            personOfParty(this.state.world, party),
          ),
        ]),
      );
      if (acting === undefined) continue;
      this.systemCommit(
        'system',
        `recusal-${id}-${now}-${acting}`,
        'system.appointment',
        { agreementEvents: [referCase(kase, acting)] },
        { caseId: id, residentId: acting },
      );
    }
  }
  /** The next 2-day boundary when the town publishes its periodic statistics bulletin. */
  private nextTownStatsBoundary(state: OpenSocietyState): number | undefined {
    const stats = state.townStats;
    if (stats === undefined) return undefined;
    const dueAt = stats.periodStartAt + stats.periodDays * this.dayLengthMs();
    return dueAt > state.world.clock.now ? dueAt : undefined;
  }
  /**
   * town-stats-bulletin-v1 (gen2): every 2 simulated days, publish one immutable statistics
   * bulletin from committed state and post it to the town square board (`app-community`).
   */
  private settleTownStats(): void {
    const stats = this.state.townStats;
    if (stats === undefined) return;
    const dueAt = stats.periodStartAt + stats.periodDays * this.dayLengthMs();
    if (this.state.world.clock.now < dueAt) return;
    const now = this.state.world.clock.now;
    const lasts = purseLasts(this.state);
    const bulletin = buildTownStatsBulletin({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      periodEndAt: now,
    });
    const informationEvents =
      this.state.information.spaces['app-community'] === undefined
        ? []
        : (() => {
            const decision = decideInformationCommand({
              state: this.state.information,
              actorId: CITY_SERVICES_AUTHOR,
              at: now,
              command: {
                type: 'file.create',
                spaceId: 'app-community',
                path: `town-stats-p${bulletin.period}.md`,
                title: `第 ${bulletin.period} 期镇统计公报（第 ${bulletin.fromDay}–${bulletin.toDay} 天）`,
                content: `${formatTownStatsNotice(bulletin)}${lasts === undefined ? '' : `\n- 镇库：${lasts}`}`,
                tags: ['统计公报', '告示'],
              },
              policy: this.manifest.informationPolicy,
              agentExists: (id) =>
                id === CITY_SERVICES_AUTHOR || Object.hasOwn(this.state.world.agents, id),
            });
            return decision.accepted ? decision.events : [];
          })();
    const requestId = `town-stats-p${bulletin.period}-${now}`;
    this.systemCommit(
      'system',
      requestId,
      'system.town-stats',
      {
        townStatsBulletin: bulletin,
        ...(informationEvents.length > 0 ? { informationEvents } : {}),
      },
      {
        period: bulletin.period,
        periodStartAt: bulletin.periodStartAt,
        periodEndAt: bulletin.periodEndAt,
      },
    );
  }
  /**
   * The county transfers a resident into a public office (appointed-governance-v1), replacing the
   * sitting holder. Not a resident capability: the superior's own act, for the harness and the
   * operator; the rule-based fill of a vacancy is `settleAppointments`.
   */
  appointByCounty(officeId: string, residentId: string): { ok: boolean; error?: string } {
    if (this.townDefinition.gen2?.governance === undefined)
      return { ok: false, error: 'town-has-no-appointed-governance' };
    try {
      const offices = this.state.world.publicGovernance?.authority.offices;
      if (offices === undefined || !Object.hasOwn(this.state.world.agents, residentId))
        return { ok: false, error: 'invalid-public-appointment' };
      // The same pure check the applier runs: refused here, nothing is committed.
      appointPublicOffice(offices, {
        officeId,
        residentId,
        at: this.state.world.clock.now,
        replace: true,
      });
      const requestId = `appoint-${officeId}-${this.state.world.clock.now}-${residentId}-t`;
      const event = publicOfficeAppointedEvent({
        projection: this.state.world,
        simulationId: this.manifest.simulationId,
        requestId,
        nextSequence: this.state.worldSequence + 1,
        officeId,
        residentId,
        replace: true,
      });
      this.systemCommit(
        'system',
        requestId,
        'system.appointment',
        { worldEvents: [event] },
        {
          officeId,
          residentId,
        },
      );
      return { ok: true };
    } catch (error) {
      return { ok: false, error: refusalCodeOf(reasonOfError(error)) };
    }
  }
  /** gen2: the nearest open vote deadline after now. */
  private nextDecisionBoundary(state: OpenSocietyState): number | undefined {
    const now = state.world.clock.now;
    let next: number | undefined;
    for (const p of Object.values(state.world.publicGovernance?.authority.proposals ?? {}))
      if (p.status === 'voting' && p.closesAt > now && (next === undefined || p.closesAt < next))
        next = p.closesAt;
    return next;
  }
  /**
   * gen2: counting a closed vote and carrying out an approved decision are bookkeeping, not
   * choices: the residents' ballots decide. Left to a resident to notice, a relief the town voted
   * for waited a day more for someone to press close and then execute (live run 12: voting ended on
   * day 5 23:35, the first payment came on day 7). Each is attributed to the proposal's author; a
   * decision that cannot execute (superseded, author gone) stays open for a resident to act on.
   */
  private settleDecisions(): void {
    const now = this.state.world.clock.now;
    const ids = Object.values(this.state.world.publicGovernance?.authority.proposals ?? {})
      .filter(
        (p) =>
          (p.status === 'voting' && p.closesAt <= now) ||
          (p.status === 'approved' && p.expiresAt > now),
      )
      .map((p) => p.id)
      .sort();
    for (const id of ids) {
      for (const step of ['governance.close', 'governance.execute'] as const) {
        const p = this.state.world.publicGovernance?.authority.proposals[id];
        if (p === undefined) break;
        if (step === 'governance.close' ? p.status !== 'voting' : p.status !== 'approved') continue;
        const requestId = `decision-${step}-${id}-${p.revision}`;
        try {
          const execution = executePublicGovernanceTool(
            this.state,
            this.manifest,
            this.policies(),
            p.authorId,
            step,
            { id, expectedRevision: p.revision },
            requestId,
          );
          this.systemCommit(p.authorId, requestId, step, execution.effects, { id, step });
        } catch {
          break;
        }
      }
    }
  }
  /**
   * At a relief boundary (resident-driven-provision-v1), pays the relief residents enacted: one
   * system commit attributed to the decision or office act that set the terms in force. Nothing
   * happens while relief is off or between boundaries.
   */
  private settleRelief(): void {
    const world = this.state.world;
    const boundary = nextPublicReliefBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    if (world.clock.now > boundary) throw new Error('public-relief-boundary-passed');
    const requestId = `relief-${boundary}`;
    const event = publicReliefSettledEvent({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    if (event?.type !== 'PublicReliefSettled') throw new Error('unexpected-event');
    const s = event.payload.settlement;
    this.systemCommit(
      'system',
      requestId,
      'system.relief',
      { worldEvents: [event] },
      {
        at: s.at,
        policyVersion: s.policyVersion,
        revision: s.revision,
        source: s.source,
        qualified: s.payments.length,
        paid: s.payments.reduce((sum, p) => sum + p.paid, 0),
        lapsed: s.payments.reduce((sum, p) => sum + p.lapsed, 0),
      },
    );
  }
  /**
   * agreements-v1 (gen2): at an instant something falls due, one system commit: offers lapse, due
   * money and goods obligations settle as agreed when the debtor can, unmet ones past their grace
   * are recorded as defaulted (and addressed to both parties).
   */
  /** Leases of the town's shops that end within days are written on, once a day. */
  private settleTownLeases(): void {
    const { now } = this.state.world.clock;
    const requestId = `town-leases-${Math.floor(now / this.dayLengthMs())}`;
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const effects = townLeasesWrittenOn({ state: this.state, manifest: this.manifest, requestId });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.town-leases', effects, { at: now });
  }
  /** What ground goes for, reckoned anew every few days. */
  private settleLandPrices(): void {
    const { now } = this.state.world.clock;
    if (this.townDefinition === undefined) return;
    const payload = planLandPrices({
      projection: this.state.world,
      definition: this.townDefinition,
    });
    if (payload === undefined) return;
    const requestId = `land-prices-${now}-${this.state.revision}`;
    const event = createEventEnvelope({
      id: `${requestId}:priced`,
      simulationId: this.manifest.simulationId,
      type: 'LandPriced',
      sequence: this.state.worldSequence + 1,
      occurredAt: now,
      payload,
    });
    this.systemCommit(
      'system',
      requestId,
      'system.land-prices',
      { worldEvents: [event] },
      { at: now },
    );
  }
  /** perishable-loss-v1: at a town midnight, a day's spoilage, one system commit. */
  private settleSpoilage(): void {
    const terms = this.townDefinition?.gen2?.perishables;
    if (terms === undefined) return;
    const requestId = `spoilage-${this.state.world.clock.now}-${this.state.revision}`;
    const effects = spoilageEffects({
      state: this.state,
      terms,
      simulationId: this.manifest.simulationId,
      requestId,
    });
    if ((effects.worldEvents ?? []).length === 0) return;
    this.systemCommit('system', requestId, 'system.spoilage', effects, {
      at: this.state.world.clock.now,
    });
  }
  /** equipment-depreciation-v1: the day's wear of every firm's equipment, one system commit. */
  private settleDepreciation(): void {
    const terms = this.townDefinition?.gen2?.equipment;
    if (terms === undefined) return;
    const requestId = `depreciation-${this.state.world.clock.now}-${this.state.revision}`;
    const effects = depreciationEffects({
      state: this.state,
      terms,
      simulationId: this.manifest.simulationId,
      requestId,
    });
    if ((effects.worldEvents ?? []).length === 0) return;
    this.systemCommit('system', requestId, 'system.depreciation', effects, {
      at: this.state.world.clock.now,
    });
  }
  /** What the outside does on its own, right after the day's goods are counted. */
  private settleOutside(): void {
    const { now } = this.state.world.clock;
    const requestId = `outside-${now}-${this.state.revision}`;
    const effects = outsideEffects({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.outside', effects, { at: now });
  }
  /** passers-by-v1: the meal times since the last one served, one system commit. */
  private servePassersBy(): void {
    if (
      this.townDefinition?.gen2?.passersBy === undefined &&
      this.townDefinition?.gen2?.marketCalendar === undefined
    )
      return;
    const requestId = `passers-by-${this.state.world.clock.now}-${this.state.revision}`;
    const effects = passersByEffects({
      state: this.state,
      definition: this.townDefinition,
      simulationId: this.manifest.simulationId,
      requestId,
      dayMs: this.dayLengthMs(),
    });
    if ((effects.worldEvents ?? []).length === 0) return;
    this.systemCommit('system', requestId, 'system.passers-by', effects, {
      at: this.state.world.clock.now,
    });
  }
  /** The operator's: how much of what ordinary households need they look for with residents. */
  setSettlementTap(tap: number): void {
    const { now } = this.state.world.clock;
    const requestId = `settlement-tap-${now}-${this.state.revision}`;
    const event = settlementTapEvent({
      state: this.state,
      simulationId: this.manifest.simulationId,
      requestId,
      tap,
    });
    this.systemCommit(
      'system',
      requestId,
      'operator.settlement-tap',
      { worldEvents: [event] },
      { tap },
    );
  }
  /** The operator's: a road through the town. The town builds along it by itself. */
  layRoad(
    road: LaidRoad,
  ): { readonly road: LaidRoad } | { readonly refused: string; readonly next?: string } {
    const { now } = this.state.world.clock;
    const requestId = `road-${road.roadId}-${now}`;
    const laid = roadLaid({
      state: this.state,
      definition: this.townDefinition,
      simulationId: this.manifest.simulationId,
      requestId,
      road,
    });
    if (!laid.accepted) {
      const { message, next } = explainRefusal(laid.reason, this.dayLengthMs());
      return { refused: message, ...(next === undefined ? {} : { next }) };
    }
    this.systemCommit(
      'system',
      requestId,
      'operator.road',
      { worldEvents: [laid.event] },
      { road: laid.road },
    );
    return { road: laid.road };
  }
  /** What ordinary households do now: a day of their town, or a round of the residents' shops. */
  private settleSettlement(): void {
    const { now } = this.state.world.clock;
    const requestId = `settlement-${now}-${this.state.revision}`;
    const effects = settlementEffects({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.settlement', effects, { at: now });
  }
  /** The full hour on the streets: who is on them from now on, and how fast one gets along. */
  private settleTraffic(): void {
    const { now } = this.state.world.clock;
    if (this.townDefinition === undefined) return;
    const requestId = `traffic-${now}-${this.state.revision}`;
    const payload = planTrafficHour({
      projection: this.state.world,
      definition: this.townDefinition,
      requestId,
    });
    if (payload === undefined) return;
    const event = createEventEnvelope({
      id: `${requestId}:hour`,
      simulationId: this.manifest.simulationId,
      type: 'TrafficHourBegan',
      sequence: this.state.worldSequence + 1,
      occurredAt: now,
      payload,
    });
    this.systemCommit(
      'system',
      requestId,
      'system.traffic',
      { worldEvents: [event] },
      { at: now, trips: payload.hour.trips.length },
    );
  }
  /** Lorries that are there now are unloaded: goods into stock and on the shelf, and work goes on. */
  private settleFreight(): void {
    this.settleWorksShort();
    const { world, worldSequence, revision } = this.state;
    const requestId = `freight-${world.clock.now}-${revision}`;
    const nextSequence = worldSequence + 1;
    const events = freightArrivedEvents({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence,
      policies: this.policies(),
    });
    if (events.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.freight',
      {
        worldEvents: [
          ...events,
          ...shelvedOnArrival({
            world: events.reduce(applyWorldEvent, world),
            manifest: this.manifest,
            arrived: events,
            requestId,
            nextSequence: nextSequence + events.length,
          }),
        ],
      },
      { at: world.clock.now },
    );
  }
  /** online-trade-v1: settle the daily online sale instant due now, one system commit. */
  private settleOnlineSales(): void {
    const terms = this.townDefinition?.gen2?.onlineTrade;
    if (terms === undefined) return;
    const now = this.state.world.clock.now;
    const requestId = `online-sales-${now}-${this.state.revision}`;
    const effects = onlineSalesEffects({
      state: this.state,
      definition: this.townDefinition,
      simulationId: this.manifest.simulationId,
      port: outsidePortOf(this.state, this.manifest),
      requestId,
      dayMs: this.dayLengthMs(),
    });
    const events = effects?.worldEvents ?? [];
    if (events.length === 0) return;
    const event = events[0];
    const at = event !== undefined && event.type === 'OnlineSalesSettled' ? event.payload.at : now;
    this.systemCommit('system', requestId, 'system.online-sales', effects!, {
      at,
      sales: events.length,
    });
  }
  private dayLengthMs(): number {
    const calendar = this.manifest.worldPolicies.calendar as
      | { readonly dayLengthMs?: number }
      | undefined;
    return calendar?.dayLengthMs ?? 86_400_000;
  }
  /** The town's works buy again what another town could not serve. */
  private settleWorksShort(): void {
    const { now } = this.state.world.clock;
    const requestId = `works-again-${now}-${this.state.revision}`;
    const { state, manifest } = this;
    const events = worksBoughtAgain({ state, manifest, requestId });
    if (events === undefined) return;
    this.systemCommit(
      'system',
      requestId,
      'system.public-works',
      { worldEvents: [...events] },
      { at: now },
    );
  }
  /** An empty treasury is lent what must be paid every day, and pays it back out of its grants. */
  private settleSuperiorAdvance(): void {
    const { now } = this.state.world.clock;
    const requestId = `superior-advance-${now}-${this.state.revision}`;
    const { state, manifest } = this;
    const effects = superiorAdvanceEffects({ state, manifest, requestId });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.superior-advance', effects, { at: now });
  }
  /** What the bank does about house loans that are paid off, or are not being paid. */
  private settleMortgages(): void {
    const { now } = this.state.world.clock;
    const requestId = `mortgages-${now}-${this.state.revision}`;
    const effects = settleMortgages({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects !== undefined)
      this.systemCommit('system', requestId, 'system.mortgages', effects, { at: now });
    this.settleFirmBankLoans();
    this.settleTownBorrowings();
    this.settleExpiredBankruptcies();
  }
  private settleExpiredBankruptcies(): void {
    for (const enterpriseId of expiredBankruptcyFirmIds(this.state)) {
      const { now } = this.state.world.clock;
      const requestId = `bankruptcy-expiry-${enterpriseId}-${now}-${this.state.revision}`;
      const effects = planExpiredBankruptcyLiquidation({
        state: this.state,
        manifest: this.manifest,
        policies: this.policies(),
        requestId,
        enterpriseId,
      });
      if (effects !== undefined)
        this.systemCommit('system', requestId, 'system.bankruptcy-expiry', effects, {
          enterpriseId,
        });
    }
  }
  private settleFirmBankLoans(): void {
    const { now } = this.state.world.clock;
    const requestId = `firm-loans-${now}-${this.state.revision}`;
    const effects = settleFirmBankLoansNow({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.firm-loans', effects, { at: now });
  }
  private settleTownBorrowings(): void {
    const { now } = this.state.world.clock;
    const requestId = `town-borrowings-${now}-${this.state.revision}`;
    const effects = townBorrowingPaymentsEffects({
      state: this.state,
      manifest: this.manifest,
      requestId,
    });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.town-borrowings', effects, { at: now });
  }
  private settleAgreements(): void {
    if (this.state.agreements === undefined) return;
    const requestId = `agreements-${this.state.world.clock.now}-${this.state.revision}`;
    const effects = settleAgreementsNow({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects === undefined) return;
    this.systemCommit('system', requestId, 'system.agreements', effects, {
      at: this.state.world.clock.now,
    });
  }
  /** service-orders-v1: expire ended use rights and overdue service orders as closed facts. */
  /** Jobs and leases whose time has run out are over (`agreements/termsOver.ts`). */
  private settleTerms(): void {
    const { now } = this.state.world.clock;
    const requestId = `terms-${now}-${this.state.revision}`;
    const effects = termsOverNow({
      state: this.state,
      manifest: this.manifest,
      policies: this.policies(),
      requestId,
    });
    if (effects !== undefined)
      this.systemCommit('system', requestId, 'system.terms-over', effects, { at: now });
  }
  private settleServices(): void {
    const { now } = this.state.world.clock;
    const requestId = `services-${now}-${this.state.revision}`;
    const settled = serviceCadenceEffects({
      state: this.state,
      simulationId: this.manifest.simulationId,
      requestId,
    });
    if (settled === undefined) return;
    const { policy } = this.manifest;
    const addressed = settled;
    const effects = withInterruptSignals(
      this.state,
      policy,
      addressed,
      'system',
      now,
      applyOpenSocietyEffects(this.state, addressed),
      policy.interrupts === undefined ? {} : this.interruptClock(),
      this.dueIndexes,
      this.policies().firmRecipes,
      this.manifest,
    );
    this.systemCommit('system', requestId, 'system.services', effects, { at: now });
  }
  private acceptByMatchingCall(
    actorId: string,
    request: OpenToolRequest & { readonly name: string },
  ): OpenToolResult | undefined {
    const agreements = this.state.agreements;
    const operation = request.arguments['operation'];
    if (agreements === undefined || typeof operation !== 'string') return undefined;
    // The caller's own terms (in cents): only a call that names the same terms accepts an offer;
    // another property or another price is a proposal of its own.
    let callPayload: Record<string, unknown> | undefined;
    const rawPayload = request.arguments['payload'];
    if (typeof rawPayload === 'string') {
      try {
        const parsed: unknown = JSON.parse(rawPayload);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed))
          callPayload = residentFeaturePayload(parsed as Record<string, unknown>);
      } catch {
        // Malformed payload is handled by featureInvokeOperation.
      }
    }
    const matchesTerms = (legPayload: Readonly<Record<string, unknown>>): boolean => {
      if (callPayload === undefined) return false;
      // Each side names the other as its counterparty, and words its own note.
      return Object.entries(callPayload).every(
        ([key, value]) =>
          key === 'counterpartyId' ||
          key === 'note' ||
          legPayload[key] === undefined ||
          JSON.stringify(legPayload[key]) === JSON.stringify(value),
      );
    };
    const offer = [...agreements.openAgreements]
      .reverse()
      .map((id) => agreements.agreements[id]!)
      .find(
        (a) =>
          a.counterpartyIds.includes(actorId) &&
          a.expiresAt > this.state.world.clock.now &&
          a.legs.some(
            (leg) => leg.kind === 'act' && leg.operation === operation && matchesTerms(leg.payload),
          ),
      );
    if (offer === undefined) return undefined;
    let execution: { readonly data: unknown; readonly effects: OpenSocietyEffects };
    try {
      execution = executeAgreementTool({
        state: this.state,
        manifest: this.manifest,
        definition: this.townDefinition,
        actorId,
        name: 'agreements.respond',
        args: { ref: offer.id, answer: 'accept' },
        requestId: request.requestId,
        ports: this.agreementPorts(),
      });
    } catch (error) {
      if (error instanceof ToolRefusal) return this.failure(error.refused);
      throw error;
    }
    return this.systemCommit(
      actorId,
      request.requestId,
      'agreements.respond',
      execution.effects,
      execution.data,
      digest({ name: request.name, arguments: request.arguments }),
    );
  }
  /** The settlement port of agreements-v1: the town's policies and the institutions' own acts. */
  private agreementPorts(): SettlementPorts {
    return {
      policies: this.policies(),
      performAct: (input) =>
        performAgreedAct({
          ...input,
          manifest: this.manifest,
          definition: this.townDefinition,
          policies: this.policies(),
        }),
    };
  }
  /**
   * What a resident reads: world amounts in 元 (`money-cents-v1`, every town), and with
   * human-units-v1 (gen2) also `…Cents` fields, % and town times.
   */
  private humanized(data: unknown): unknown {
    const currency = this.townDefinition.currencyUnit ?? '元';
    return humanize(
      residentMoneyView(data, { kind: 'text', currency }),
      dayLengthOf(this.policies()),
      currency,
    );
  }
  /**
   * order-settlement-v2: at the instant delivered orders fall due, the town confirms each one the
   * buyer neither confirmed nor disputed and no court case is open on, in one system commit: the
   * escrow goes to the seller. Wakes nobody (each party sees it in their context).
   */
  private settleOrderConfirmations(): void {
    const world = this.state.world;
    const boundary = nextOrderConfirmationBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    const requestId = `orders-confirmed-${world.clock.now}-${this.state.revision}`;
    const event = residentOrdersAutoConfirmedEvent({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    if (event?.type !== 'ResidentOrdersAutoConfirmed') return;
    this.systemCommit(
      'system',
      requestId,
      'system.orders',
      { worldEvents: [event] },
      {
        at: event.payload.at,
        policyVersion: event.payload.policyVersion,
        orderIds: event.payload.orderIds,
      },
    );
  }
  /**
   * `voting-qualification-v1`: at a midnight, one count of what the vote of those who moved here
   * still waits for. Whoever meets the conditions has the vote from then on and is told.
   */
  private settleVotingStandings(): void {
    const terms = this.townDefinition.w3?.votingQualification;
    if (terms === undefined) return;
    const counted = votingStandings(this.state, terms, this.policies());
    if (counted === undefined) return;
    const { at } = counted;
    const requestId = `voting-standings-${at}`;
    const votes = counted.standings.filter((one) => one.votes).map((one) => one.residentId);
    this.systemCommit(
      'system',
      requestId,
      'system.voting-standings',
      {
        worldEvents: [
          createEventEnvelope({
            id: `${requestId}:counted`,
            simulationId: this.manifest.simulationId,
            type: 'VotingStandingsCounted' as const,
            occurredAt: at,
            sequence: this.state.worldSequence + 1,
            payload: counted,
          }),
        ],
        experiences: votes.map((ownerId) => ({
          id: `experience-vote-${ownerId}`,
          ownerId,
          at,
          kind: 'observation' as const,
          summary: '我住满了日子，有住处也有工作，从今天起在镇上有选举权，能投票，也能参选。',
          sourceIds: [requestId],
          people: [],
          provenance: 'firsthand' as const,
        })),
      },
      { at, votes },
    );
  }
  /** Who outside is thinking about moving here today and has not answered. */
  outsidersToday(): readonly OutsideCandidate[] {
    return outsidersToday({ state: this.state, manifest: this.manifest });
  }
  /** What one of them can know of the town now. */
  outsiderBrief(candidate: OutsideCandidate): string {
    return outsiderBrief({ state: this.state, manifest: this.manifest }, candidate);
  }
  /** Their own answer: coming makes them a resident of the town at once. */
  outsiderAnswers(candidateId: string, come: boolean): OpenToolResult {
    this.drainRecoveredBody();
    const town = { state: this.state, manifest: this.manifest };
    const candidate = outsidersToday(town).find((one) => one.id === candidateId);
    if (candidate === undefined) return this.failure('outsider-not-asked-today');
    const requestId = `outsider-${candidateId}`;
    return this.systemCommit(
      'system',
      requestId,
      'system.outsider-answer',
      outsiderAnswerEffects(town, { candidate, come, requestId }),
      { candidateId, come },
    );
  }
  /**
   * outside-market-trader-v1: at an outside day boundary, commits what the outside did in one
   * system commit: shocks that end or start and each pool's move back toward its reference, with
   * the outside money that crossed. Nobody is woken: the market view shows it to anyone who reads
   * it. Nothing happens without the policy.
   */
  private settleOutsideMarket(): void {
    const world = this.state.world;
    return;
  }
  /**
   * The shared resident entry for enabled W1/W2a mechanisms (`feature.invoke`). It dispatches only
   * the operations whose application handler exists and whose mechanism this town enabled; any
   * other operation is a stable refusal, never a silent no-op.
   */
  private featureInvoke(
    actorId: string,
    request: OpenToolRequest & { readonly name: string },
  ): OpenToolResult {
    // agreements-v1 (gen2): the counterparty's own call of a two-party act is their acceptance of
    // the newest open offer of that act addressed to them (the offer's terms govern), committed as
    // `agreements.respond`.
    const accepted = this.acceptByMatchingCall(actorId, request);
    if (accepted !== undefined) return accepted;
    const result = this.featureMoneyView(this.featureInvokeOperation(actorId, request));
    const operation = request.arguments['operation'];
    if (result.ok || typeof operation !== 'string') return result;
    const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
    const gate = entry === undefined ? undefined : featureGateOf(entry.description);
    if (gate?.kind === undefined) return result;
    const roles = residentRoles(this.state, this.manifest, actorId);
    if (roles.some((role) => role.kind === gate.kind)) return result;
    // resident-harness-v2: a refusal for lacking a role says which role, and who holds it now.
    let payload: Readonly<Record<string, unknown>> = {};
    try {
      const raw = request.arguments['payload'];
      const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : {};
      if (parsed !== null && typeof parsed === 'object') payload = parsed as typeof payload;
    } catch {
      // An unreadable payload was refused for that already; the role is still named.
    }
    const holders = roleHolders(this.state, this.manifest, gate.kind, payload);
    const data =
      result.data !== null && typeof result.data === 'object' && !Array.isArray(result.data)
        ? result.data
        : {};
    return {
      ...result,
      data: { ...data, requires: gate.label, ...(holders === undefined ? {} : { holders }) },
    };
  }
  /** A feature result's world amounts in 元, as every other tool result reads (money-cents-v1). */
  private featureMoneyView(result: OpenToolResult): OpenToolResult {
    if (result.data === undefined) return result;
    const style = { kind: 'text', currency: this.townDefinition.currencyUnit ?? '元' } as const;
    return { ...result, data: residentMoneyView(result.data, style) };
  }
  private featureInvokeOperation(
    actorId: string,
    request: OpenToolRequest & { readonly name: string },
  ): OpenToolResult {
    // Every commit below carries the entry's own request fingerprint, the one `invoke` looks an
    // identical retry up by; another payload under the same request id is then a conflict.
    const fingerprint = digest({ name: request.name, arguments: request.arguments });
    const operation = request.arguments['operation'];
    if (typeof operation !== 'string') return this.failure('feature-operation-required');
    const raw = request.arguments['payload'];
    let payload: Record<string, unknown> = {};
    if (raw !== undefined) {
      if (typeof raw !== 'string') return this.failure('feature-payload-must-be-json');
      try {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
          return this.failure('feature-payload-must-be-object');
        // money-cents-v1: the payload's money fields are written in 元, the operations take cents.
        payload = residentFeaturePayload(parsed as Record<string, unknown>);
      } catch {
        return this.failure('feature-payload-invalid-json');
      }
    }
    // `list`: every operation this town enabled, with its payload; a town with none has no entry.
    if (operation === 'list') {
      const enabled = manifestEnabledFeatures(this.manifest);
      if (enabled.length === 0) return this.failure(refusal('feature-not-enabled'));
      return {
        ok: true,
        data: {
          operations: enabledFeatureOperations(enabled).map((entry) => {
            const gate = featureGateOf(entry.description);
            return {
              name: entry.name,
              feature: entry.feature,
              group: featureGroupOf(entry.name)?.key ?? 'feature',
              description: entry.description,
              ...(entry.payload === undefined ? {} : { payload: entry.payload }),
              ...(gate === undefined ? {} : { requires: gate.label }),
            };
          }),
        },
        revision: this.state.revision,
        simulationTime: this.state.world.clock.now,
      };
    }
    if (operation === 'attributes.reveal') return this.failure(refusal('feature-not-enabled'));
    const definition = this.townDefinition;
    const commitEvents = (events: readonly WorldEvent[], capability: string, data: unknown) =>
      this.systemCommit(
        actorId,
        request.requestId,
        capability,
        { worldEvents: events },
        data,
        fingerprint,
      );
    if (operation === 'charter.grant') {
      if (definition?.w2 === undefined) return this.failure(refusal('feature-not-enabled'));
      const charter = definition?.w2?.charter;
      if (charter === undefined) return this.failure('feature-not-defined');
      const result = handleCharterIssueGrantCommand({
        command: {
          id: request.requestId,
          simulationId: this.manifest.simulationId,
          issuedAt: this.state.world.clock.now,
          actorId,
          payload: payload as never,
        },
        kernel: charter,
        projection: this.state.world,
        nextSequence: this.state.worldSequence + 1,
      });
      if (result.status !== 'accepted') return this.failure(result.reason);
      return commitEvents(result.events, 'feature.charter-grant', { grant: payload['grantId'] });
    }
    if (isBatch4FeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      const enabled = manifestEnabledFeatures(this.manifest);
      if (entry === undefined || !enabled.includes(entry.feature))
        return this.failure(refusal('feature-not-enabled'));
      return this.batch4FeatureOperation(
        actorId,
        request.requestId,
        operation,
        payload,
        fingerprint,
      );
    }
    if (isW2bFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure(refusal('feature-not-enabled'));
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runW2bFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            policies: this.policies(),
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    // W3 (W3.F): one dispatch for the three block tables; each refuses a key the town did not
    // enable by name, and the commit carries the entry's fingerprint like every branch above.
    if (isIndustryFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure(refusal('feature-not-enabled'));
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runIndustryFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            policies: this.policies(),
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (operation === RENT_A_PLACE || operation === END_A_LEASE) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure(refusal('feature-not-enabled'));
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          (operation === RENT_A_PLACE ? rentPlace : endLease)({
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            policies: this.policies(),
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (isW3FeatureOperation(operation))
      return this.featureOutcome(
        actorId,
        request.requestId,
        () => this.runW3Operation(operation, actorId, request.requestId, payload),
        fingerprint,
      );
    // W5 (Wave 0 seam, RFC W5 §6 S9): the one domain-registry branch. The registry refuses a key the
    // town did not enable by name before reading state; fingerprint and retry via `featureOutcome`.
    if (isRegisteredFeatureOperation(operation))
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runRegisteredFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            policies: this.policies(),
            actorId,
            requestId: request.requestId,
            payload,
          }) ?? { kind: 'refused', reason: `feature-operation-not-wired:${operation}` },
        fingerprint,
      );
    return this.failure(`feature-operation-not-wired:${operation}`);
  }
  private runW3Operation(
    operation: string,
    actorId: string,
    requestId: string,
    payload: Readonly<Record<string, unknown>>,
  ): FeatureOperationOutcome {
    return (
      runW3FeatureOperation(operation, {
        state: this.state,
        manifest: this.manifest,
        definition: this.townDefinition,
        policies: this.policies(),
        actorId,
        requestId,
        payload,
      }) ?? { kind: 'refused', reason: `feature-operation-not-wired:${operation}` }
    );
  }
  /**
   * One batch-4 operation (`featureOperations.ts`). The commit carries the entry's request
   * fingerprint, so `invoke`'s lookup returns it for an identical retry and refuses the same
   * request id with other arguments; a read commits nothing.
   */
  private batch4FeatureOperation(
    actorId: string,
    requestId: string,
    operation: Batch4FeatureOperation,
    payload: Readonly<Record<string, unknown>>,
    fingerprint: string,
  ): OpenToolResult {
    return this.featureOutcome(
      actorId,
      requestId,
      () =>
        runBatch4FeatureOperation(operation, {
          state: this.state,
          manifest: this.manifest,
          definition: this.townDefinition,
          policies: this.policies(),
          actorId,
          requestId,
          payload,
        }),
      fingerprint,
    );
  }
  /** One feature operation's outcome: a refusal, a read, or one commit under the entry's fingerprint. */
  private featureOutcome(
    actorId: string,
    requestId: string,
    run: () => FeatureOperationOutcome,
    fingerprint: string,
  ): OpenToolResult {
    let outcome: FeatureOperationOutcome;
    try {
      outcome = run();
    } catch (error) {
      return this.failure(reasonOfError(error));
    }
    if (outcome.kind === 'refused') return this.failure(outcome.reason);
    if (outcome.kind === 'read')
      return {
        ok: true,
        data: outcome.data,
        revision: this.state.revision,
        simulationTime: this.state.world.clock.now,
      };
    return this.systemCommit(
      actorId,
      requestId,
      outcome.capability,
      outcome.effects,
      outcome.data,
      fingerprint,
    );
  }
  private requireResident(actorId: string) {
    if (this.state.residents[actorId]?.gone) throw new ToolRefusal('resident-gone');
    if (
      this.state.residents[actorId] === undefined ||
      this.state.world.agents[actorId] === undefined
    )
      throw new ToolRefusal('unknown-resident');
  }
  private toolExperience(
    actorId: string,
    request: OpenToolRequest,
    execution: ToolExecution,
    error?: RefusalReason,
  ) {
    const definition = OPEN_SOCIETY_TOOLS_BY_NAME.get(request.name);
    if (
      request.name.startsWith('world.') ||
      request.name.startsWith('messages.') ||
      !definition?.mutates
    )
      return [];
    const data = execution.data;
    const document =
      data !== null && typeof data === 'object' && 'id' in data && 'revision' in data
        ? data
        : undefined;
    // Re-reading an unchanged document does not manufacture another experience.
    const source = toolCallRecordSource(actorId, request.requestId);
    const id = `experience-${source}-${actorId}`;
    if (this.history.has('experience', actorId, id)) return [];
    return [
      {
        id,
        ownerId: actorId,
        at: this.state.world.clock.now,
        kind: request.name.startsWith('cognition.') ? ('cognition' as const) : ('action' as const),
        summary: `${request.name} ${error === undefined ? 'succeeded' : `rejected: ${refusalLine(error)}`}: ${JSON.stringify(data).slice(0, 8500)}`,
        sourceIds: [source],
        people: experiencePeople(this.state, data),
        provenance: request.name.startsWith('cognition.')
          ? ('self-belief' as const)
          : ('firsthand' as const),
      },
    ];
  }
  /**
   * The policies of a world of this town, built once per world: a projection is replaced, never
   * changed, and the manifest and definition are fixed for the runtime's life. Callers only read
   * them (`WorldCommandPolicies` is readonly).
   */
  private countyAgeDays?: ReturnType<typeof openingAgeDays>;
  private pensionSchedule?: ReturnType<typeof pensionScheduleForTerms>;
  private readonly policiesByWorld = new WeakMap<WorldProjection, WorldCommandPolicies>();
  private policiesFor(world: WorldProjection) {
    let policies = this.policiesByWorld.get(world);
    if (policies === undefined) {
      const base = openWorldPolicies(
        this.manifest.seed,
        world,
        this.manifest.rhythm,
        this.townDefinition,
      );
      policies =
        this.manifest.policy.mood === undefined
          ? base
          : { ...base, mood: this.manifest.policy.mood };
      this.policiesByWorld.set(world, policies);
    }
    return policies;
  }
  private withOrders:
    | {
        readonly base: WorldCommandPolicies;
        readonly agreements: OpenSocietyState['agreements'];
        readonly policies: WorldCommandPolicies;
      }
    | undefined;
  private policies(): WorldCommandPolicies {
    const { world, agreements } = this.state;
    const base = this.policiesFor(world);
    if (this.withOrders?.base !== base || this.withOrders.agreements !== agreements) {
      const firmOrders = firmOrdersOf(agreements);
      const policies = firmOrders === undefined ? base : { ...base, firmOrders };
      this.withOrders = { base, agreements, policies };
    }
    return this.withOrders.policies;
  }
  /**
   * resident-interrupts-v1: the read-only clock facts the checkpoint and signal rules use. The
   * calendar's day length and passive decay come from the same world policies every settlement
   * uses, so a predicted crossing cannot disagree with the rates time advancement applies.
   */
  private interruptClock(): InterruptClock {
    if (this.state.interruptClock !== undefined) return this.state.interruptClock;
    const policies = this.policies();
    const calendar = policies.calendar;
    const deprivation = policies.sleepDeprivation;
    return {
      ...(this.manifest.policy.wakeGrid === undefined
        ? {}
        : { wakeGridQuantumMs: this.manifest.policy.wakeGrid.quantumMs }),
      ...(calendar === undefined
        ? {}
        : {
            dayLengthMs: calendar.dayLengthMs,
            physiology: {
              decay: {
                energyPerHour: calendar.physiologicalDecay.energyPerHour,
                satietyPerHour: calendar.physiologicalDecay.satietyPerHour,
              },
              ...(deprivation === undefined
                ? {}
                : {
                    deprivation: {
                      energyThreshold: deprivation.energyThreshold,
                      healthDecayPerSecond: deprivation.healthDecayPerSecond,
                      minHealth: deprivation.minHealth,
                    },
                  }),
            },
          }),
    };
  }
  private failure(refused: RefusalReason): OpenToolResult {
    return {
      ok: false,
      ...refusedResult(refused),
      revision: this.state.revision,
      simulationTime: this.state.world.clock.now,
    };
  }
  private systemCommit(
    actorId: string,
    requestId: string,
    capability: string,
    effects: OpenSocietyEffects,
    data: unknown,
    /**
     * The request fingerprint an idempotent entry looks up; absent, what the resident asked for,
     * whose answer may differ by the time the same request comes again, else the effects' digest.
     */
    fingerprint: string = digest({
      capability,
      ...(this.asked !== undefined && requestId.startsWith(this.asked.requestId)
        ? { asked: this.asked.digest }
        : { effects }),
    }),
  ) {
    const committed = this.commitToJournal({
      actorId,
      requestId,
      fingerprint,
      capability,
      effects,
      result: {
        ok: true,
        data,
        revision: this.state.revision + 1,
        simulationTime: this.state.world.clock.now,
      },
    });
    this.afterLifeCommit();
    return committed;
  }
}
