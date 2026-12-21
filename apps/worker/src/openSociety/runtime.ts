import { assertTownConsistency } from './townConsistency';
import {
  buildHouseholdMutualAidEvents,
  decideTownBankLoanRepay,
  decideTownBankMortgageBorrow,
} from './mortgage';
import {
  brainPlannedWakeAt,
  brainPromotions,
  brainRoutingAssignment,
  brainSignificantHits,
  brainSuppressesActivityWake,
  isAttentionWake,
  isEventWake,
  messageWakeAt,
  openBrainAttention,
  residentBusyUntil,
  withAddressedWakes,
  type BrainAttention,
} from './attention';
import { executeBodyTool } from './body/bodyTools';
import {
  enabledFeatureOperations,
  FEATURE_OPERATIONS,
  featureCommandToolFor,
  manifestEnabledFeatures,
} from './featureCommandTool';
import { isW2bFeatureOperation, runW2bFeatureOperation } from './w2bFeatureOperations';
import {
  dueGatheringSettlements,
  isLeisureFeatureOperation,
  nextGatheringSettlementBoundary,
  runLeisureFeatureOperation,
} from './leisureFeatureOperations';
import { isIndustryFeatureOperation, runIndustryFeatureOperation } from './industryOperations';
import { isServiceFeatureOperation, runServiceFeatureOperation } from './serviceOperations';
import { runRenqingFeatureOperation } from './renqing/renqingOperations';
import { isRenqingFeatureOperation } from './renqing/renqingOperationCatalog';
import {
  isDemandCallFeatureOperation,
  runDemandCallFeatureOperation,
} from './demandCallOperations';
import {
  isIndustryFactoryFeatureOperation,
  runIndustryFactoryFeatureOperation,
} from './industryFactoryOperations';
import {
  isW3FeatureOperation,
  runW3FeatureOperation,
  W3_MIGRANT_SESSION_OPERATIONS,
} from './w3FeatureOperations';
import { isW4FeatureOperation, runW4FeatureOperation } from './w4FeatureOperations';
import {
  healthDeclinePerDay,
  migrantCandidateOf,
  mortalityDrawKills,
  mortalityHazardPerDay,
  residentAgeDays,
  residentDeathCause,
} from '@aivilization/society';
import { BODY_TOOLS_BY_NAME } from './body/bodyCatalog';
import { capacityRefusal, hasMindToWake } from './lifeCourseV2/legalCapacity';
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
import { AGREEMENT_TOOLS, AGREEMENT_TOOLS_BY_NAME } from './agreements/agreementCatalog';
import {
  HABIT_TOOLS,
  HABIT_TOOLS_BY_NAME,
  HABIT_TOOLS_V3,
  HABIT_TOOLS_V3_BY_NAME,
} from './routines/routineCatalog';
import { executeAgreementTool } from './agreements/agreementTools';
import { nextAgreementBoundary, settleAgreementsNow } from './agreements/agreementCadence';
import { demandCallExpiryEvents, nextDemandCallBoundary } from '@aivilization/world';
import { nextPublicRentBoundary, publicRentEffects } from './housing/publicRent';
import { nextPassersByBoundary, passersByEffects } from './passersBy';
import { onlineSalesEffects } from './onlineTradeCadence';
import { nextSpoilageBoundary, spoilageEffects } from './perishables';
import { nextServiceBoundary, serviceCadenceEffects } from './serviceCadence';
import { depreciationEffects, nextDepreciationBoundary } from './equipment';
import { migrantRentObligations } from './housing/migrantRent';
import { performAgreedAct } from './agreements/actPort';
import type { SettlementPorts } from './agreements/settlement';
import { dayLengthOf } from './agreements/agreementPolicy';
import {
  AFFORDANCE_TOOLS,
  AFFORDANCE_TOOLS_BY_NAME,
  appMenuFor,
  lookAround,
  placeMenuFor,
  routeAffordanceDo,
} from './affordances/affordanceTools';
import { menuArgumentHint, type SeenTerms } from './affordances/affordances';
import { doReceiptData } from './affordances/doReceipt';
import { tradeAccountOf, tradeReceipt } from './affordances/tradeReceipt';
import { g2Enabled } from './g2FeatureSelection';
import { routeGen2Request } from './gen2/gen2Routing';
import { humanize, readableInputs, timeText, yuanText } from './units/humanUnits';
import {
  residentFeaturePayload,
  residentMoneyArguments,
  residentMoneyView,
} from './units/residentMoney';
import { executeNearbyTool } from './nearby/nearbyTools';
import { residentMine, residentRoles, roleHolders } from './standing/residentStanding';
import { featureGateOf, featureGroupOf } from './featureGroups';
import { chargeReplyWake, replyWakeSpeaker } from './interrupts/replyWake';
import { NEARBY_TOOLS_BY_NAME } from './nearby/nearbyCatalog';
import { executeFollowTool } from './follow/followTools';
import { FOLLOW_TOOLS_BY_NAME } from './follow/followCatalog';
import { runDueBody, suppressActivityCompletedWake } from './body/bodyExecutor';
import {
  isAppointmentOperation,
  runAppointmentOperation,
} from './appointments/appointmentOperations';
import {
  nextAppointmentBoundary,
  seedAppointmentDepartures,
  settleAppointments,
} from './appointments/appointmentScheduler';
import {
  INTERVENTION_CAPABILITY,
  planWindfall,
  type WindfallInput,
} from './counterfactual/intervention';
import { reconcileStartedEffects } from './body/bodyContract';
import {
  isBatch4FeatureOperation,
  runBatch4FeatureOperation,
  type Batch4FeatureOperation,
  type FeatureOperationOutcome,
} from './featureOperations';
import { openingAgeDays, pensionScheduleForTerms } from './lifeCourseRuntime';
import { createDefinitionPensionPort } from './visitors/pensionPort';
import { checkpointLifeCourse } from './lifeCourseV2/service';
import { lifeCourseV2PolicyOf } from './lifeCourseV2/policy';
import { birthResidentId, completeBirth } from '@aivilization/society';
import { pensionCohortFor } from '@aivilization/economy';
import { executeRoutineTool } from './routines/routineTools';
import { fireDueRoutines } from './routines/routineScheduler';
import { nextBodyBoundary } from './interrupts/checkpoints';
import { consumeDeliveredInterrupts, withInterruptSignals } from './interrupts/interruptDelivery';
import { InterruptDueIndexes } from './interrupts/dueIndexes';
import { ResidentDueIndex } from './scaleEngine/residentDue';
import { withEngineV3, type ScaleEngineV3Switches } from './scaleEngine/policy';
import type { InterruptClock } from './interrupts/interruptTypes';
import { executeResourcePrincipalTool } from './resourcePrincipalTools';
import { executeHousingOccupancyTool } from './housingOccupancyTools';
import { executeHousingChoiceTool } from './housingChoiceTools';
import { nextConstructionBoundary, nextPremisesWearBoundary } from '@aivilization/premises';
import {
  applyWorldEvent,
  nextResidentImmigrationBoundary,
  prepareResidentDeath,
  prepareResidentEstateSettlement,
  residentsDueToDie,
  registerConstructionSiteEvent,
  residentArrivalsEvaluatedEvent,
  residentArrivedEvent,
  transferScheduleProjectionOf,
  handleLowCashReminderScanCommand,
  handleAttributeRevealCommand,
  handleCharterIssueGrantCommand,
  handleSkillTierV2PracticeCommand,
  handleApprenticeshipAgreementCommand,
  handleVocationalTrainingCommand,
  handleHouseholdDurableRepairCommand,
  readAgentLaborCapacity,
  residentCommerceEvent,
  planPensionTransfer,
} from '@aivilization/world';
import {
  executePremisesTool,
  advanceOpenPremises,
  nextOpenPremisesBoundary,
} from './premisesTools';
import { nextMaterialBoundary } from '@aivilization/materials';
import { executeMaterialTool, advanceOpenMaterials } from './materialTools';
import { executeResourceControlTool } from './resourceControlTools';
import { executeCommonAccountTool } from './commonAccountTools';
import {
  nextCollectiveBoundary,
  advanceCollectives,
  collectivesWithoutDeceased,
  coordinationWithoutDeceased,
  proposalsWithoutDeceased,
  applyCollectiveEvent,
  applyCoordinationEvent,
  applyCollaborationEvent,
  type CollectiveEvent,
  type CoordinationEvent,
  type CollaborationEvent,
} from '@aivilization/collaboration';
import {
  applyCommunicationEvent,
  decideInformationCommand,
  groupsWithoutDeceased,
  type CommunicationEvent,
} from '@aivilization/information';
import { executeCollectiveTool } from './collectiveTools';
import { nextProgramBoundary, programRunsDueAt } from '@aivilization/collaboration';
import { executeCoordinationTool } from './coordinationTools';
import { executeSharedRecordTool } from './sharedRecordTools';
import {
  executeDuePrograms,
  mergeProgramEffects,
  mergeProgramEffectsInOrder,
} from './programExecution';
import { executeRulebookTool } from './rulebook';
import {
  isPartnershipFeatureOperation,
  runPartnershipFeatureOperation,
} from './partnershipOperations';
import {
  assertCapabilityEffects,
  validateCapabilityBoundaries,
  boundaryAvailability,
} from './capabilityBoundaries';
import { experiencePeople, readingExperiences, ORIGINAL_READS } from './readingExperiences';
import type {
  TownDefinition,
  WorldCommandPolicies,
  WorldEvent,
  WorldProjection,
} from '@aivilization/world';
import {
  handleAgentStartProcessCommand,
  planDefinitionTransferEvents,
  w1RealPorts,
  w1StationSlotsOf,
  withOverlayDrafts,
  withPreciseBatchNarrowing,
} from '@aivilization/world';
import { decideProcessV2, type ProcessV2Command } from '@aivilization/materials';
import { productionProcessV2PolicyOf } from './productionProcessV2/policy';
import { createEventEnvelope, createSeededRandom, type CivEnvelope } from '@aivilization/sim-core';
import type { OpenSocietyW1State } from './types';
import { executeLifeTool } from './lifeTools';
import { executeCommerceTool } from './commerceTools';
import { executeReviewTool, REVIEW_TOOLS_BY_NAME_V1 } from './reviews/reviewTools';
import { executeLogisticsTool } from './logisticsTools';
import { expireProposals } from '@aivilization/collaboration';
import { executeCollaborationTool } from './collaborationTools';
import {
  validateOpenToolArguments,
  type OpenToolDefinition,
  type OpenToolRequest,
  type OpenToolResult,
} from '@aivilization/agent-runtime';
import { validInformationId } from '@aivilization/information';
import { syncEnterpriseCounterShelvesNow } from './enterprise/restockCadence';
import {
  AI_NATIVE_TOOLS,
  executeAiNativeTool,
  isAiNativeCapability,
  isAiNativeToolSetEnabled,
  type AiNativeHooks,
} from './aiNative';
import { canContributeEnterpriseInventory } from './aiNative/executors/shared';
import { buildPostRulingEnforcementEffects } from './justiceCredit';
import { executeCommunicationTool } from './communicationTools';
import { CITY_CHANNELS_VERSION, CITY_SERVICES_AUTHOR } from '@aivilization/content';
import { prepareCityChannelInstallation } from './cityChannels';
import { routeCityAppAct, CITY_APP_TOOLS_BY_NAME_V1 } from './cityApps/cityAppTools';
import { executeCityAppTool } from './cityApps/cityAppExecute';
import {
  OPEN_SOCIETY_TOOLS,
  OPEN_SOCIETY_TOOLS_BY_NAME,
  OPEN_CAPABILITY_CATALOG_VERSION,
  OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS_TEMPERAMENT,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_MEMORY_V2,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_ASSOCIATIVE_RECALL,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_EXPERIENCE_GRAPH,
  OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_TEMPERAMENT,
} from './catalog';
import { withFilled, withMechanicalArguments } from './mechanicalArguments';
import { buildOpenResidentContext, observeResidentWorld } from './context';
import {
  lifeSpineSourceEventsOfCommit,
  projectLifeSpine,
  type LifeSpineMilestone,
  type LifeSpineSourceEvent,
} from './lifeSpine';
import { buildTownReference, townReferenceInputs, type TownReference } from './townReference';
import { readFiscalObservation } from './fiscalObservation';
import { executeCognitionTool } from './cognitionTools';
import { executeInformationTool, type ToolExecution } from './informationTools';
import {
  digest,
  forEachCommittedRecord,
  OpenSocietyJournal,
  type OpenSocietyJournalStorage,
} from './journal';
import { generatedNewcomers, openWorldPolicies, serializableWorldPolicy } from './manifest';
import { verifiedTownDefinition } from './townDefinition';
import { checkHighRiskAction } from './ledger/highRiskAction';
import { HIGH_RISK_ACTION_CHECK_VERSION, type HighRiskActionCheck } from '@aivilization/memory';
import { executeScheduleTool } from './scheduleTools';
import { HOUSEHOLD_TOOLS_BY_NAME_V1, executeHouseholdTool } from './household/householdTools';
import type { HouseholdEvent } from './household/householdTypes';
import { householdCareReasons } from './household/householdSignals';
import {
  householdEstateSuccession,
  nextHouseholdDueAt,
  planHouseholdSettlements,
} from './household/householdSettlement';
import { applyOpenSocietyEffects } from './state';
import { advanceW3Cadences } from './w3Cadences';
import { advanceW4Cadences } from './w4Cadences';
import {
  advanceDomainCadences,
  advanceEnterpriseRestockCadences,
  advanceOutsideWorldNodeCadence,
} from './cadences/registry';
import {
  advanceEnterpriseOrgCadences,
  buildDelegatedActionEvent,
  nextEnterpriseOrgBoundary,
} from './enterpriseOrg';
import {
  activePayrollReserveCents,
  earnedPayrollArrears,
  ENTERPRISE_OPERATING_POLICY_VERSION,
  isDelegatedManager,
  isEnterpriseOwnerOrManager,
  STANDING_SUPPLY_CONTRACT_VERSION,
  unpaidEarnedCents,
  type EnterpriseOperatingPolicy,
  type EnterpriseSkuPolicy,
  type StandingSupplyContract,
} from '@aivilization/enterprise';
import { asAgentId } from '@aivilization/sim-core';
import {
  DEFAULT_MIN_FLOOR_AREA_SQM,
  handleSetEnterpriseOperatingPolicyCommand,
  handleTurnkeyConstructionStart,
  industryUseSpaceConfigOf,
  makeEnterpriseOrgEvent,
  readStandingSupplyContracts,
  w3PropertyStateOf,
} from '@aivilization/world';
import {
  currentPortDepthUsage,
  outsidePortV3SeedOf,
  outsidePortV3TermsOf,
} from './outsidePortV3Commands';
import { aiErr, aiOk, centsToYuan, enrichRefusal, yuanToCents } from './aiNative';
import { planPublicInfraUpgrade } from './publicInfra';
import {
  parseCustomServicePolicy,
  planBookCustomVenue,
  planBuyBundle,
  planBuyPrepaidCard,
  planOpenCustomVenue,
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
import { ToolRefusal, stringArg } from './arguments';
import { publicMoneyView, publicServicesView } from './publicMoney';
import { settleMoodAfterAdvance } from './mood/moodHook';
import type {
  OpenSocietyCommit,
  OpenSocietyEffects,
  OpenSocietyManifest,
  OpenSocietyState,
  ResidentExperience,
  ResidentIdentity,
  ResidentRuntimeState,
  ResidentTurn,
} from './types';
import { lastFinishedTurn } from './residentTurns';
import { firstDeathInstant } from './deathInstant';
import { RESIDENT_DEATH_HEALTH_TOLERANCE } from '@aivilization/society';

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
    effects.communicationEvents?.length ||
    effects.cognitiveEvents?.length ||
    effects.collaborationEvents?.length ||
    effects.collectiveEvents?.length ||
    effects.sharedRecordsEvents?.length ||
    effects.coordinationEvents?.length ||
    effects.reviewEvents?.length ||
    effects.arrivals?.length ||
    effects.placeReads?.length ||
    effects.inPersonStatements?.length ||
    effects.householdEvents?.length ||
    effects.activityEvents?.length ||
    effects.cityChannels !== undefined ||
    effects.townStatsBulletin !== undefined ||
    effects.effectOrder !== undefined,
  );
}

export type AssociativeRecallOverride = boolean | { readonly variant?: 'facts' | 'thought' };
export type SpontaneousRecallOverride = boolean | { readonly variant?: 'facts' | 'thought' };

/** Replay/counterfactual overrides for the legacy switch and the phase-1 split switches. */
export type MemoryArchitectureOverride = {
  readonly associativeRecall?: AssociativeRecallOverride;
  /** `resident-experience-graph`: graph + extended active recall fields (default unchanged). */
  readonly experienceGraph?: boolean;
  /** `resident-spontaneous-recall`: L1/L2 natural-wake surfacing; requires the graph switch. */
  readonly spontaneousRecall?: SpontaneousRecallOverride;
};

function applyLegacyAssociativeOverride(
  manifest: OpenSocietyManifest,
  choice: AssociativeRecallOverride,
): OpenSocietyManifest {
  const on = choice !== false;
  const variant = typeof choice === 'object' && choice !== null ? choice.variant : undefined;
  const enabled = manifest.enabledG2Features ?? [];
  const alreadyOn = enabled.includes('resident-associative-recall');
  const currentTerms = manifest.townDefinition?.gen2?.associativeRecall;
  if (!on && !alreadyOn && currentTerms === undefined) return manifest;
  if (on && manifest.townDefinition?.gen2 === undefined)
    throw new Error('associative-override-needs-gen2-definition');
  if (on && manifest.townDefinition?.gen2?.memory === undefined)
    throw new Error('associative-override-needs-resident-memory-v2');
  const nextEnabled = on
    ? alreadyOn
      ? enabled
      : [...enabled, 'resident-associative-recall' as const]
    : enabled.filter((key) => key !== 'resident-associative-recall');
  const townDefinition =
    manifest.townDefinition === undefined
      ? undefined
      : (() => {
          const gen2 = manifest.townDefinition.gen2;
          if (gen2 === undefined) return manifest.townDefinition;
          if (!on) {
            const rest = { ...gen2 };
            delete rest.associativeRecall;
            return { ...manifest.townDefinition, gen2: rest };
          }
          const preservedVariant =
            variant ??
            (currentTerms?.version === 'resident-associative-recall-v1'
              ? currentTerms.variant
              : undefined);
          const nextTerms = {
            version: 'resident-associative-recall-v1' as const,
            ...(preservedVariant === undefined ? {} : { variant: preservedVariant }),
          };
          return {
            ...manifest.townDefinition,
            gen2: { ...gen2, associativeRecall: nextTerms },
          };
        })();
  const rest = { ...manifest };
  delete rest.enabledG2Features;
  delete rest.townDefinition;
  return {
    ...rest,
    ...(nextEnabled.length === 0 ? {} : { enabledG2Features: nextEnabled }),
    ...(townDefinition === undefined ? {} : { townDefinition }),
  };
}

function applySplitRecallOverrides(
  manifest: OpenSocietyManifest,
  override: Pick<MemoryArchitectureOverride, 'experienceGraph' | 'spontaneousRecall'>,
): OpenSocietyManifest {
  const graphChoice = override.experienceGraph;
  const spontChoice = override.spontaneousRecall;
  if (graphChoice === undefined && spontChoice === undefined) return manifest;
  const enabled = manifest.enabledG2Features ?? [];
  const gen2 = manifest.townDefinition?.gen2;
  const keyLegacy = 'resident-associative-recall' as const;
  const keyGraph = 'resident-experience-graph' as const;
  const keySpont = 'resident-spontaneous-recall' as const;
  const legacyOn = enabled.includes(keyLegacy) || gen2?.associativeRecall !== undefined;
  const currentGraph =
    legacyOn || enabled.includes(keyGraph) || gen2?.experienceGraph !== undefined;
  const currentSpont =
    legacyOn || enabled.includes(keySpont) || gen2?.spontaneousRecall !== undefined;
  const graphOn = graphChoice === undefined ? currentGraph : graphChoice;
  const spontRequestedOn =
    typeof spontChoice === 'object' && spontChoice !== null ? true : spontChoice;
  if (spontRequestedOn === true && !graphOn)
    throw new Error('spontaneous-recall-needs-experience-graph');
  const spontOn = spontRequestedOn === undefined ? currentSpont : spontRequestedOn;
  const variant =
    typeof spontChoice === 'object' && spontChoice !== null ? spontChoice.variant : undefined;
  // A legacy manifest with both switches already on can keep its legacy clause unless a split
  // override actually changes one of the two switches or the wording variant.
  const keepLegacyClause =
    legacyOn &&
    graphOn &&
    spontOn &&
    graphOn === currentGraph &&
    spontOn === currentSpont &&
    variant === undefined;
  const wantLegacy = legacyOn && keepLegacyClause;
  const wantGraphClause = graphOn && !keepLegacyClause;
  const wantSpontClause = graphOn && spontOn && !keepLegacyClause;
  const sameEnabled = (key: typeof keyLegacy | typeof keyGraph | typeof keySpont, on: boolean) =>
    enabled.includes(key) === on;
  const legacyClauseOk =
    gen2?.associativeRecall !== undefined &&
    (variant === undefined || gen2.associativeRecall.variant === variant);
  const graphClauseOk = gen2?.experienceGraph !== undefined;
  const currentSpontClause = gen2?.spontaneousRecall;
  const preservedVariant =
    variant ??
    (currentSpontClause?.version === 'resident-spontaneous-recall-v1'
      ? currentSpontClause.variant
      : gen2?.associativeRecall?.version === 'resident-associative-recall-v1'
        ? gen2.associativeRecall.variant
        : undefined);
  const spontClauseOk =
    currentSpontClause !== undefined && currentSpontClause.variant === preservedVariant;
  const needsClauseChanges =
    (!wantLegacy && legacyOn) ||
    (wantLegacy && !legacyClauseOk) ||
    (!wantGraphClause && gen2?.experienceGraph !== undefined) ||
    (wantGraphClause && !graphClauseOk) ||
    (!wantSpontClause && currentSpontClause !== undefined) ||
    (wantSpontClause && !spontClauseOk);
  if (
    sameEnabled(keyLegacy, wantLegacy) &&
    sameEnabled(keyGraph, wantGraphClause) &&
    sameEnabled(keySpont, wantSpontClause) &&
    !needsClauseChanges
  )
    return manifest;
  if (
    (wantLegacy || wantGraphClause || wantSpontClause) &&
    manifest.townDefinition?.gen2 === undefined
  )
    throw new Error('experience-graph-override-needs-gen2-definition');
  if (
    (wantLegacy || wantGraphClause || wantSpontClause) &&
    manifest.townDefinition?.gen2?.memory === undefined
  )
    throw new Error('experience-graph-override-needs-resident-memory-v2');
  let nextEnabled = [...enabled];
  const setKey = (key: typeof keyLegacy | typeof keyGraph | typeof keySpont, on: boolean) => {
    if (on && !nextEnabled.includes(key)) nextEnabled = [...nextEnabled, key];
    if (!on) nextEnabled = nextEnabled.filter((entry) => entry !== key);
  };
  setKey(keyLegacy, wantLegacy);
  setKey(keyGraph, wantGraphClause);
  setKey(keySpont, wantSpontClause);
  const townDefinition =
    manifest.townDefinition === undefined
      ? undefined
      : (() => {
          const baseGen2 = manifest.townDefinition.gen2;
          if (baseGen2 === undefined) return manifest.townDefinition;
          const nextGen2 = { ...baseGen2 };
          if (!wantLegacy) delete nextGen2.associativeRecall;
          else {
            const current = nextGen2.associativeRecall;
            const preserved = variant ?? current?.variant;
            nextGen2.associativeRecall = {
              version: 'resident-associative-recall-v1',
              ...(preserved === undefined ? {} : { variant: preserved }),
            };
          }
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
  delete rest.enabledG2Features;
  delete rest.townDefinition;
  return {
    ...rest,
    ...(nextEnabled.length === 0 ? {} : { enabledG2Features: nextEnabled }),
    ...(townDefinition === undefined ? {} : { townDefinition }),
  };
}

/**
 * Memory replay/counterfactual hook: weave `resident-associative-recall-v1` (legacy, both graph
 * and spontaneous) or the phase-1 split switches (`resident-experience-graph`,
 * `resident-spontaneous-recall`) into an in-memory effective manifest without rewriting the
 * archive manifest. The journal keeps its original manifest bytes and hash chain; the
 * runtime/context/wake see the woven features. Fails closed when the town has no gen2 definition
 * to carry the clause or when spontaneous recall is requested without the experience graph.
 */
export function effectiveManifestWithOverrides(
  manifest: OpenSocietyManifest,
  override: MemoryArchitectureOverride | undefined,
): OpenSocietyManifest {
  if (override === undefined) return manifest;
  const withLegacy =
    override.associativeRecall === undefined
      ? manifest
      : applyLegacyAssociativeOverride(manifest, override.associativeRecall);
  return applySplitRecallOverrides(withLegacy, override);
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
  /**
   * Terms last shown to each resident, by handle: what a buyer/seller saw on a menu line. A later
   * `do` compares the live price and stock against this baseline; it is a read-model memory, not
   * a world fact and is never journalled.
   */
  private readonly seenTermsByActor = new Map<string, Map<string, SeenTerms>>();
  /** The exact menu line text each generated line carried, keyed to its terms: a later do is
   *  consented only for lines the resident model was actually delivered, not merely generated. */
  private readonly menuTermsByActor = new Map<string, Map<string, Map<string, SeenTerms>>>();
  private seenTermsFor(actorId: string): Map<string, SeenTerms> {
    let map = this.seenTermsByActor.get(actorId);
    if (map === undefined) {
      map = new Map<string, SeenTerms>();
      this.seenTermsByActor.set(actorId, map);
    }
    return map;
  }
  private rememberMenuTerms(
    actorId: string,
    items: readonly {
      readonly handle: string;
      readonly label?: string;
      readonly needs?: 'quantity' | 'amount';
      readonly asks?: readonly ('to' | 'when' | 'text')[];
      readonly unitPriceCents?: number;
      readonly availableQuantity?: number;
    }[],
    lines?: readonly string[],
  ): void {
    if (this.aiNativeToolSet) return;
    const map = this.seenTermsFor(actorId);
    let byLine = this.menuTermsByActor.get(actorId);
    if (byLine === undefined) {
      byLine = new Map<string, Map<string, SeenTerms>>();
      this.menuTermsByActor.set(actorId, byLine);
    }
    const keepLine = (line: string, terms: ReadonlyMap<string, SeenTerms>) => {
      byLine.delete(line);
      byLine.set(line, new Map(terms));
      while (byLine.size > 2_000) {
        const oldest = byLine.keys().next().value;
        if (oldest === undefined) break;
        byLine.delete(oldest);
      }
    };
    for (const item of items) {
      if (item.unitPriceCents === undefined && item.availableQuantity === undefined) continue;
      const terms: SeenTerms = {
        ...(item.unitPriceCents === undefined ? {} : { unitPriceCents: item.unitPriceCents }),
        ...(item.availableQuantity === undefined
          ? {}
          : { availableQuantity: item.availableQuantity }),
      };
      map.set(item.handle, terms);
      if (item.label === undefined) continue;
      const line = `[${item.handle}] ${item.label}${menuArgumentHint({
        label: item.label,
        ...(item.needs === undefined ? {} : { needs: item.needs }),
        ...(item.asks === undefined ? {} : { asks: item.asks }),
      })}`;
      keepLine(line, new Map([[item.handle, terms]]));
    }
    // Inline [handle] mentions in a shown status line: remember the whole line text so only a
    // complete delivered line consents, exactly like a menu line.
    for (const line of lines ?? []) {
      const handles = [...line.matchAll(/\[(h[0-9a-z]{6,})\]/gu)].map((match) => match[1]!);
      const terms = new Map<string, SeenTerms>();
      for (const handle of new Set(handles)) {
        const found = map.get(handle);
        if (found !== undefined) terms.set(handle, found);
      }
      if (terms.size > 0) keepLine(line, terms);
    }
  }
  /** Terms for the complete lines the model was actually sent; an empty list proves none seen. */
  private seenTermsFromLines(actorId: string, lines: readonly string[]): Map<string, SeenTerms> {
    if (this.aiNativeToolSet) return new Map<string, SeenTerms>();
    const map = new Map<string, SeenTerms>();
    const byLine = this.menuTermsByActor.get(actorId);
    if (byLine === undefined) return map;
    for (const line of lines) {
      const terms = byLine.get(line);
      if (terms === undefined) continue;
      for (const [handle, seen] of terms) map.set(handle, seen);
    }
    return map;
  }
  /**
   * heterogeneous-brain-v1 (RFC W4 §4): the operator ledger and policy of a town whose manifest
   * carries `brainTiers`; undefined for every other town, whose commits are then exactly as before.
   */
  private readonly brain: BrainAttention | undefined;
  /** Set while a promotion commit is being written, so it never promotes again. */
  private promoting = false;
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
  private lifeSpineCache:
    | {
        readonly count: number;
        readonly nextSeq: number;
        readonly events: readonly LifeSpineSourceEvent[];
      }
    | undefined;
  private lifeSpineSources(): readonly LifeSpineSourceEvent[] {
    const count = this.journal.commitCount;
    const cache = this.lifeSpineCache;
    if (cache !== undefined && cache.count === count) return cache.events;
    const from = cache !== undefined && cache.count < count ? cache.count + 1 : 1;
    const events: LifeSpineSourceEvent[] =
      cache !== undefined && cache.count < count ? [...cache.events] : [];
    let seq = cache !== undefined && cache.count < count ? cache.nextSeq : 1;
    for (let start = from; start <= count; start += 512)
      for (const commit of this.journal.readCommits(start, 512)) {
        const added = lifeSpineSourceEventsOfCommit(commit, seq);
        events.push(...added);
        seq += added.length;
      }
    const next = { count, nextSeq: seq, events };
    this.lifeSpineCache = next;
    return next.events;
  }
  private lifeSpineFor(actorId: string): readonly LifeSpineMilestone[] | undefined {
    if (!g2Enabled(this.manifest, 'resident-memory-v2')) return undefined;
    return projectLifeSpine({
      actorId,
      events: this.lifeSpineSources(),
      now: this.state.world.clock.now,
    });
  }
  private readonly aiNativeToolSet: boolean;
  private aiNativeHooks(): AiNativeHooks {
    return {
      onContributeEnterpriseInventory: ({
        state,
        actorId,
        enterpriseId,
        commodity,
        quantity,
        note,
        requestId,
      }) => {
        const ent = state.world.enterprises[enterpriseId];
        if (ent === undefined || ent.status !== 'active') {
          return aiErr(
            'enterprise-not-operational',
            `企业「${enterpriseId}」不存在或已停业，无法补入物资。`,
            '请先调用 query({topic:"business", scope:"mine"}) 核对企业 ID。',
          );
        }
        if (!canContributeEnterpriseInventory(state.world, ent, actorId)) {
          return aiErr(
            'sole-owner-required',
            `为避免多股东混账，仅 100% 独资私企主或国营公用事业现任负责人/在职管事员工可将随身物资直接划入「${ent.name}」店仓。`,
            `若需采购，请直接传 asEnterpriseId:"${enterpriseId}" 调用 trade({act:"import"/"buy", ...})。`,
          );
        }
        if (!Number.isFinite(quantity) || quantity <= 0) {
          return aiErr(
            'invalid-quantity',
            '划转数量必须是大于 0 的数字。',
            `例如 pay({to:"enterprise:${enterpriseId}", commodity:"${commodity}", quantity:10})。`,
          );
        }
        const me = state.world.agents[actorId];
        const available = me?.inventory[commodity] ?? 0;
        if (available < quantity) {
          return aiErr(
            `insufficient ${commodity}: required ${quantity}, available ${available}`,
            `你随身「${commodity}」不足（需要 ${quantity}，当前仅 ${available}）。`,
            `请先核对随身数量或调用 trade({act:"import", item:"${commodity}", quantity:${quantity}, asEnterpriseId:"${enterpriseId}"}) 直接为企业补货。`,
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
          'ai.pay.contribute_inventory',
          { worldEvents: [ev] },
          { enterpriseId, commodity, quantity, ...(note === undefined ? {} : { note }) },
        );
        return aiOk(
          'pay',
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
      onSetEnterprisePolicy: ({
        state: _snapshotState,
        actorId,
        enterpriseId,
        rawPolicy,
        placeId,
        requestId,
      }) => {
        void _snapshotState;
        const state = this.state;
        const existingFirm = state.world.enterprises[enterpriseId];
        const existingPolicy = existingFirm?.operatingPolicy;
        const actingAsDelegated =
          existingFirm !== undefined && isDelegatedManager(existingFirm, actorId);
        const skusInput =
          rawPolicy.skus !== null &&
          typeof rawPolicy.skus === 'object' &&
          !Array.isArray(rawPolicy.skus)
            ? (rawPolicy.skus as Readonly<Record<string, unknown>>)
            : {};
        const skus: Record<string, EnterpriseSkuPolicy> = {};
        for (const [commodity, entry] of Object.entries(skusInput)) {
          if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
          const rec = entry as Readonly<Record<string, unknown>>;
          const retailPriceCents =
            rec.retailPriceYuan === undefined ? undefined : yuanToCents(rec.retailPriceYuan);
          const maxBuyPriceCents =
            rec.maxBuyPriceYuan === undefined ? undefined : yuanToCents(rec.maxBuyPriceYuan);
          const targetShelf =
            typeof rec.targetShelf === 'number' && Number.isFinite(rec.targetShelf)
              ? Math.max(0, Math.floor(rec.targetShelf))
              : undefined;
          const targetStock =
            typeof rec.targetStock === 'number' && Number.isFinite(rec.targetStock)
              ? Math.max(0, Math.floor(rec.targetStock))
              : undefined;
          skus[commodity] = {
            commodity,
            ...(retailPriceCents === undefined ? {} : { retailPriceCents }),
            ...(targetShelf === undefined ? {} : { targetShelf }),
            ...(targetStock === undefined ? {} : { targetStock }),
            ...(maxBuyPriceCents === undefined ? {} : { maxBuyPriceCents }),
          };
        }
        const cashReserveCents =
          rawPolicy.cashReserveYuan === undefined
            ? (existingPolicy?.cashReserveCents ?? 0)
            : (yuanToCents(rawPolicy.cashReserveYuan, { allowZero: true }) ?? 0);
        // Batch B2: optional delegated managers & output piecework bonus config.
        // When a delegated manager updates daily prices without specifying these fields, preserve
        // existing owner-configured values so routine updates never fail or wipe them; if a
        // manager explicitly passes a changed value, the domain guard rejects it.
        const rawManagerIds = Array.isArray(rawPolicy.managerIds)
          ? rawPolicy.managerIds
              .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
              .map((x) => asAgentId(x.trim()))
          : undefined;
        const managerIds = rawManagerIds !== undefined ? rawManagerIds : existingPolicy?.managerIds;
        const rawPieceBonusBps =
          typeof rawPolicy.pieceBonusBps === 'number' && Number.isFinite(rawPolicy.pieceBonusBps)
            ? Math.round(rawPolicy.pieceBonusBps)
            : undefined;
        const pieceBonusBps =
          rawPieceBonusBps !== undefined ? rawPieceBonusBps : existingPolicy?.pieceBonusBps;
        const rawPieceBonusPerBatchCents =
          rawPolicy.pieceBonusPerBatchCents !== undefined &&
          typeof rawPolicy.pieceBonusPerBatchCents === 'number' &&
          Number.isFinite(rawPolicy.pieceBonusPerBatchCents)
            ? Math.max(0, Math.round(rawPolicy.pieceBonusPerBatchCents))
            : rawPolicy.pieceBonusPerBatchYuan !== undefined
              ? (yuanToCents(rawPolicy.pieceBonusPerBatchYuan, { allowZero: true }) ?? undefined)
              : undefined;
        const pieceBonusPerBatchCents =
          rawPieceBonusPerBatchCents !== undefined
            ? rawPieceBonusPerBatchCents
            : existingPolicy?.pieceBonusPerBatchCents;
        const policy: EnterpriseOperatingPolicy = {
          version: ENTERPRISE_OPERATING_POLICY_VERSION,
          updatedAt: state.world.clock.now,
          updatedBy: asAgentId(actorId),
          cashReserveCents,
          autoRestock: rawPolicy.autoRestock !== false,
          preferLocal: rawPolicy.preferLocal !== false,
          skus,
          ...(managerIds === undefined || managerIds.length === 0 ? {} : { managerIds }),
          ...(pieceBonusBps === undefined || pieceBonusBps <= 0 ? {} : { pieceBonusBps }),
          ...(pieceBonusPerBatchCents === undefined || pieceBonusPerBatchCents <= 0
            ? {}
            : { pieceBonusPerBatchCents }),
        };
        const handled = handleSetEnterpriseOperatingPolicyCommand({
          projection: state.world,
          enterpriseId,
          actorId,
          policy,
          ...(placeId === undefined ? {} : { placeId }),
          simulationId: this.manifest.simulationId,
          requestId,
          nextSequence: state.worldSequence + 1,
          at: state.world.clock.now,
        });
        if (!handled.accepted) {
          return enrichRefusal('business', handled.reason);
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
        const customServiceParsed = parseCustomServicePolicy(rawPolicy);
        if (!customServiceParsed.ok) {
          return enrichRefusal('business', customServiceParsed.reason);
        }
        let openedVenue:
          | {
              readonly venueId: string;
              readonly serviceLabel: string;
              readonly unitPriceYuan: number;
              readonly capacity: number;
              readonly premisesId: string;
            }
          | undefined;
        if (customServiceParsed.value !== undefined) {
          const venueRes = planOpenCustomVenue({
            state,
            manifest: this.manifest,
            workingWorld: working,
            actorId,
            enterpriseId,
            spec: customServiceParsed.value,
            requestId: `${requestId}:venue`,
            nextSequence: nextSeq,
          });
          if (venueRes.status !== 'accepted') {
            return enrichRefusal('business', venueRes.reason);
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
          'ai.business.set_policy',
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
        const autoRestockInputNote =
          uncoveredShortInputs.length === 0
            ? undefined
            : `提示：autoRestock 仅自动补齐 policy.skus 中的零售柜台商品，不自动采购产线原料；当前缺料（${uncoveredShortInputs.join('、')}）请用 trade({act:"import", item:"${uncoveredShortInputs[0]!}", quantity:10, asEnterpriseId:"${enterpriseId}"}) 以企业名义采购（或用 pay({to:"enterprise:${enterpriseId}", commodity:"${uncoveredShortInputs[0]!}", quantity:<N>}) 将随身原料补入仓）。`;
        return aiOk(
          'business',
          {
            enterpriseId,
            autoRestock: handled.policy.autoRestock,
            preferLocal: handled.policy.preferLocal,
            cashReserveYuan: centsToYuan(handled.policy.cashReserveCents),
            clampedSkus: handled.clampedSkus,
            ...(shelfSynced.shelved.length === 0 ? {} : { shelved: shelfSynced.shelved }),
            ...(openedVenue === undefined ? {} : { customVenue: openedVenue }),
            ...(autoRestockInputNote === undefined ? {} : { restockNote: autoRestockInputNote }),
          },
          [
            `已更新企业 ${enterpriseId} 声明式经营策略（自动补货：${handled.policy.autoRestock ? '开' : '关'}）`,
            ...(shelfSynced.shelved.length === 0
              ? []
              : [
                  `已立即从库房上架：${shelfSynced.shelved.map((s) => `${s.commodity} ×${s.quantity}`).join('、')}`,
                ]),
            ...(openedVenue === undefined
              ? []
              : [
                  `已开放自定义在场服务「${openedVenue.serviceLabel}」（场地 ${openedVenue.premisesId}，容量 ${openedVenue.capacity} 位，${openedVenue.unitPriceYuan} 元/次，venueId=${openedVenue.venueId}）`,
                ]),
            ...(handled.clampedSkus.length > 0
              ? [`国营限价已自动夹紧：${handled.clampedSkus.join('、')}`]
              : []),
            ...(autoRestockInputNote === undefined ? [] : [autoRestockInputNote]),
          ],
        );
      },
      onBookCustomVenue: ({ state, actorId, venueId, stayMinutes, mode, requestId }) => {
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
          ...(policies.wellbeing?.policyVersion === undefined
            ? {}
            : { wellbeingPolicyVersion: policies.wellbeing.policyVersion }),
        });
        if (res.status !== 'accepted') {
          return enrichRefusal(mode === 'buy' ? 'trade' : 'live', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.venue.book',
          { worldEvents: res.events },
          {
            venueId,
            seat: res.seat,
            priceCents: res.priceCents,
            recovery: res.recovery,
            mode,
          },
        );
        return aiOk(
          mode === 'buy' ? 'trade' : 'live',
          {
            venueId,
            serviceLabel: res.venueLabel,
            seat: res.seat,
            priceYuan: centsToYuan(res.priceCents),
            recovery: res.recovery,
          },
          [
            `已在「${res.venueLabel}」完成到店体验（座位 #${res.seat}，实付 ${centsToYuan(res.priceCents)} 元）`,
          ],
        );
      },
      onPublishBundle: ({
        state,
        actorId,
        enterpriseId,
        bundleId,
        items,
        serviceText,
        priceCents,
        card,
        requestId,
      }) => {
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
          return enrichRefusal('trade', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.bundle.publish',
          { worldEvents: res.events },
          { bundleId: res.bundleId, priceCents, hasCard: card !== undefined },
        );
        return aiOk(
          'trade',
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
            `已上架组合套餐「${serviceText}」（${centsToYuan(priceCents)} 元，bundleId=${res.bundleId}）${card === undefined ? '' : `并开放 ${card.totalUses} 次预付卡（${centsToYuan(card.priceCents)} 元）`}`,
          ],
        );
      },
      onBuyBundle: ({ state, actorId, bundleId, quantity, requestId }) => {
        const res = planBuyBundle({
          state,
          manifest: this.manifest,
          actorId,
          bundleId,
          quantity,
          requestId,
        });
        if (res.status !== 'accepted') {
          return enrichRefusal('trade', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.bundle.buy',
          { worldEvents: res.events },
          { bundleId, quantity },
        );
        return aiOk('trade', { bundleId, quantity }, [`已购买套餐 ${bundleId} ×${quantity}`]);
      },
      onBuyPrepaidCard: ({ state, actorId, bundleId, requestId }) => {
        const res = planBuyPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          bundleId,
          requestId,
        });
        if (res.status !== 'accepted') {
          return enrichRefusal('trade', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.card.buy',
          { worldEvents: res.events },
          { bundleId, cardId: res.cardId },
        );
        return aiOk('trade', { cardId: res.cardId, bundleId }, [
          `已购买预付次卡 ${res.cardId}（套餐 ${bundleId}）`,
        ]);
      },
      onRedeemPrepaidCard: ({ state, actorId, cardId, uses, requestId }) => {
        const res = planRedeemPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          cardId,
          uses,
          requestId,
        });
        if (res.status !== 'accepted') {
          return enrichRefusal('trade', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.card.redeem',
          { worldEvents: res.events },
          { cardId, uses },
        );
        return aiOk('trade', { cardId, uses }, [`已核销预付次卡 ${cardId}（${uses} 次）`]);
      },
      onRefundPrepaidCard: ({ state, actorId, cardId, requestId }) => {
        const res = planRefundPrepaidCard({
          state,
          manifest: this.manifest,
          actorId,
          cardId,
          requestId,
        });
        if (res.status !== 'accepted') {
          return enrichRefusal('trade', res.reason);
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.card.refund',
          { worldEvents: res.events },
          { cardId },
        );
        return aiOk('trade', { cardId }, [`已退还预付次卡 ${cardId} 剩余未使用次数金额`]);
      },
      onTurnkeyBuild: ({
        state,
        actorId,
        parcelId,
        areaSqm,
        spec,
        use,
        maxBudgetCents,
        requestId,
      }) => {
        const law = this.townDefinition.w2?.builtStock;
        if (law === undefined) {
          return aiErr(
            'built-stock-not-enabled',
            '本镇未启用建筑与建材法规则，无法包工包料建房。',
            '调用 query({topic:"property"}) 查看本镇可用不动产操作。',
          );
        }
        const permitTerms = this.townDefinition.w3?.permits;
        const minArea =
          (permitTerms as { readonly minFloorAreaSqm?: number } | undefined)?.minFloorAreaSqm ??
          DEFAULT_MIN_FLOOR_AREA_SQM;
        const requestedArea = areaSqm ?? minArea;
        const propState = w3PropertyStateOf(state.world);
        const usedPermits = propState.construction?.usedPermits ?? {};
        const permit = Object.values(propState.permits ?? {}).find(
          (entry) =>
            entry.parcelId === parcelId &&
            entry.applicantId === actorId &&
            entry.status === 'granted' &&
            usedPermits[entry.permitId] === undefined,
        );
        const resolvedSpecId = spec ?? law.specs[0]?.specId;
        if (resolvedSpecId === undefined) {
          return aiErr(
            'spec-not-found',
            '本镇没有可用的建筑规格。',
            '调用 query({topic:"property"}) 查看地块与许可信息。',
          );
        }
        const floorUse =
          use === 'commercial' || use === 'industrial' || use === 'residential'
            ? use
            : use === 'civic'
              ? 'public'
              : permit?.use === 'commercial'
                ? 'commercial'
                : 'residential';
        const processId = `turnkey:${requestId}`;
        const buildingId = `bldg:${parcelId}:${state.worldSequence + 1}`;
        const portTerms = outsidePortV3TermsOf(this.manifest);
        const extPolicy =
          state.world.townSafeguards?.policy.externalTrade ??
          this.townDefinition.economy.externalTrade;
        const handled = handleTurnkeyConstructionStart({
          projection: state.world,
          law,
          ...(permitTerms === undefined ? {} : { permitTerms }),
          ...(permit === undefined ? {} : { permitId: permit.permitId }),
          processId,
          parcelId,
          buildingId,
          builderId: actorId,
          specId: resolvedSpecId,
          ...(industryUseSpaceConfigOf(this.townDefinition.industry) === undefined
            ? {}
            : { useSpace: industryUseSpaceConfigOf(this.townDefinition.industry)! }),
          floors: [{ level: 1, areaM2: requestedArea, use: floorUse }],
          minFloorAreaSqm: minArea,
          maxBudgetCents,
          preferLocal: true,
          ...(portTerms === undefined
            ? {}
            : {
                portTerms,
                portSeed: outsidePortV3SeedOf(this.manifest),
                portUsage: currentPortDepthUsage(state),
              }),
          ...(extPolicy === undefined ? {} : { externalTradePolicy: extPolicy }),
          laborTier: 'ordinary',
          laborMs: 3_600_000,
          durationMs: 86_400_000,
          at: state.world.clock.now,
          nextSequence: state.worldSequence + 1,
          simulationId: this.manifest.simulationId,
          requestId,
        });
        if (!handled.accepted) {
          const nextHint = handled.reason.includes('permit')
            ? `先调用 property({act:"permit_apply", parcelId:"${parcelId}", use:"${floorUse}", areaSqm:${requestedArea}}) 申请开发许可，获批后再开工。`
            : handled.reason.includes('parcel-not-held') ||
                handled.reason.includes('builder-not-holder')
              ? `地块「${parcelId}」尚未登记在你的使用权名下：先调用 query({topic:"property"}) 查看可用地块，或通过 property({act:"land_grant", parcelId:"${parcelId}", to:"${actorId}"}) 取得使用权后再开工。`
              : handled.reason.includes('over-budget')
                ? `请提高 maxBudgetYuan 或缩小 areaSqm（最小 ${minArea}㎡），或先调用 query({topic:"market"}) 查看建材报价。`
                : undefined;
          return enrichRefusal('property', handled.reason, handled.detail, {
            ...(nextHint === undefined ? {} : { nextHint }),
          });
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.property.turnkey_build',
          { worldEvents: [...handled.events] },
          handled.data,
        );
        return aiOk(
          'property',
          {
            processId: handled.data.processId,
            buildingId: handled.data.buildingId,
            localSpendYuan: centsToYuan(handled.data.localSpendCents),
            importSpendYuan: centsToYuan(handled.data.importSpendCents),
            totalSpendYuan: centsToYuan(handled.data.totalSpendCents),
            materials: handled.data.materials,
          },
          [
            `包工包料开工 ${requestedArea}㎡（本地采购 ${centsToYuan(handled.data.localSpendCents)} 元，口岸补缺 ${centsToYuan(handled.data.importSpendCents)} 元，总计 ${centsToYuan(handled.data.totalSpendCents)} 元）`,
          ],
        );
      },
      onHouseholdMutualAid: ({ state, actorId, shortfallCents, purposeNote, requestId }) => {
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
          'ai.household.mutual_aid',
          { worldEvents: [...plan.events] },
          { spouseId: plan.spouseId, recipientId: actorId, amountCents: plan.amountCents },
        );
        return { ok: true, spouseId: plan.spouseId, amountCents: plan.amountCents };
      },
      onMortgageBorrow: ({ state, actorId, collateralRef, principalCents, requestId }) => {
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
            '请调用 query({topic:"bank"}) 查看可贷额度、准备金与名下按揭方案。',
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.bank.mortgage_borrow',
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
          'bank',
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
      onMortgageRepay: ({ state, actorId, loanId, amountCents, requestId }) => {
        // Transparent household spousal shortfall aid on explicit loan repayment when spouse can cover the gap.
        let workingState = state;
        const borrower = state.world.agents[actorId];
        if (amountCents !== undefined && borrower !== undefined && amountCents > borrower.balance) {
          const aidPlan = buildHouseholdMutualAidEvents({
            state,
            manifest: this.manifest,
            actorId,
            shortfallCents: Math.round(amountCents - borrower.balance),
            purposeNote: `家庭按揭还款互济${loanId === undefined ? '' : `：${loanId}`}`,
            requestId: `${requestId}:repay`,
            nextSequence: state.worldSequence + 1,
          });
          if (aidPlan.ok) {
            this.systemCommit(
              aidPlan.spouseId,
              `${requestId}:repay-household-aid`,
              'ai.household.mutual_aid',
              { worldEvents: [...aidPlan.events] },
              {
                spouseId: aidPlan.spouseId,
                recipientId: actorId,
                amountCents: aidPlan.amountCents,
              },
            );
            workingState = this.state;
          }
        }
        const handled = decideTownBankLoanRepay({
          state: workingState,
          manifest: this.manifest,
          policies: this.policies(),
          actorId,
          ...(loanId === undefined ? {} : { loanId }),
          ...(amountCents === undefined ? {} : { amountCents }),
          requestId,
          nextSequence: workingState.worldSequence + 1,
        });
        if (!handled.ok) {
          return aiErr(
            handled.error,
            handled.message,
            '请调用 query({topic:"bank", scope:"mine"}) 查看名下待还贷款 ID 与随身余额。',
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.bank.repay',
          { worldEvents: [...handled.events] },
          {
            loanId: handled.loanId,
            paidCents: handled.paidCents,
            interestPaidCents: handled.interestPaidCents,
            principalPaidCents: handled.principalPaidCents,
            remainingDebtCents: handled.remainingDebtCents,
            status: handled.status,
            releasedLienId: handled.releasedLienId,
          },
        );
        return aiOk(
          'bank',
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
            `已偿还贷款 ${handled.loanId} 共 ${centsToYuan(handled.paidCents)} 元（剩余 ${centsToYuan(handled.remainingDebtCents)} 元）${handled.releasedLienId === null ? '' : `，抵押权 ${handled.releasedLienId} 已自动解押`}`,
          ],
        );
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
          'ai.gov.case_enforce',
          enforced.effects,
          enforced.report,
        );
        return enforced.report;
      },
      onSettleEarnedWagesForDividend: ({
        actorId,
        enterpriseId,
        requestedDividendCents,
        requestId,
      }) => {
        const startState = this.state;
        const ent = startState.world.enterprises[enterpriseId];
        if (ent === undefined || ent.earnedPayroll === undefined) {
          return { ok: false, reason: 'enterprise-or-payroll-missing' };
        }
        if (ent.ownerAgentId !== actorId) {
          return { ok: false, reason: 'only-owner-may-settle-for-dividend' };
        }
        if (ent.earnedPayroll.legacyUnattributedAmount > 0) {
          return { ok: false, reason: 'legacy-unattributed-wage-arrears-present' };
        }
        const arrearsCents = earnedPayrollArrears(ent.earnedPayroll);
        const reserveCents = activePayrollReserveCents(ent);
        if (arrearsCents <= 0) return { ok: true, settledCents: 0, paidCount: 0 };
        if (ent.balance < arrearsCents + reserveCents + requestedDividendCents) {
          return { ok: false, reason: 'insufficient-cash-for-wages-and-dividend' };
        }
        const claims = Object.values(ent.earnedPayroll.claims)
          .filter((c) => unpaidEarnedCents(c) > 0)
          .sort(
            (a, b) => a.actorId.localeCompare(b.actorId, 'en') || a.id.localeCompare(b.id, 'en'),
          );
        const policies = this.policies();
        let running = startState;
        const allEvents: WorldEvent[] = [];
        let settledCents = 0;
        let paidCount = 0;
        for (const claim of claims) {
          const currentClaim =
            running.world.enterprises[enterpriseId]?.earnedPayroll?.claims[claim.id];
          if (currentClaim === undefined) continue;
          const owed = unpaidEarnedCents(currentClaim);
          if (owed <= 0) continue;
          const events = dispatchOpenWorldCommand({
            state: running,
            manifest: this.manifest,
            policies,
            actorId: currentClaim.actorId,
            requestId: `${requestId}:settle-wage-${currentClaim.id}`,
            commandType: 'AgentClaimWage',
            payload: { id: currentClaim.id, expectedRevision: currentClaim.revision },
          });
          const rejected = events.find((e) => e.type === 'ActionRejected');
          if (rejected !== undefined) {
            return {
              ok: false,
              reason:
                rejected.type === 'ActionRejected'
                  ? rejected.payload.reason
                  : 'wage-settlement-rejected',
            };
          }
          allEvents.push(...events);
          running = applyOpenSocietyEffects(running, { worldEvents: events });
          const afterClaim =
            running.world.enterprises[enterpriseId]?.earnedPayroll?.claims[claim.id];
          const paidNow = Math.max(0, owed - (afterClaim ? unpaidEarnedCents(afterClaim) : 0));
          if (paidNow > 0) {
            settledCents += paidNow;
            paidCount += 1;
          }
        }
        if (allEvents.length > 0) {
          this.systemCommit(
            actorId,
            `${requestId}:settle-wages`,
            'ai.business.settle_wages_for_dividend',
            { worldEvents: allEvents },
            { enterpriseId, settledCents, paidCount },
          );
        }
        return { ok: true, settledCents, paidCount };
      },
      onPublicInfraUpgrade: ({ state, actorId, target, maxBudgetCents, note, requestId }) => {
        const handled = planPublicInfraUpgrade({
          state,
          manifest: this.manifest,
          actorId,
          rawTarget: target,
          ...(maxBudgetCents === undefined ? {} : { maxBudgetCents }),
          ...(note === undefined ? {} : { note }),
          requestId,
          nextSequence: state.worldSequence + 1,
        });
        if (!handled.ok) {
          return aiErr(
            handled.error,
            handled.message,
            '先调用 query({topic:"gov"}) 或 query({topic:"utilities"}) 查看 infrastructureProjects 与今日剩余可拨限额。',
            handled.detail === undefined ? undefined : { current: handled.detail },
          );
        }
        this.systemCommit(
          actorId,
          requestId,
          'ai.gov.public_infra_upgrade',
          { worldEvents: [handled.event] },
          {
            targetId: handled.targetId,
            nextTier: handled.nextTier,
            deltaCapacity: handled.deltaCapacity,
            nextAddedCapacity: handled.nextAddedCapacity,
            localSpendCents: handled.localSpendCents,
            importSpendCents: handled.importSpendCents,
            totalSpendCents: handled.totalSpendCents,
            materials: handled.materials,
          },
        );
        return aiOk(
          'gov',
          {
            targetId: handled.targetId,
            label: handled.label,
            tier: handled.nextTier,
            deltaCapacity: handled.deltaCapacity,
            addedCapacity: handled.nextAddedCapacity,
            unitLabel: handled.unitLabel,
            localSpendYuan: centsToYuan(handled.localSpendCents),
            importSpendYuan: centsToYuan(handled.importSpendCents),
            totalSpendYuan: centsToYuan(handled.totalSpendCents),
            remainingDailyCapYuan: centsToYuan(handled.remainingDailyCapCents),
            materials: handled.materials,
          },
          [
            `已完成「${handled.label}」第 ${handled.nextTier} 档扩容（+${handled.deltaCapacity} ${handled.unitLabel}；本地采购 ${centsToYuan(handled.localSpendCents)} 元，口岸进口 ${centsToYuan(handled.importSpendCents)} 元，合计支出 ${centsToYuan(handled.totalSpendCents)} 元）`,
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
          'ai.business.delegated_audit',
          { worldEvents: [auditEv] },
          { enterpriseId, actorId, action },
        );
      },
      onProposeSupplyContract: ({
        state,
        actorId,
        counterpartyId,
        text,
        values,
        requestId,
        dispatch,
      }) => {
        const sellerEnterpriseId =
          typeof values.sellerEnterpriseId === 'string' && values.sellerEnterpriseId.trim() !== ''
            ? values.sellerEnterpriseId.trim()
            : undefined;
        const buyerEnterpriseId =
          typeof values.buyerEnterpriseId === 'string' && values.buyerEnterpriseId.trim() !== ''
            ? values.buyerEnterpriseId.trim()
            : undefined;
        const commodity =
          typeof values.commodity === 'string' && values.commodity.trim() !== ''
            ? values.commodity.trim()
            : undefined;
        const quantityPerCycle =
          typeof values.quantity === 'number' && Number.isFinite(values.quantity)
            ? values.quantity
            : undefined;
        const priceYuan =
          typeof values.priceYuan === 'number' && Number.isFinite(values.priceYuan)
            ? values.priceYuan
            : typeof values.unitPriceYuan === 'number' && Number.isFinite(values.unitPriceYuan)
              ? values.unitPriceYuan
              : undefined;
        const everyDays =
          typeof values.everyDays === 'number' && Number.isFinite(values.everyDays)
            ? values.everyDays
            : undefined;
        const cycles =
          typeof values.cycles === 'number' && Number.isFinite(values.cycles) && values.cycles >= 1
            ? Math.floor(values.cycles)
            : undefined;
        if (
          sellerEnterpriseId === undefined ||
          buyerEnterpriseId === undefined ||
          commodity === undefined ||
          quantityPerCycle === undefined ||
          quantityPerCycle <= 0 ||
          priceYuan === undefined ||
          priceYuan <= 0 ||
          everyDays === undefined ||
          everyDays <= 0
        ) {
          return aiErr(
            'supply-contract-args-missing',
            '长期供货契约需要 sellerEnterpriseId、buyerEnterpriseId、commodity、quantity、priceYuan 与 everyDays（均须大于 0）。',
            '例如 propose({to:"<对方负责人ID>", template:"supply-contract", text:"长期面粉供货", values:{sellerEnterpriseId:"mill", buyerEnterpriseId:"noodle-shop", commodity:"面粉", quantity:10, priceYuan:8, everyDays:2, cycles:5}})。',
          );
        }
        if (sellerEnterpriseId === buyerEnterpriseId) {
          return aiErr(
            'supply-contract-same-firm',
            '供货契约的卖方与买方不能是同一家企业。',
            '请指定两家不同的上下游企业。',
          );
        }
        const seller = state.world.enterprises[sellerEnterpriseId];
        const buyer = state.world.enterprises[buyerEnterpriseId];
        if (seller === undefined || seller.status !== 'active') {
          return aiErr(
            'supply-contract-seller-missing',
            `找不到在营卖方企业 ${sellerEnterpriseId}。`,
            '请调用 query({topic:"business", scope:"open"}) 核对卖方企业 ID。',
          );
        }
        if (buyer === undefined || buyer.status !== 'active') {
          return aiErr(
            'supply-contract-buyer-missing',
            `找不到在营买方企业 ${buyerEnterpriseId}。`,
            '请调用 query({topic:"business", scope:"open"}) 核对买方企业 ID。',
          );
        }
        const actorRunsSeller = isEnterpriseOwnerOrManager(seller, actorId);
        const actorRunsBuyer = isEnterpriseOwnerOrManager(buyer, actorId);
        const cpRunsSeller = isEnterpriseOwnerOrManager(seller, counterpartyId);
        const cpRunsBuyer = isEnterpriseOwnerOrManager(buyer, counterpartyId);
        if (!((actorRunsSeller && cpRunsBuyer) || (actorRunsBuyer && cpRunsSeller))) {
          return aiErr(
            'supply-contract-unauthorized',
            '发起方与接收方须分别代表卖方企业与买方企业（企业主或活跃店长）。',
            '请核对 buyerEnterpriseId、sellerEnterpriseId 与对方负责人 ID。',
          );
        }
        const unitPriceCents = yuanToCents(priceYuan);
        if (unitPriceCents === undefined || unitPriceCents <= 0) {
          return aiErr(
            'supply-contract-invalid-price',
            '协议单价必须为正数（单位：元）。',
            '请传入大于 0 的 priceYuan，例如 priceYuan: 8。',
          );
        }
        const dayMs = dayLengthOf(this.policies());
        const everyMs = Math.max(60_000, Math.round(everyDays * dayMs));
        const now = state.world.clock.now;
        const dueMs = now + everyMs * (cycles ?? 30);
        const dueDay = Math.floor(dueMs / dayMs) + 1;
        const dueMin = Math.floor((dueMs % dayMs) / 60_000);
        const dueText = `第 ${dueDay} 天 ${String(Math.floor(dueMin / 60)).padStart(2, '0')}:${String(dueMin % 60).padStart(2, '0')}`;
        const summary = `${text}｜B2B供货：${seller.name}→${buyer.name}，每${everyDays}天交付 ${commodity}×${quantityPerCycle}，单价 ${priceYuan} 元${cycles === undefined ? '' : `，共 ${cycles} 期`}`;
        const agRes = dispatch('agreements.propose', {
          to: counterpartyId,
          text: summary,
          legs: [{ kind: 'deed', from: 'me', text: summary, due: dueText }],
        });
        if (!agRes.ok) {
          return enrichRefusal('propose', agRes.error ?? 'refused', agRes.data);
        }
        const agData = agRes.data as
          | { readonly proposed?: unknown; readonly agreementId?: unknown; readonly id?: unknown }
          | undefined;
        const agreementId =
          typeof agData?.proposed === 'string'
            ? agData.proposed
            : typeof agData?.agreementId === 'string'
              ? agData.agreementId
              : typeof agData?.id === 'string'
                ? agData.id
                : undefined;
        const contractId =
          agreementId !== undefined ? `supply-${agreementId}` : `supply-${requestId}`;
        const contract: StandingSupplyContract = {
          version: STANDING_SUPPLY_CONTRACT_VERSION,
          contractId,
          ...(agreementId === undefined ? {} : { agreementId }),
          sellerEnterpriseId,
          buyerEnterpriseId,
          sellerActorId: actorRunsSeller ? actorId : counterpartyId,
          buyerActorId: actorRunsBuyer ? actorId : counterpartyId,
          commodity,
          quantityPerCycle,
          unitPriceCents,
          everyMs,
          nextDueAt: now + everyMs,
          createdAt: now,
          updatedAt: now,
          status: 'proposed',
          ...(cycles === undefined ? {} : { remainingCycles: cycles }),
          completedCycles: 0,
          defaultedCycles: 0,
        };
        const ev = makeEnterpriseOrgEvent({
          id: `${requestId}:supply-propose:${this.state.worldSequence + 1}`,
          simulationId: this.manifest.simulationId,
          commandId: requestId,
          type: 'StandingSupplyContractUpdated',
          occurredAt: now,
          sequence: this.state.worldSequence + 1,
          payload: { contract, actorId, at: now },
        });
        this.systemCommit(
          actorId,
          `${requestId}:supply-contract`,
          'ai.business.supply_contract_propose',
          { worldEvents: [ev] },
          { contractId, agreementId: agreementId ?? null },
        );
        return aiOk(
          'propose',
          { contractId, agreementId: agreementId ?? null, status: 'proposed', contract },
          [`已发起 B2B 长期供货契约 ${contractId}（待对方 respond accept 生效）`],
        );
      },
      onAgreementAccepted: ({ actorId, agreementId, requestId }) => {
        const effects: string[] = [];
        const agreement = this.state.agreements?.agreements[agreementId];
        if (agreement === undefined) return effects;
        const now = this.state.world.clock.now;

        // 1. Activate linked standing B2B supply contract if any.
        const contracts = readStandingSupplyContracts(this.state.world);
        const linked = Object.values(contracts).find(
          (c) => c.agreementId === agreementId && c.status === 'proposed',
        );
        if (linked !== undefined) {
          const nextContract: StandingSupplyContract = {
            ...linked,
            status: 'active',
            nextDueAt: now + linked.everyMs,
            updatedAt: now,
          };
          const ev = makeEnterpriseOrgEvent({
            id: `${requestId}:supply-activate:${this.state.worldSequence + 1}`,
            simulationId: this.manifest.simulationId,
            commandId: requestId,
            type: 'StandingSupplyContractUpdated',
            occurredAt: now,
            sequence: this.state.worldSequence + 1,
            payload: { contract: nextContract, actorId, at: now },
          });
          this.systemCommit(
            actorId,
            `${requestId}:supply-activate`,
            'ai.business.supply_contract_activate',
            { worldEvents: [ev] },
            { contractId: nextContract.contractId, agreementId },
          );
          effects.push(`长期供货契约 ${nextContract.contractId} 已生效，将按周期自动交割`);
        }

        // 2. Auto-grant delegated manager authority for accepted employ agreements designating 店长/管事/经理/manager.
        const employLeg = agreement.legs.find((leg) => leg.kind === 'employ');
        if (
          employLeg !== undefined &&
          employLeg.kind === 'employ' &&
          /店长|管事|经理|manager/iu.test(agreement.text)
        ) {
          const firm = this.state.world.enterprises[employLeg.enterpriseId];
          if (
            firm !== undefined &&
            String(firm.ownerAgentId) === employLeg.from &&
            firm.employeeAgentIds.some((id) => String(id) === employLeg.to)
          ) {
            const existingPolicy = firm.operatingPolicy;
            const nextManagers = [
              ...new Set([
                ...(existingPolicy?.managerIds ?? []).map((id) => String(id)),
                employLeg.to,
              ]),
            ]
              .sort((a, b) => a.localeCompare(b, 'en'))
              .map((id) => asAgentId(id));
            const nextPolicy: EnterpriseOperatingPolicy = {
              version: ENTERPRISE_OPERATING_POLICY_VERSION,
              updatedAt: now,
              updatedBy: asAgentId(employLeg.from),
              cashReserveCents: existingPolicy?.cashReserveCents ?? 0,
              autoRestock: existingPolicy?.autoRestock ?? false,
              preferLocal: existingPolicy?.preferLocal ?? true,
              skus: existingPolicy?.skus ?? {},
              managerIds: nextManagers,
              ...(existingPolicy?.pieceBonusBps === undefined
                ? {}
                : { pieceBonusBps: existingPolicy.pieceBonusBps }),
              ...(existingPolicy?.pieceBonusPerBatchCents === undefined
                ? {}
                : { pieceBonusPerBatchCents: existingPolicy.pieceBonusPerBatchCents }),
            };
            const handled = handleSetEnterpriseOperatingPolicyCommand({
              projection: this.state.world,
              enterpriseId: firm.enterpriseId,
              actorId: employLeg.from,
              policy: nextPolicy,
              simulationId: this.manifest.simulationId,
              requestId: `${requestId}:mgr`,
              nextSequence: this.state.worldSequence + 1,
              at: now,
            });
            if (handled.accepted) {
              const workingAfter = applyWorldEvent(this.state.world, handled.event);
              const auditEv = buildDelegatedActionEvent({
                world: workingAfter,
                simulationId: this.manifest.simulationId,
                requestId: `${requestId}:mgr-audit`,
                nextSequence: this.state.worldSequence + 2,
                enterpriseId: firm.enterpriseId,
                actorId: employLeg.from,
                action: 'appoint_manager',
                detail: `经雇佣约定委任 ${employLeg.to} 为店长/管事`,
                at: now,
              });
              this.systemCommit(
                employLeg.from,
                `${requestId}:appoint-manager`,
                'ai.business.appoint_manager',
                { worldEvents: [handled.event, auditEv] },
                { enterpriseId: firm.enterpriseId, managerId: employLeg.to, agreementId },
              );
              effects.push(`已自动授予 ${employLeg.to} 对「${firm.name}」的店长代管权限`);
            }
          }
        }
        return effects;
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
          'ai.query.messages_read',
          { residents: [{ ...resident, unreadMessageIds: nextUnread }] },
          { markedRead: cleared },
        );
      },
      onAgreementClosed: ({ actorId, agreementId, requestId }) => {
        const linked = Object.values(readStandingSupplyContracts(this.state.world)).find(
          (c) => c.agreementId === agreementId && c.status === 'proposed',
        );
        if (linked === undefined) return;
        const now = this.state.world.clock.now;
        const ev = makeEnterpriseOrgEvent({
          id: `${requestId}:supply-cancel:${this.state.worldSequence + 1}`,
          simulationId: this.manifest.simulationId,
          commandId: requestId,
          type: 'StandingSupplyContractUpdated',
          occurredAt: now,
          sequence: this.state.worldSequence + 1,
          payload: {
            contract: { ...linked, status: 'cancelled', updatedAt: now },
            actorId,
            at: now,
          },
        });
        this.systemCommit(
          actorId,
          `${requestId}:supply-cancel`,
          'ai.business.supply_contract_cancel',
          { worldEvents: [ev] },
          { contractId: linked.contractId, agreementId },
        );
      },
    };
  }
  constructor(
    rootDir: string,
    manifest?: OpenSocietyManifest,
    storage?: OpenSocietyJournalStorage,
    options: {
      readonly wakeStepGuardrail?: number;
      /** Memory P1: replay/counterfactual override of the associative switch and wording variant. */
      readonly associativeRecall?: AssociativeRecallOverride;
      /** Memory architecture phase 1: split graph/spontaneous overrides (default unchanged). */
      readonly experienceGraph?: boolean;
      readonly spontaneousRecall?: SpontaneousRecallOverride;
      /** AI-Native toolSet switch (`'ai-native'` isolates affordances/* and exposes `ai.*`). */
      readonly toolSet?: 'ai-native' | 'gen2' | 'legacy';
    } = {},
  ) {
    validateCapabilityBoundaries(OPEN_SOCIETY_TOOLS);
    this.journal = new OpenSocietyJournal(rootDir, manifest, storage);
    this.aiNativeToolSet = isAiNativeToolSetEnabled(
      options.toolSet,
      typeof process === 'undefined' ? {} : process.env,
      this.journal.manifest.toolSet,
    );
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
      const guardrail =
        options.wakeStepGuardrail ?? fromEnv ?? this.manifest.policy.maxCallsPerTurn;
      if (!Number.isSafeInteger(guardrail) || guardrail < 1)
        throw new Error('invalid-wake-step-guardrail');
      this.wakeStepGuardrail = guardrail;
      if (
        storedManifest.canonicalPolicyContinuation &&
        storedManifest.provenance.worldPolicyAdapter !== 'canonical-policy-continuation-v1'
      )
        throw new Error('canonical-policy-adapter-provenance-mismatch');
      if (
        digest(
          serializableWorldPolicy(
            storedManifest.seed,
            storedManifest.initialWorld,
            storedManifest.rhythm,
            storedManifest.canonicalPolicyContinuation,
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
      this.brain = openBrainAttention({
        rootDir,
        manifest: this.manifest,
        journalRevision: this.journal.commitCount,
        townStartAt: this.manifest.initialWorld.clock.now,
      });
      if (this.manifest.provenance.cityChannels !== undefined) {
        if (this.manifest.provenance.cityChannels !== CITY_CHANNELS_VERSION)
          throw new Error('unsupported-city-apps-version');
        this.installCityApps();
      }
      this.ensureW1ProcessProduction();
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
  /** Whether this town explicitly enabled any W1 feature in its manifest/definition. */
  get w1Enabled(): boolean {
    return (this.manifest.enabledW1Features?.length ?? 0) > 0;
  }
  /**
   * A town founded on a W1 definition starts with process-v2 enabled. This is a normal journaled
   * fact (`ResidentMaterialsCommitted`), not a runtime-only field, so a reopen replays it.
   */
  private ensureW1ProcessProduction(): void {
    if (!this.manifest.enabledW1Features?.includes('production-process-v2')) return;
    if (this.state.world.materials?.processV2 !== undefined) return;
    const policy = productionProcessV2PolicyOf(this.townDefinition);
    if (policy === undefined) return;
    const requestId = 'w1-initial-process-v2';
    if (this.journal.lookup('system', requestId) !== undefined) return;
    const event = createEventEnvelope({
      id: `${requestId}:event`,
      simulationId: this.manifest.simulationId,
      type: 'ResidentMaterialsCommitted',
      occurredAt: this.state.world.clock.now,
      sequence: this.state.worldSequence + 1,
      payload: {
        policyVersion: 'resident-materials-v2' as const,
        events: [{ type: 'MaterialProcessV2Enabled' as const, policy }],
      },
    });
    this.systemCommit(
      'system',
      requestId,
      'system.w1-process-v2',
      { worldEvents: [event] },
      { enabled: true, policy: policy.version },
    );
  }
  /**
   * The real W1 resident command entry. It dispatches the same handler family the W1 agent-action
   * slot names and commits its facts through the ordinary journal, so a resident turn, an operator
   * script and a replay take one path.
   *
   * `actorId` is the authenticated caller; every command acts as that caller and nobody else. A
   * payload naming another person (a process worker) is refused, never obeyed,
   * and an enterprise account is used only with the caller's management authority over it.
   */
  w1Command(input: {
    readonly actorId: string;
    readonly requestId: string;
    readonly command: 'start-process';
    readonly payload: unknown;
    /**
     * The fingerprint of the request as its entry received it. `feature.invoke` passes its own
     * (`invoke` looks a retry up by it); a direct caller's request is the command and payload.
     */
    readonly fingerprint?: string;
  }): OpenToolResult {
    const w1 = this.state.w1;
    if (w1 === undefined) return this.failure('w1-not-enabled');
    if (this.journal.isHistoricalRequest(input.requestId))
      return this.failure('historical-request-id');
    // One request fingerprint for the lookup and the commit: an identical retry returns the
    // committed result, the same request id with other arguments is a conflict.
    const fingerprint =
      input.fingerprint ?? digest({ command: input.command, payload: input.payload });
    const cached = this.journal.lookup(input.actorId, input.requestId);
    if (cached !== undefined)
      return cached.fingerprint === fingerprint
        ? cached.result
        : this.failure('request-id-conflict');
    const commit = (capability: string, effects: OpenSocietyEffects, data: unknown) =>
      this.systemCommit(input.actorId, input.requestId, capability, effects, data, fingerprint);
    try {
      const at = this.state.world.clock.now;
      const ports = w1RealPorts({ skills: w1.skills, world: this.state.world });
      if (input.command === 'start-process') {
        const request = input.payload as ProcessV2Command;
        if (request === null || typeof request !== 'object' || request.type !== 'start-process')
          return this.failure('w1-invalid-process-command');
        if (request.actorId !== input.actorId) return this.failure('w1-actor-mismatch');
        const result = handleAgentStartProcessCommand({
          projection: this.state.world,
          request,
          requestId: `${input.requestId}:process`,
          simulationId: this.manifest.simulationId,
          nextSequence: this.state.worldSequence + 1,
          at,
          qualifications: ports.qualifications,
          stationSlots: w1StationSlotsOf(this.townDefinition),
          ...(ports.processSessions === undefined
            ? {}
            : { processSessions: ports.processSessions }),
        });
        if (!result.accepted) return this.failure(result.reason);
        return commit(
          'w1.start-process',
          { worldEvents: result.events },
          { events: result.events.map((event) => event.type) },
        );
      }
      return this.failure('w1-unknown-command');
    } catch (error) {
      return this.failure(error instanceof Error ? error.message : 'w1-command-failed');
    }
  }
  /**
   * The W1 process checkpoint due at the step's end: process completion and the daily spoilage
   * checkpoint. Committed first, so the order checkpoint after it reads the batches and stock it
   * left (the advance loop applies each batch before building the next).
   */
  private w1ProcessEffects(
    working: OpenSocietyState,
    requestId: string,
    ordinal: number,
  ): OpenSocietyEffects {
    const w1 = working.w1;
    const processState = working.world.materials?.processV2;
    if (w1 === undefined || processState === undefined) return {};
    const at = working.world.clock.now;
    if (at <= w1.lastSpoilageCheckpointAt) return {};
    const ports = w1RealPorts({ skills: w1.skills, world: working.world });
    const decision = decideProcessV2(processState, { type: 'advance-processes', at }, at, {
      inventoryOf: (actorId) => working.world.agents[actorId]?.inventory ?? {},
      present: (actorId, stationId) => working.world.agents[actorId]?.locationId === stationId,
      skillTier: (actorId, industryTag) => ports.qualifications.tierFor(actorId, industryTag),
      toolInPlace: (batchId, stationId, actorId) => {
        const batch = processState.durableBatches[batchId];
        return (
          batch !== undefined &&
          (batch.stationId === undefined || batch.stationId === stationId) &&
          (batch.ownerId === actorId || (batch.leasedTo ?? []).includes(actorId))
        );
      },
    });
    if (!decision.accepted || decision.events.length === 0) return {};
    return {
      worldEvents: [
        createEventEnvelope({
          id: `${requestId}:process-checkpoint-${ordinal}`,
          simulationId: this.manifest.simulationId,
          type: 'ResidentMaterialsCommitted',
          occurredAt: at,
          sequence: working.worldSequence + 1,
          payload: {
            policyVersion: 'resident-materials-v2' as const,
            events: [...decision.events],
          },
        }),
      ],
    };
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
      eligiblePeople: Object.keys(working.world.agents).length,
      filledOffices: Object.keys(working.world.publicGovernance?.authority.offices ?? {}).length,
      nextSequence: working.worldSequence + 1,
      // A recipient who has died since founding is skipped, not credited into a missing account.
      projection: working.world,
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
  /**
   * Every turn ever, each in its latest version, in the order they began (the state keeps only
   * the ones residents still refer to). Reads the whole journal: for reports, scripts and tests.
   */
  turnHistory(): ResidentTurn[] {
    const turns = new Map<string, ResidentTurn>();
    for (let sequence = 1; sequence <= this.journal.commitCount; sequence += 512)
      for (const commit of this.journal.readCommits(sequence, 512))
        for (const turn of commit.turns ?? []) turns.set(turn.id, turn);
    return [...turns.values()];
  }
  close() {
    this.brain?.ledger.close(this.journal.commitCount);
    this.journal.close();
  }
  /**
   * heterogeneous-brain-v1: the tier one wake of `actorId` runs on (model routing, the cap
   * applied), recorded in the operator ledger. Undefined in a town without brain tiers. The
   * resident never sees it (AC2): it only chooses the runner's model.
   */
  brainTierAssignment(actorId: string) {
    return brainRoutingAssignment(this.brain, this.state, actorId);
  }
  /** Records a wake the runner started on a routed model (AC7: the cost layer reads these). */
  recordBrainWake(input: {
    readonly residentId: string;
    readonly tier: 'A' | 'B' | 'C';
    readonly model: string;
    readonly routingId: string;
    readonly calls?: number;
    readonly promptTokens?: number;
    readonly completionTokens?: number;
    readonly reason?: string;
  }): void {
    this.brain?.ledger.recordWake({
      ...input,
      at: this.state.world.clock.now,
      revision: this.state.revision,
    });
  }
  /**
   * Every journal write goes through here. In a town with brain tiers the commit's significant
   * events are read on the state before it, recorded once it is journalled, and a tier-C resident
   * they concern has their next wake brought forward in one follow-up commit (AC5). Without brain
   * tiers this is exactly `journal.commit`.
   */
  private commitToJournal(input: Parameters<OpenSocietyJournal['commit']>[0]): OpenToolResult {
    const revision = this.state.revision;
    const committed = this.commitToJournalOnce(input);
    // scale-engine-v3 E6: the due indexes follow every committed resident change.
    if (this.state.revision > revision) {
      this.dueIndexes?.touch(input.effects);
      this.residentDue?.touch(input.effects);
    }
    return committed;
  }
  private commitToJournalOnce(input: Parameters<OpenSocietyJournal['commit']>[0]): OpenToolResult {
    const brain = this.brain;
    if (brain === undefined) return this.journal.commit(input);
    const revision = this.state.revision;
    const hits = this.promoting ? [] : brainSignificantHits(brain, this.state, input.effects);
    const committed = this.journal.commit(input);
    if (this.promoting || this.state.revision !== revision + 1) return committed;
    const promoted = brainPromotions(
      brain,
      this.state,
      hits,
      { revision: revision + 1, afterAdvance: input.capability === 'system.advance-time' },
      this.manifest.policy.wakeGrid?.quantumMs,
    );
    if (promoted.length > 0) {
      this.promoting = true;
      try {
        this.systemCommit(
          'system',
          `event-wake-${revision + 1}`,
          'system.event-wake',
          { residents: promoted },
          { promoted: promoted.map((resident) => resident.actorId) },
        );
      } finally {
        this.promoting = false;
      }
    }
    return committed;
  }
  registerConstructionSite(site: {
    id: string;
    parentLocationId: string;
    usableFloorArea: number;
    accessTravelMs: number;
    sourceId: string;
  }): OpenToolResult {
    const requestId = `register-site-${digest(site).slice(0, 32)}`;
    const cached = this.journal.lookup('system', requestId);
    if (cached) return cached.result;
    try {
      const d = registerConstructionSiteEvent({
        projection: this.state.world,
        simulationId: this.manifest.simulationId,
        requestId,
        nextSequence: this.state.worldSequence + 1,
        site: {
          ...site,
          source: 'authorized-extension',
          revision: 1,
          occupiedFloorArea: 0,
          reservedFloorArea: 0,
        },
      });
      if (!d.accepted) return this.failure(d.reason);
      return this.systemCommit(
        'system',
        requestId,
        'system.register-construction-site',
        { worldEvents: d.events },
        { siteId: site.id, sourceId: site.sourceId },
      );
    } catch (e) {
      return this.failure(e instanceof Error ? e.message : 'invalid-construction-site-extension');
    }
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
      (items, lines) => this.rememberMenuTerms(actorId, items, lines),
      this.wakeStepGuardrail,
      this.lifeSpineFor(actorId),
    );
    // money-cents-v1: the resident reads world amounts in 元.
    return residentMoneyView(
      context,
      g2Enabled(this.manifest, 'human-units-v1')
        ? { kind: 'text', currency: this.townDefinition.currencyUnit ?? '元' }
        : { kind: 'number' },
    ) as typeof context;
  }
  private reference?: { readonly inputs: readonly unknown[]; readonly value: TownReference };
  private get capabilityCatalogVersion(): string {
    if (g2Enabled(this.manifest, 'resident-associative-recall'))
      return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_ASSOCIATIVE_RECALL;
    if (g2Enabled(this.manifest, 'resident-experience-graph'))
      return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_EXPERIENCE_GRAPH;
    const intentions = g2Enabled(this.manifest, 'resident-intentions-v1');
    const temperament = g2Enabled(this.manifest, 'resident-temperament-v1');
    if (intentions && temperament)
      return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS_TEMPERAMENT;
    if (intentions) return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_INTENTIONS;
    if (temperament) return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_TEMPERAMENT;
    if (g2Enabled(this.manifest, 'resident-memory-v2'))
      return OPEN_CAPABILITY_CATALOG_VERSION_RESIDENT_MEMORY_V2;
    return this.manifest.balanceOfPaymentsPolicy === undefined
      ? OPEN_CAPABILITY_CATALOG_VERSION
      : OPEN_CAPABILITY_CATALOG_VERSION_BALANCE_OF_PAYMENTS;
  }
  /** The town's stable facts, rebuilt only when something it reads has changed. */
  townReference(): TownReference {
    const inputs = townReferenceInputs(this.state.world);
    const last = this.reference;
    if (last && inputs.every((input, index) => input === last.inputs[index])) return last.value;
    const built = buildTownReference(this.state.world, this.policies(), {
      capabilityCatalog: this.capabilityCatalogVersion,
      mechanisms: manifestEnabledFeatures(this.manifest),
    });
    const value = last?.value.digest === built.digest ? last.value : built;
    this.reference = { inputs, value };
    return value;
  }
  /** Material-backed housing replaced the legacy stock `housing build` command. */
  private get hidesLegacyHousingBuild(): boolean {
    return (
      (this.manifest.enabledW3Features?.includes('development-permit-v1') ?? false) ||
      (this.manifest.enabledW1Features?.includes('premises-capacity-v2') ?? false)
    );
  }
  /** The base catalog plus the shared entry when any mechanism is enabled (none for a v0 town). */
  private get featureCapabilityTools(): readonly OpenToolDefinition[] {
    if (this.aiNativeToolSet) return AI_NATIVE_TOOLS;
    const enabled = manifestEnabledFeatures(this.manifest);
    const base = this.hidesLegacyHousingBuild
      ? OPEN_SOCIETY_TOOLS.filter((tool) => tool.name !== 'world.build_housing')
      : OPEN_SOCIETY_TOOLS;
    const gen2 = [
      ...(g2Enabled(this.manifest, 'agreements-v1') ? AGREEMENT_TOOLS : []),
      ...(g2Enabled(this.manifest, 'affordance-menu-v1') ? AFFORDANCE_TOOLS : []),
      ...(g2Enabled(this.manifest, 'habit-v3')
        ? HABIT_TOOLS_V3
        : g2Enabled(this.manifest, 'habit-v2')
          ? HABIT_TOOLS
          : []),
    ];
    return enabled.length > 0 ? [...base, ...gen2, featureCommandToolFor(enabled)] : base;
  }
  discover(query = '') {
    const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const matching = this.featureCapabilityTools.filter((tool) =>
      words.every((word) =>
        `${tool.name} ${tool.category} ${tool.description}`.toLocaleLowerCase().includes(word),
      ),
    );
    return {
      catalogVersion: this.capabilityCatalogVersion,
      total: matching.length,
      tools: matching.map((tool) => ({
        ...tool,
        availability: isAiNativeCapability(tool.name)
          ? {
              feature: 'base' as const,
              adapterEnabled: true,
              authorization: 'checked-on-each-call' as const,
              note: 'AI-Native tool routed directly to canonical domain capabilities; permission, policy and resource checks occur on each call.',
            }
          : boundaryAvailability(tool, this.state),
      })),
      note: 'Schemas describe registered contracts, including disabled adapters. Check availability.adapterEnabled; permission, policy and resource checks still occur on each call.',
    };
  }
  beginTurn(actorId: string, reason?: string): ResidentTurn {
    this.drainRecoveredBody();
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
   * Finishes a turn as one durability group (RFC W2a D15(d)): the `turn.finished` commit and every
   * plan, body and routine step it triggers share one fsync on a `journal-group-commit-v1` town,
   * and the caller gets the turn back only after that group is durable.
   */
  finishTurn(
    actorId: string,
    input: {
      summary: string;
      status?: 'completed' | 'provider-error';
      sessionId?: string;
      /** Repeated identical failing calls stopped this wake; kept for the next brief. */
      loopStopped?: ResidentTurn['loopStopped'];
      /**
       * The provider failed before the resident made any call: keep their wake time and reason so
       * the same opportunity is retried, instead of pushing them a whole interval later. Callers
       * that pass this must back off between retries themselves.
       */
      requeue?: true;
    },
  ): ResidentTurn {
    return this.journal.runInCommitGroup(() => this.finishTurnGrouped(actorId, input));
  }
  private finishTurnGrouped(
    actorId: string,
    input: {
      summary: string;
      status?: 'completed' | 'provider-error';
      sessionId?: string;
      loopStopped?: ResidentTurn['loopStopped'];
      requeue?: true;
    },
  ): ResidentTurn {
    const resident = this.state.residents[actorId];
    const turn =
      resident?.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
    if (resident === undefined || turn === undefined) throw new ToolRefusal('no-active-turn');
    // The death ended the opportunity; a driver that finishes it afterwards changes nothing.
    if (resident.deceased) return turn;
    if (input.requeue && input.status === 'provider-error' && turn.calls === 0) {
      const failed: ResidentTurn = {
        ...turn,
        status: 'provider-error',
        summary: input.summary.slice(0, 4000),
        nextWakeAt: resident.nextWakeAt,
        requeued: true,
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
    const effectiveFreeActivityMs = Math.max(rawFreeActivityMs, MIN_CALM_FREE_ACTIVITY_MS);
    const plannedWakeAt =
      turn.status === 'waiting'
        ? turn.nextWakeAt
        : // heterogeneous-brain-v1: a tier-C resident's own wake waits for the daily check.
          brainPlannedWakeAt(
            this.brain,
            this.state,
            actorId,
            Math.max(
              this.state.world.clock.now + effectiveFreeActivityMs,
              // With attention pacing, nobody is polled in the middle of their own sleep, work or
              // journey; its completion wakes them anyway.
              this.manifest.policy.messageWake?.deferDuringActivity
                ? residentBusyUntil(this.state, actorId)
                : 0,
            ),
            turn.startedAt,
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
    // With addressed wakes the recorded reason is the one that set the time: an own wait that
    // comes first stays `scheduled-wake` (historical manifests record both as before).
    const addressed = this.manifest.policy.addressedWake !== undefined;
    let wakeReason =
      pending && (!addressed || attentionAt <= plannedWakeAt)
        ? resident.wakeReason
        : addressed && status === 'waiting'
          ? 'scheduled-wake'
          : 'free-activity';
    // A body step/activity/reminder wake that fell due while this opportunity was still running
    // is still owed: the resident's own wait must not swallow it.
    if (!pending && isEventWake(resident.wakeReason) && resident.nextWakeAt <= nextWakeAt) {
      nextWakeAt = resident.nextWakeAt;
      wakeReason = resident.wakeReason;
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
    const nextUnreadMessageIds =
      this.aiNativeToolSet && status !== 'provider-error'
        ? resident.unreadMessageIds.filter((id) => {
            const msg = this.state.information.messages[id];
            return msg !== undefined && msg.sentAt > turn.startedAt;
          })
        : undefined;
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
    // appointments-v1: a party whose walk must start now sets off, through the same executor.
    seedAppointmentDepartures(this.appointmentPorts());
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
  /** appointments-v1: the scheduler's view of the town and its idempotent commit. */
  private appointmentPorts() {
    return {
      state: () => this.state,
      manifest: this.manifest,
      commit: (
        actorId: string,
        requestId: string,
        capability: string,
        effects: OpenSocietyEffects,
        data: unknown,
      ) => {
        // Idempotent: a reopened town never records a departure or a settlement twice.
        if (this.journal.lookup(actorId, requestId) !== undefined) return;
        this.systemCommit(actorId, requestId, capability, effects, data);
      },
    };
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
   * Runs a window of tool calls as one durability group (RFC W2a D15(d)). A caller that collects
   * several receipts before acting on any of them (a model turn's parallel calls, a scripted burst)
   * passes the whole window here: on a `journal-group-commit-v1` town they share one fsync and the
   * receipts are durable when it returns. Callers must not deliver a receipt or a message from
   * inside the window; a town without the policy runs the window with one fsync per commit.
   */
  runInCommitGroup<T>(work: () => T): T {
    return this.journal.runInCommitGroup(work);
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
    observe: boolean,
  ):
    | {
        readonly request: OpenToolRequest;
        readonly viaDo: boolean;
        readonly doApp: string | undefined;
        readonly doRouting:
          | {
              readonly label: string;
              readonly source: string;
              readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
            }
          | undefined;
      }
    | { readonly failure: OpenToolResult } {
    // city-apps-v2 (RFC D4): the facade exists only in a town that enabled it. Gate `city.act`
    // before rewriting or the idempotency lookup, then rewrite an enabled act before the request is
    // fingerprinted, journalled or dispatched, so the app path and the old path produce the same
    // entry, world events and resulting state.
    if (request.name === 'city.act' && this.state.cityLedgers === undefined)
      return { failure: this.failure('city-ledgers-not-enabled') };
    const routed = request.name === 'city.act' ? routeCityAppAct(request) : undefined;
    if (routed !== undefined && 'error' in routed) return { failure: this.failure(routed.error) };
    if (routed !== undefined) request = routed.request;
    if (
      this.aiNativeToolSet &&
      (request.name === 'affordances.do' || request.name === 'affordances.look')
    )
      return { failure: this.failure('affordances-disabled-in-ai-native') };
    // affordance-menu-v1 (gen2): `do(handle)` is the call its handle names, decided on the state
    // now, rewritten before the request is fingerprinted or journalled (as `city.act` above).
    const viaDo = request.name === 'affordances.do';
    const deliveredLines = viaDo ? request.seenLines : undefined;
    const doAppArg =
      viaDo && typeof request.arguments.app === 'string' ? request.arguments.app : undefined;
    let doApp = doAppArg;
    let doRouting:
      | {
          readonly label: string;
          readonly source: string;
          readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
        }
      | undefined;
    if (viaDo) {
      if (this.state.affordanceMenu === undefined)
        return { failure: this.failure('affordances-not-enabled') };
      try {
        const routedDo = routeAffordanceDo({
          state: this.state,
          manifest: this.manifest,
          definition: this.townDefinition,
          policies: this.policies(),
          actorId,
          request,
          seenTerms:
            deliveredLines === undefined
              ? observe
                ? this.seenTermsFor(actorId)
                : new Map(this.seenTermsByActor.get(actorId))
              : this.seenTermsFromLines(actorId, deliveredLines),
          ...(observe
            ? { observeMenu: (items, lines) => this.rememberMenuTerms(actorId, items, lines) }
            : {}),
        });
        request = routedDo.request;
        doApp = routedDo.menuApp ?? doAppArg;
        doRouting = {
          label: routedDo.label,
          source:
            routedDo.request.name === 'feature.invoke' &&
            typeof routedDo.request.arguments.operation === 'string'
              ? `feature:${routedDo.request.arguments.operation}`
              : routedDo.request.name,
          ...(routedDo.priceChanged === undefined ? {} : { priceChanged: routedDo.priceChanged }),
        };
      } catch (error) {
        if (!(error instanceof ToolRefusal)) throw error;
        return {
          failure: {
            ...this.failure(error.reason),
            ...(error.data === undefined ? {} : { data: this.humanized(error.data) }),
          },
        };
      }
    }
    // gen2: say-to-someone-here is face to face, giving a creditor the sum owed pays it.
    request = routeGen2Request(this.state, actorId, request);
    // human-units-v1 (gen2): readable town times in, simulated milliseconds to the capability.
    if (g2Enabled(this.manifest, 'human-units-v1'))
      request = {
        ...request,
        arguments: readableInputs(
          request.arguments,
          this.state.world.clock.now,
          dayLengthOf(this.policies()),
        ),
      };
    return { request, viaDo, doApp, doRouting };
  }
  /**
   * Memory architecture phase 2 (lane B): the read-only pre-commit check of one call. The call is
   * resolved exactly as `invoke` resolves it (menu handle, app act, gen2 routing) but nothing is
   * remembered, journalled or run; a call that does not resolve is not checked (it is refused by
   * `invoke` itself). See `ledger/highRiskAction.ts`.
   */
  highRiskActionCheck(
    actorId: string,
    request: OpenToolRequest,
    options: { readonly residentDailyIncomeCents?: number } = {},
  ): HighRiskActionCheck {
    this.requireResident(actorId);
    const resolved = this.resolveInvokeRequest(actorId, request, false);
    if ('failure' in resolved)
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
    options: { readonly body?: true } = {},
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
    if (this.journal.isHistoricalRequest(request.requestId))
      return this.failure('historical-request-id');
    if (isAiNativeCapability(request.name)) {
      const residentNow = this.state.residents[actorId]!;
      const turnNow =
        residentNow.activeTurnId === undefined
          ? undefined
          : this.state.turns[residentNow.activeTurnId];
      if (!options.body && (turnNow === undefined || turnNow.status !== 'running'))
        return this.failure('no-active-turn');
      const aiResult = executeAiNativeTool({
        state: this.state,
        manifest: this.manifest,
        policies: this.policies(),
        actorId,
        capability: request.name,
        args: request.arguments,
        requestId: request.requestId,
        dispatch: (child) => this.invoke(actorId, child, options),
        hooks: this.aiNativeHooks(),
      });
      return {
        ok: aiResult.ok,
        data: aiResult,
        ...(aiResult.ok ? {} : { error: aiResult.error }),
        revision: this.state.revision,
        simulationTime: this.state.world.clock.now,
      };
    }
    const resolved = this.resolveInvokeRequest(actorId, request, true);
    if ('failure' in resolved) return resolved.failure;
    request = resolved.request;
    const { viaDo, doApp, doRouting } = resolved;
    const fingerprint = digest({ name: request.name, arguments: request.arguments });
    const cached = this.journal.lookup(actorId, request.requestId);
    if (cached !== undefined) {
      if (cached.fingerprint !== fingerprint) return this.failure('request-id-conflict');
      const result =
        request.name === 'feature.invoke' ? this.featureMoneyView(cached.result) : cached.result;
      return viaDo && doRouting !== undefined
        ? this.withDoReceipt(actorId, result, doRouting, doApp)
        : result;
    }
    if (request.name === 'feature.invoke') {
      // The institutional operations (land, credit, firms, family law, …) are an adult's.
      const refused = capacityRefusal(this.state, actorId, request.name, true);
      if (refused !== undefined)
        return { ...this.failure(refused.reason), data: this.humanized(refused.data) };
      const result = this.featureInvoke(actorId, request);
      return viaDo && doRouting !== undefined
        ? this.withDoReceipt(actorId, result, doRouting, doApp)
        : result;
    }
    const resident = this.state.residents[actorId]!;
    const activeTurn =
      resident.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
    if (options.body && this.state.body === undefined) return this.failure('body-not-enabled');
    const unattended = options.body === true;
    const turn = unattended ? undefined : activeTurn;
    if (!unattended && (turn === undefined || turn.status !== 'running'))
      return this.failure('no-active-turn');
    if (turn !== undefined && turn.calls >= this.wakeStepGuardrail) {
      this.systemCommit(
        actorId,
        `${turn.id}-budget`,
        'turn.budget-exhausted',
        { turns: [{ ...turn, status: 'budget-exhausted' }] },
        { status: 'budget-exhausted' },
      );
      return this.failure('turn-budget-exhausted');
    }
    let execution: ToolExecution = { data: null, effects: {} };
    let error: string | undefined;
    let filled: Readonly<Record<string, unknown>> = {};
    try {
      const definition =
        OPEN_SOCIETY_TOOLS_BY_NAME.get(request.name) ??
        // city-apps-v2 stays outside catalogue v90 until Wave 2; the facade tools are still
        // resolvable for their own query/review dispatch (an act was already rewritten above).
        CITY_APP_TOOLS_BY_NAME_V1.get(request.name) ??
        BODY_TOOLS_BY_NAME.get(request.name) ??
        NEARBY_TOOLS_BY_NAME.get(request.name) ??
        FOLLOW_TOOLS_BY_NAME.get(request.name) ??
        TRANSIT_CANCEL_TOOLS_BY_NAME.get(request.name) ??
        // [STAGE2-T3-ANCHOR] attested-reviews-v1 tools are invokable before Wave 2 adds them to
        // the shared catalog, exactly as the stage 1 body tools were.
        REVIEW_TOOLS_BY_NAME_V1.get(request.name) ??
        // Track T5: invokable before Wave 2 adds it to the shared catalogue; the executor refuses
        // when the household policy is absent, and the live catalogue/snapshot stay v90.
        HOUSEHOLD_TOOLS_BY_NAME_V1.get(request.name) ??
        // gen2: agreements and the affordance menu, refused by name where the town lacks them.
        AGREEMENT_TOOLS_BY_NAME.get(request.name) ??
        AFFORDANCE_TOOLS_BY_NAME.get(request.name) ??
        (g2Enabled(this.manifest, 'habit-v3') ? HABIT_TOOLS_V3_BY_NAME : HABIT_TOOLS_BY_NAME).get(
          request.name,
        );
      if (definition === undefined) throw new ToolRefusal('unknown-capability');
      if (definition.name === 'world.build_housing' && this.hidesLegacyHousingBuild)
        throw new ToolRefusal('unknown-capability');
      // life-course-v2: what this resident may do in their own name (an infant nothing, a minor
      // everyday things), whoever asks: a wake, a habit, a body step or a menu handle.
      const incapable = capacityRefusal(
        this.state,
        actorId,
        request.name,
        definition.mutates,
        request.arguments,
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
      else if (request.name === 'affordances.look') {
        if (this.state.affordanceMenu === undefined)
          throw new ToolRefusal('affordances-not-enabled');
        execution = {
          data: lookAround({
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            policies: this.policies(),
            actorId,
            args,
            observeMenu: (items, lines) => this.rememberMenuTerms(actorId, items, lines),
          }),
          effects: {},
        };
      } else if (request.name.startsWith('rules.'))
        execution = executeRulebookTool(
          this.state,
          this.manifest,
          OPEN_SOCIETY_TOOLS,
          request.name,
          args,
        );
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
      else if (request.name.startsWith('principals.'))
        execution = executeResourcePrincipalTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (['housing.occupancy', 'housing.leave'].includes(request.name))
        execution = executeHousingOccupancyTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('transit.'))
        execution = executeTransitTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (['housing.standard', 'housing.lower'].includes(request.name))
        execution = executeHousingChoiceTool(
          this.state,
          this.manifest,
          this.policies(),
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('courts.'))
        execution = executeCourtsTool(
          this.state,
          this.manifest,
          this.policies(),
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name === 'history.list')
        execution = executeHistoryTool(this.state, actorId, args);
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
      else if (
        ['sites.', 'construction.', 'premises.', 'materials.'].some((prefix) =>
          request.name.startsWith(prefix),
        )
      )
        execution = executePremisesTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (
        request.name.startsWith('stocks.') ||
        request.name.startsWith('production.') ||
        request.name.startsWith('sources.')
      )
        execution = executeMaterialTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('resources.'))
        execution = executeResourceControlTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('funds.'))
        execution = executeCommonAccountTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('collectives.'))
        execution = executeCollectiveTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('registers.') || request.name.startsWith('records.'))
        execution = executeSharedRecordTool(
          this.state,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (request.name.startsWith('programs.') || request.name.startsWith('mandates.')) {
        const program = executeCoordinationTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
        execution = program;
        error = program.error;
      } else if (request.name === 'world.observe') {
        if (args.cursor !== undefined && args.view !== 'fiscal')
          throw new ToolRefusal('cursor-only-supported-for-fiscal-observation', {
            hint: 'A cursor pages the fiscal view only: town city observe --view fiscal first, then pass a returned nextCursor as --cursor; other views page with --offset and --limit.',
          });
        if (
          args.view === 'fiscal' &&
          ['section', 'offset', 'limit'].some((key) => request.arguments[key] !== undefined)
        )
          throw new ToolRefusal('fiscal-observation-use-cursor', {
            hint: "The fiscal view pages by cursor only (no section, offset or limit): town city observe --view fiscal, then pass each page's nextCursor as --cursor.",
          });
        execution = {
          data:
            args.view === 'fiscal'
              ? readFiscalObservation({
                  treasury: this.state.world.treasury,
                  revision: this.state.revision,
                  commits: {
                    length: this.journal.commitCount,
                    at: (index) => this.journal.commitAt(index + 1),
                  },
                  ...(args.cursor === undefined ? {} : { cursor: stringArg(args, 'cursor') }),
                  publicMoney: publicMoneyView(this.state.world),
                  publicServices: publicServicesView(this.state.world),
                })
              : observeResidentWorld(this.state, this.manifest, actorId, this.policies(), args),
          effects: {},
        };
      } else if (request.name.startsWith('world.')) {
        const world = executeOpenWorldTool({
          state: this.state,
          manifest: this.manifest,
          policies: this.policies(),
          actorId,
          requestId: request.requestId,
          name: request.name,
          args,
        });
        execution = world;
        error = world.error;
      } else if (request.name.startsWith('memory.') || request.name.startsWith('cognition.'))
        execution = executeCognitionTool(
          this.state,
          this.history,
          actorId,
          request.name,
          args,
          this.manifest.cognitionVersion,
          this.manifest.policy.memory,
        );
      else if (request.name === 'housing.list')
        execution = executeLifeTool(this.state, actorId, request.name, args);
      else if (request.name.startsWith('parcels.'))
        execution = executeLogisticsTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (
        request.name === 'market.compare' ||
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
      else if (request.name.startsWith('proposals.') || request.name.startsWith('commitments.'))
        execution = executeCollaborationTool(
          this.state,
          actorId,
          request.name,
          args,
          request.requestId,
        );
      else if (
        request.name.startsWith('groups.') ||
        request.name.startsWith('blocks.') ||
        request.name === 'notifications.configure' ||
        request.name === 'notifications.settings'
      )
        execution = executeCommunicationTool(
          this.state,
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
          this.manifest.policy.addressedWake !== undefined,
        );
      // [STAGE2-T1-ANCHOR] Track T1 only: `nearby.*` / `follow.*` branch, before the information
      // fallback because these names are not in the live v90 catalog yet.
      else if (request.name.startsWith('nearby.') || request.name.startsWith('follow.'))
        execution = request.name.startsWith('follow.')
          ? executeFollowTool(
              this.state,
              actorId,
              request.name,
              args,
              this.manifest.policy.maxResultChars,
            )
          : executeNearbyTool(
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
      // [STAGE2-T4-ANCHOR] Track T4 only: six city app ledgers (query / act / review). `city.act`
      // was rewritten to an existing capability before the request fingerprint, so it never
      // reaches this branch.
      else if (request.name === 'city.mine')
        execution = {
          data: residentMine(this.state, this.manifest, actorId, this.policies()),
          effects: {},
        };
      else if (request.name.startsWith('city.'))
        execution = executeCityAppTool({
          state: this.state,
          actorId,
          requestId: request.requestId,
          name: request.name,
          args,
        });
      // [STAGE2-T5-ANCHOR] Track T5 only: `household.*` branch.
      else if (request.name.startsWith('household.'))
        execution = executeHouseholdTool(
          this.state,
          this.manifest,
          actorId,
          request.name,
          args,
          request.requestId,
        );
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
      error = caught.reason;
      // Advice on a refusal (what would work instead) reaches the resident with the error.
      if (caught.data !== undefined) execution = { data: caught.data, effects: {} };
    }
    // A hidden/truncated original must not be marked read or enter personal memory.
    if (
      ORIGINAL_READS.has(request.name) &&
      JSON.stringify(execution.data).length > this.manifest.policy.maxResultChars
    ) {
      execution = {
        data: { instruction: 'Reduce --limit; no originals were marked read.' },
        effects: {},
      };
      error = 'read-result-too-large';
    }
    const changedTurn =
      turn === undefined
        ? undefined
        : (execution.effects.turns?.find((entry) => entry.id === turn.id) ?? turn);
    const automaticExperience = this.toolExperience(actorId, request, execution, error);
    const baseEffects = withAddressedWakes(
      this.state,
      this.manifest.policy,
      {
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
      },
      actorId,
      this.state.world.clock.now,
    );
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
    let effects =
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
      // A truncated read must never acknowledge content the resident did not receive.
      if (request.name === 'follow.read') {
        const { followEdges: dropped, ...rest } = effects;
        void dropped;
        effects = rest;
      }
    }
    const result: OpenToolResult = {
      ok: error === undefined,
      data,
      ...(error === undefined ? {} : { error }),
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
    return viaDo && doRouting !== undefined
      ? this.withDoReceipt(actorId, committed, doRouting, doApp)
      : committed;
  }
  /**
   * A structured trade receipt for a successful local counter purchase (`orders.buy-now`), the
   * same shape `world.import`/`world.export` already places in `data.receipt`; non-trade do calls
   * get undefined and keep their existing receipt shape.
   */
  private tradeReceiptForDo(
    actorId: string,
    source: string,
    data: unknown,
  ): Readonly<Record<string, unknown>> | undefined {
    const isRecord = (value: unknown): value is Record<string, unknown> =>
      value !== null && typeof value === 'object' && !Array.isArray(value);
    if (!isRecord(data)) return undefined;
    if (isRecord(data.receipt)) return data.receipt;
    if (source !== 'orders.buy-now') return undefined;
    const order = isRecord(data.order) ? data.order : data;
    if (
      typeof order.commodity !== 'string' ||
      typeof order.quantity !== 'number' ||
      !(order.quantity > 0) ||
      typeof order.total !== 'number' ||
      !(order.total > 0)
    )
      return undefined;
    const buyerAccount =
      isRecord(order.buyerAccount) &&
      order.buyerAccount.kind === 'enterprise' &&
      typeof order.buyerAccount.id === 'string'
        ? order.buyerAccount.id
        : undefined;
    return tradeReceipt({
      market: 'local-counter',
      direction: 'buy',
      commodity: order.commodity,
      quantity: order.quantity,
      unitPriceCents: order.total / order.quantity,
      totalCents: order.total,
      account: tradeAccountOf(this.state, this.manifest, actorId, buyerAccount),
      reason: 'orders.buy-now',
      currency: this.townDefinition.currencyUnit ?? '元',
    });
  }
  /**
   * One concise receipt for every successful `do`: result, time, differences, source, then the
   * current menu (`menuNow`). A reading only, never journalled.
   */
  private withDoReceipt(
    actorId: string,
    result: OpenToolResult,
    routing: {
      readonly label: string;
      readonly source: string;
      readonly priceChanged?: { readonly fromCents?: number; readonly toCents: number };
    },
    doApp: string | undefined,
  ): OpenToolResult {
    if (!result.ok) return result;
    const receipt = this.tradeReceiptForDo(actorId, routing.source, result.data);
    const observe = (
      items: Parameters<typeof this.rememberMenuTerms>[1],
      lines?: readonly string[],
    ) => this.rememberMenuTerms(actorId, items, lines);
    const menu =
      doApp === undefined
        ? placeMenuFor(
            this.state,
            this.manifest,
            this.townDefinition,
            this.policies(),
            actorId,
            false,
            observe,
          )
        : appMenuFor(
            this.state,
            this.manifest,
            this.townDefinition,
            this.policies(),
            actorId,
            doApp,
            false,
            observe,
          );
    const dayLength = this.policies().calendar?.dayLengthMs;
    const currency = this.townDefinition.currencyUnit ?? '元';
    const differences =
      routing.priceChanged === undefined
        ? []
        : [
            {
              field: 'unitPrice' as const,
              ...(routing.priceChanged.fromCents === undefined
                ? {}
                : { from: yuanText(routing.priceChanged.fromCents, currency) }),
              to: yuanText(routing.priceChanged.toCents, currency),
            },
          ];
    return {
      ...result,
      data: doReceiptData({
        result: result.data ?? null,
        ...(receipt === undefined ? {} : { receipt }),
        at:
          dayLength === undefined
            ? result.simulationTime
            : timeText(result.simulationTime, dayLength),
        differences,
        source: routing.source,
        menuNow: menu?.lines ?? [],
      }),
    };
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
    this.settleHouseholdSettlements();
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
      if (household.status !== 'active') continue;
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
   * [STAGE2-T5-ANCHOR] Settles every written cost share and bounded care period now due. One system
   * commit carries all of them; a member who cannot pay records only their own arrears and nobody
   * covers it. Nothing happens when households are off or nothing is due.
   */
  private settleHouseholdSettlements(): void {
    const households = this.state.households;
    if (!this.state.household || !households) return;
    const at = this.state.world.clock.now;
    // A versioned policy bounds each plan; keep draining batches at this boundary so a long due
    // backlog is not silently left behind after the first 1,000 periods.
    for (let batch = 0; batch < 1_000; batch += 1) {
      const registry = this.state.households;
      if (!registry) return;
      const requestId = `household-${at}-${this.state.revision}-${batch}`;
      const plan = planHouseholdSettlements({
        world: this.state.world,
        registry,
        at,
        simulationId: this.manifest.simulationId,
        requestId,
        nextSequence: this.state.worldSequence + 1,
        legacyCostShare: !g2Enabled(this.manifest, 'recurring-payments-v1'),
      });
      if (!plan.worldEvents.length && !plan.householdEvents.length) return;
      this.systemCommit(
        'system',
        requestId,
        'system.household-settlements',
        { worldEvents: plan.worldEvents, householdEvents: plan.householdEvents },
        {
          at,
          worldEvents: plan.worldEvents.length,
          settlements: plan.householdEvents.filter((e) => e.type === 'HouseholdAgreementSettled')
            .length,
          carePayments: plan.householdEvents.filter(
            (e) => e.type === 'HouseholdCarePaymentRecorded',
          ).length,
        },
      );
    }
    throw new Error('household-settlement-backlog-unresolved');
  }
  /**
   * `counterfactual-lab-v1`: an operator's windfall on this arm (see `counterfactual/intervention.ts`).
   * Idempotent by its id: the same id again returns the first result, another input under it is a
   * conflict. Never reachable by a resident.
   */
  postIntervention(input: WindfallInput): OpenToolResult {
    this.drainRecoveredBody();
    const requestId = `intervention:${input.interventionId}`;
    const fingerprint = digest({ capability: INTERVENTION_CAPABILITY, input });
    const cached = this.journal.lookup('system', requestId);
    if (cached !== undefined)
      return cached.fingerprint === fingerprint
        ? cached.result
        : this.failure('request-id-conflict');
    let planned: ReturnType<typeof planWindfall>;
    try {
      planned = planWindfall(this.state, this.manifest, input);
    } catch (error) {
      return this.failure(error instanceof Error ? error.message : 'intervention-invalid');
    }
    return this.systemCommit(
      'system',
      requestId,
      INTERVENTION_CAPABILITY,
      { worldEvents: planned.events },
      planned.record,
      fingerprint,
    );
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
  /**
   * W5 (Wave 0 seam, RFC W5 D4): the envelopes this town committed after journal sequence
   * `sinceSequence`, read from complete records only. Read-only.
   */
  committedOutbox(sinceSequence: number): OutboxEntry[] {
    const commits: OpenSocietyCommit[] = [];
    forEachCommittedRecord(this.journal.rootDir, (commit) => {
      if (commit.sequence > sinceSequence) commits.push(commit);
    });
    return outboxOfCommits(commits, sinceSequence);
  }
  /**
   * Advances the clock as one durability group (RFC W2a D15(d)): on a `journal-group-commit-v1`
   * town the advance's own commit plus every settlement, plan and body step it triggers share one
   * fsync, and the caller gets the receipt only after that group is durable. A town without the
   * policy runs exactly the per-commit path it always did.
   */
  advanceTime(deltaMs: number, requestId: string): OpenToolResult {
    return this.journal.runInCommitGroup(() => this.advanceTimeGrouped(deltaMs, requestId));
  }
  private advanceTimeGrouped(deltaMs: number, requestId: string): OpenToolResult {
    // scale-engine-v3: an advance settles every resident (O(N) by nature) and copies each table
    // once; E3's overlays there only add indirection (a command run from it opens its own). E4
    // narrows its declared resident-keyed events (arrivals).
    const engine = this.journal.engineV3;
    if (engine !== undefined && this.engineScope !== 'advance')
      return this.inEngine('advance', engine, () =>
        withOverlayDrafts(false, () =>
          withPreciseBatchNarrowing(engine.preciseBatchNarrowing, () =>
            this.advanceTimeGrouped(deltaMs, requestId),
          ),
        ),
      );
    this.drainRecoveredBody();
    if (this.journal.isHistoricalRequest(requestId)) return this.failure('historical-request-id');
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
      this.settleHouseholdSettlements();
      return this.state.revision === beforeRevision
        ? cached.result
        : { ...cached.result, revision: this.state.revision };
    }
    // Household obligations due at this instant settle before any death at the same instant: the
    // living wallet pays or records arrears, and only then does the estate process the death.
    this.settleHouseholdSettlements();
    // Deaths, then arrivals, due at the current instant (an earlier advance stopped there) come
    // first: a home a death vacated is vacant for the arrivals.
    this.settleHouseholdSettlements();
    this.settleDeaths();
    this.settleOffices();
    this.settleAppointments();
    this.settleOfficeNotices();
    this.settleDecisions();
    this.settleRelief();
    this.settleTransit();
    this.settleCourts();
    this.settlePublicRent();
    this.settleSpoilage();
    this.settleDepreciation();
    this.servePassersBy();
    this.settleOnlineSales();
    this.settleAgreements();
    this.settleServices();
    this.settleDemandCalls();
    this.settleOrderConfirmations();
    this.settleImmigration();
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
    // An advance ends at the next arrival boundary, so arrivals are decided on the world at it.
    // Likewise at the next public-office boundary (public-offices-v1): salaries and elections.
    let target = Math.min(
      requested,
      nextResidentImmigrationBoundary(working.world) ?? requested,
      nextPublicOfficesBoundary(working.world.publicGovernance?.authority.offices) ?? requested,
      // household-registry-v1: a written household period is decided at its exact due instant.
      this.state.households
        ? (nextHouseholdDueAt(
            this.state.households,
            working.world.clock.now,
            (id) => working.world.agents[id] !== undefined,
          ) ?? requested)
        : requested,
      // town-stats-bulletin-v1 (gen2): publish one immutable bulletin every 2 simulated days.
      this.nextTownStatsBoundary(working) ?? requested,
      // gen2: a vote's deadline is counted and its decision carried out at that instant.
      this.nextDecisionBoundary(working) ?? requested,
      // resident-driven-provision-v1: enacted relief is decided on the world at its boundary.
      nextPublicReliefBoundary(working.world) ?? requested,
      // town-transit-v1: departures are decided on the world at the instant they are due.
      nextPublicTransitBoundary(working.world) ?? requested,
      // town-courts-v1: a case lapses on the world at its pending limit.
      nextPublicCourtsBoundary(working.world) ?? requested,
      // order-settlement-v2: a delivered order confirms itself on the world at its due instant.
      nextOrderConfirmationBoundary(working.world) ?? requested,
      // agreements-v1 (gen2): an offer lapses, an obligation falls due or its grace ends.
      nextAgreementBoundary(working) ?? requested,
      // service-orders-v1: a use right reaches its end or an order passes its deadline.
      nextServiceBoundary(working) ?? requested,
      // demand-calls-v1: open calls expire at their own deadline.
      nextDemandCallBoundary(working.world) ?? requested,
      // opening-tenure-v1: a rent of the town's land falls due.
      nextPublicRentBoundary(working, this.townDefinition) ?? requested,
      // perishable-loss-v1: a town midnight, when a day's spoilage is taken.
      nextSpoilageBoundary(working, this.townDefinition?.gen2?.perishables) ?? requested,
      nextDepreciationBoundary(working, this.townDefinition?.gen2?.equipment) ?? requested,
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
      nextOutsideMarketBoundary(working.world) ?? requested,
      // resident-interrupts-v1: stop at a pending delivery checkpoint or a predicted threshold.
      nextBodyBoundary(
        working,
        undefined,
        this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
      ) ?? requested,
      // appointments-v1: a departure, a start without an answer, or a start plus grace.
      nextAppointmentBoundary(working, this.manifest) ?? requested,
      // gathering-v1: a card table settles at its end instant.
      nextGatheringSettlementBoundary(working.world) ?? requested,
    );
    // One advance runs at most the per-advance budget of scheduled programs. More due runs end the
    // advance at the last boundary within budget, and the caller's next advance continues from
    // there; admission keeps every single instant within the budget, so time always progresses.
    let programRuns = 0;
    const orgDayLengthMs = dayLengthOf(this.policies());
    const initialEffects: OpenSocietyEffects = working.coordination?.actionsPolicy
      ? { effectOrder: { version: 'ordered-society-effects-v1', entries: [] } }
      : {};
    const batches: OpenSocietyEffects[] = [];
    const appendEffects = (batch: OpenSocietyEffects, apply = applyOpenSocietyEffects) => {
      batches.push(batch);
      // A loop, not push(...): one advance of a large town can exceed the engine's argument limit.
      for (const event of batch.worldEvents ?? []) events.push(event);
      working = apply(working, batch);
    };
    const settleDueGatherings = () => {
      if (!manifestEnabledFeatures(this.manifest).includes('gathering-v1')) return;
      if (this.townDefinition.gen2?.activities === undefined) return;
      for (const due of dueGatheringSettlements(working.world)) {
        const outcome = runLeisureFeatureOperation('activity.play', {
          state: working,
          manifest: this.manifest,
          definition: this.townDefinition,
          actorId: due.actorId,
          requestId: `leisure-settle-${due.gatheringId}-${working.world.clock.now}`,
          payload: { gatheringId: due.gatheringId },
        });
        // A table with too few present players stays scheduled for a later manual settlement;
        // the advance itself must still reach its requested instant.
        if (outcome.kind === 'commit') appendEffects(outcome.effects);
      }
    };
    settleDueGatherings();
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
        (working.world.materials
          ? nextMaterialBoundary(working.world.materials, working.world.clock.now)
          : undefined) ?? target,
        (working.world.premises
          ? nextConstructionBoundary(working.world.premises, working.world.clock.now)
          : undefined) ?? target,
        (working.world.premises
          ? nextPremisesWearBoundary(working.world.premises, working.world.clock.now)
          : undefined) ?? target,
        nextOpenPremisesBoundary(working) ?? target,
        nextProgramBoundary(working.coordination) ?? target,
        nextCollectiveBoundary(working.collectives) ?? target,
        // resident-interrupts-v1: a threshold or reflection point can fall inside a step too
        // (for example when a session starts part-way), so re-read it at every boundary.
        nextBodyBoundary(
          working,
          undefined,
          this.manifest.policy.interrupts === undefined ? {} : this.interruptClock(),
        ) ?? target,
        // gathering-v1: a card table settles exactly when its window ends.
        nextGatheringSettlementBoundary(working.world) ?? target,
        // Batch B2 (enterprise-org-v1): standing B2B supply contract cycle boundaries.
        nextEnterpriseOrgBoundary(working.world) ?? target,
      );
      const due = programRunsDueAt(working.coordination, until);
      if (
        due > 0 &&
        programRuns > 0 &&
        programRuns + due > working.coordination!.policy.maxDuePerAdvance
      ) {
        target = working.world.clock.now;
        break;
      }
      programRuns += due;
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
      const materialEvents = advanceOpenMaterials(
        working,
        this.manifest,
        `${requestId}-materials-${events.length}`,
      );
      appendEffects({ worldEvents: materialEvents });
      const premisesEvents = advanceOpenPremises(
        working,
        this.manifest,
        `${requestId}-premises-${events.length}`,
      );
      appendEffects({ worldEvents: premisesEvents });
      // W1 cadences, each built on the state the previous one committed: process completion and
      // spoilage first, then the standing-order checkpoints, then the definition transfers.
      appendEffects(this.w1ProcessEffects(working, requestId, events.length));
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
      // W4 cadences: the one call point, right after W3 on the state W3's facts produced (RFC W4
      // §6 S9). Each block's facts are applied before the next block computes; nothing runs unless
      // live-cadences-v1 and the entry's own key are both on.
      const w4CadenceEffects = advanceW4Cadences({
        state: working,
        manifest: this.manifest,
        requestId,
        from: stepFrom,
        now: working.world.clock.now,
      });
      if (w4CadenceEffects !== undefined) appendEffects(w4CadenceEffects);
      // W5 (Wave 0 seam, RFC W5 §6 S10): the domain cadence registry, right after W4 (W3 → W4 →
      // registry). Nothing runs unless live cadences and the entry's own key are both on.
      const domainCadenceEffects = advanceDomainCadences({
        state: working,
        manifest: this.manifest,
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
        from: stepFrom,
        now: working.world.clock.now,
        emittedEvents: events,
        emittedStartIndex: stepEventStart,
        dayLengthMs: orgDayLengthMs,
      });
      if (orgCadenceEffects !== undefined) appendEffects(orgCadenceEffects);
      // Outside World Node 0 (outside-world-node-v1): retirable boundary valve (retired when
      // outsideScale === 0).
      const outsideNodeEffects = advanceOutsideWorldNodeCadence({
        state: working,
        manifest: this.manifest,
        requestId,
        from: stepFrom,
        now: working.world.clock.now,
      });
      if (outsideNodeEffects !== undefined) appendEffects(outsideNodeEffects);
      const dueCollectives = working.collectives
        ? advanceCollectives(working.collectives, working.world.clock.now)
        : [];
      appendEffects({ collectiveEvents: dueCollectives });
      const dueEffects = executeDuePrograms(working, this.manifest);
      appendEffects(dueEffects);
      settleDueGatherings();
      if (until <= this.state.world.clock.now) throw new Error('advance-clock-stalled');
    }
    const advanceEffects = mergeProgramEffectsInOrder(initialEffects, batches);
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
        oldActivity.availableAt <= next.world.clock.now &&
        // heterogeneous-brain-v1: a tier-C resident's inertia carries on without a wake.
        !brainSuppressesActivityWake(this.brain, this.state, actorId, oldActivity.availableAt)
      ) {
        const resident = next.residents[actorId]!;
        // The exact end, not the end of whichever advance crossed it.
        residents.set(actorId, {
          ...resident,
          nextWakeAt: oldActivity.availableAt,
          wakeReason: 'activity-completed',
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
    const advanceBase = withAddressedWakes(
      this.state,
      this.manifest.policy,
      {
        ...mergeProgramEffects(recorded, {
          ...(next.collaboration
            ? { collaborationEvents: expireProposals(next.collaboration, next.world.clock.now) }
            : {}),
        }),
        experiences,
        residents: [...residents.values()],
        reminders,
        ...(recorded.worldSequenceThrough === undefined
          ? {}
          : { worldSequenceThrough: recorded.worldSequenceThrough }),
      },
      'system',
      next.world.clock.now,
    );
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
      // Scheduled programs and collective deadlines can address residents too.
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
    this.settleHouseholdSettlements();
    this.settleDeaths();
    this.settleOffices();
    this.settleAppointments();
    this.settleOfficeNotices();
    this.settleDecisions();
    this.settleRelief();
    this.settleTransit();
    this.settleCourts();
    this.settlePublicRent();
    this.settleSpoilage();
    this.settleDepreciation();
    this.servePassersBy();
    this.settleOnlineSales();
    this.settleAgreements();
    this.settleServices();
    this.settleOrderConfirmations();
    this.settleImmigration();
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
    settleAppointments(this.appointmentPorts());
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
      if (agent === undefined || this.state.residents[id]?.deceased !== undefined) continue;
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
      if (agent === undefined || this.state.residents[carrier]?.deceased !== undefined) continue;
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
      const newbornName = parent ? parent + '家的孩子' : '新生儿';
      const birth = completeBirth({
        pregnancy,
        nowMs: at,
        newbornId,
        guardianId: due.partnerIds[0],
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
   * groups, proposals and mandates. Their runtime record keeps the time and cause, their running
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
    let world = this.state.world;
    const events: WorldEvent[] = [];
    const estateEvents: WorldEvent[] = [];
    const deaths: { residentId: string; cause: string }[] = [];
    const residents: ResidentRuntimeState[] = [];
    const turns: ResidentTurn[] = [];
    for (const actorId of due) {
      const d = prepareResidentDeath({
        projection: world,
        agentId: actorId,
        exhaustionEnergyThreshold: threshold,
        simulationId: this.manifest.simulationId,
        requestId: `${requestId}:${actorId}`,
        nextSequence: this.state.worldSequence + events.length + 1,
      });
      for (const event of d.events) {
        world = applyWorldEvent(world, event);
        events.push(event);
      }
      const household =
        this.state.household && this.state.households
          ? householdEstateSuccession(this.state.households, actorId)
          : undefined;
      for (const event of prepareResidentEstateSettlement({
        projection: world,
        residentId: actorId,
        simulationId: this.manifest.simulationId,
        requestId: `${requestId}:${actorId}`,
        nextSequence: this.state.worldSequence + events.length + 1,
        ...(household === undefined || this.state.household === undefined
          ? {}
          : {
              householdSuccession: {
                order: this.state.household.succession,
                partnerIds: household.partnerIds,
                kinIds: household.kinIds,
                excludedIds: due, // all simultaneous deaths are one eligibility snapshot
              },
            }),
      })) {
        world = applyWorldEvent(world, event);
        events.push(event);
        estateEvents.push(event);
      }
      deaths.push({ residentId: actorId, cause: d.cause });
      const resident = this.state.residents[actorId];
      if (resident === undefined) continue;
      const turn =
        resident.activeTurnId === undefined ? undefined : this.state.turns[resident.activeTurnId];
      if (turn?.status === 'running') turns.push({ ...turn, status: 'completed' });
      residents.push({
        ...resident,
        deceased: { at, cause: d.cause },
      });
    }
    const dead = new Set(due);
    // A guardian who dies hands their wards over in the same instant, as a registered fact: to the
    // family's next adult in the family's order, else to the town.
    const guardianships = this.state.lifeCourse?.guardianships.records ?? {};
    for (const wardId of Object.keys(guardianships).sort()) {
      if (
        dead.has(wardId) ||
        this.state.world.agents[wardId] === undefined ||
        !dead.has(guardianships[wardId]!.guardianId)
      )
        continue;
      const next = guardianOfWard(this.state, this.townDefinition, wardId, dead);
      if (next === undefined || next.recorded) continue;
      events.push(
        guardianshipEvent({
          state: this.state,
          manifest: this.manifest,
          id: `${requestId}:guardianship:${wardId}`,
          sequence: this.state.worldSequence + events.length + 1,
          wardId,
          guardianId: next.guardianId,
          succeeds: guardianships[wardId]!.guardianId,
        }),
      );
    }
    // From this instant the dead stop counting: they leave collectives (their open ballots with
    // them), groups and open proposals; mandates they gave or were to run are void.
    let collectives = this.state.collectives,
      coordination = this.state.coordination,
      collaboration = this.state.collaboration,
      communication = this.state.communication;
    const collectiveEvents: CollectiveEvent[] = [],
      coordinationEvents: CoordinationEvent[] = [],
      collaborationEvents: CollaborationEvent[] = [],
      communicationEvents: CommunicationEvent[] = [];
    for (const actorId of due) {
      if (collectives) {
        const changed = collectivesWithoutDeceased(collectives, actorId);
        for (const e of changed) collectives = applyCollectiveEvent(collectives, e);
        collectiveEvents.push(...changed);
      }
      if (coordination) {
        const changed = coordinationWithoutDeceased(coordination, actorId, at);
        for (const e of changed) coordination = applyCoordinationEvent(coordination, e);
        coordinationEvents.push(...changed);
      }
      if (collaboration) {
        const changed = proposalsWithoutDeceased(collaboration, actorId, at);
        for (const e of changed) collaboration = applyCollaborationEvent(collaboration, e);
        collaborationEvents.push(...changed);
      }
      if (communication) {
        const changed = groupsWithoutDeceased(communication, actorId, at);
        for (const e of changed) communication = applyCommunicationEvent(communication, e);
        communicationEvents.push(...changed);
      }
    }
    this.systemCommit(
      'system',
      requestId,
      'system.death',
      {
        worldEvents: events,
        residents,
        turns,
        experiences: worldExperiences(this.state, estateEvents).filter((x) => !dead.has(x.ownerId)),
        reminders: Object.values(this.state.reminders)
          .filter((reminder) => dead.has(reminder.ownerId))
          .map((reminder) => ({ ...reminder, done: true })),
        ...(collectiveEvents.length ? { collectiveEvents } : {}),
        ...(coordinationEvents.length ? { coordinationEvents } : {}),
        ...(collaborationEvents.length ? { collaborationEvents } : {}),
        ...(communicationEvents.length ? { communicationEvents } : {}),
      },
      { at, deaths },
    );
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
      // The deadline re-decides the beneficiary relation on the world of that instant: a holder
      // who joined the recipient during the notice must not be paid by their own office.
      memberCollectives: (residentId) =>
        Object.values(this.state.collectives?.charters ?? {})
          .filter((charter) => charter.members.includes(residentId))
          .map((charter) => charter.id),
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
                content: formatTownStatsNotice(bulletin),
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
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  /** gen2: the nearest open vote deadline after now. */
  private nextDecisionBoundary(state: OpenSocietyState): number | undefined {
    if (state.affordanceMenu === undefined) return undefined;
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
    if (this.state.affordanceMenu === undefined) return;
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
   * At a departure instant (town-transit-v1), the departures due run or are cancelled in one system
   * commit attributed to the terms in force: fares to the treasury, operating costs paid (budget,
   * then treasury), riders boarding as journeys. The riders of a cancelled departure get their
   * fares back, are free at their stop and are told: it is addressed to them, so it wakes them.
   */
  private settleTransit(): void {
    const world = this.state.world;
    const boundary = nextPublicTransitBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    if (world.clock.now > boundary) throw new Error('public-transit-boundary-passed');
    const requestId = `transit-${boundary}`;
    const events = publicTransitSettledEvents({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    const settled = events?.[0];
    if (settled?.type !== 'PublicTransitDeparturesSettled') throw new Error('unexpected-event');
    const x = settled.payload.settlement;
    const at = world.clock.now;
    const refunded = x.departures.flatMap((d) =>
      d.riders.filter((r) => r.outcome === 'refunded').map((r) => ({ ...r, stopId: d.stopId })),
    );
    const name = (id: string) => world.locations[id]?.name ?? id;
    const residents = refunded.flatMap((r) => {
      const resident = this.state.residents[r.riderId];
      return !resident || resident.wakeReason === 'turn-active'
        ? []
        : [
            {
              ...resident,
              nextWakeAt: Math.min(resident.nextWakeAt, at),
              wakeReason: `transit-cancelled:${r.rideId}`,
            },
          ];
    });
    const transitEffects: OpenSocietyEffects = {
      worldEvents: [...events!],
      ...(refunded.length
        ? {
            experiences: refunded.map((r) => ({
              id: `experience-${requestId}-${r.riderId}`,
              ownerId: r.riderId,
              at,
              kind: 'observation' as const,
              summary: `Your transit departure from ${name(r.stopId)} (${r.stopId}) to ${name(r.toStopId)} (${r.toStopId}) due at ${at} was cancelled: the town could not pay its operating cost. Your fare of ${r.fare} was refunded and you are free at ${r.stopId}.`,
              sourceIds: [requestId],
              people: [],
              locationIds: [r.stopId],
              provenance: 'firsthand' as const,
            })),
            residents,
          }
        : {}),
    };
    const transitAfter =
      this.state.body === undefined
        ? undefined
        : applyOpenSocietyEffects(this.state, transitEffects);
    const reconciledTransit =
      this.state.body === undefined || transitAfter === undefined
        ? transitEffects
        : this.reconcileStarted(transitEffects, transitAfter);
    this.systemCommit('system', requestId, 'system.transit', reconciledTransit, {
      at,
      policyVersion: x.policyVersion,
      revision: x.revision,
      source: x.source,
      ran: x.departures.filter((d) => d.status === 'ran').length,
      cancelled: x.departures.filter((d) => d.status === 'cancelled').length,
      boarded: events!.length - 1,
      refunded: refunded.length,
      operatingCost: x.departures.reduce((a, d) => a + d.cost, 0),
    });
  }
  /**
   * town-courts-v1: at a pending limit, the cases nobody ruled on lapse in one system commit; their
   * escrow follows its normal rules. Moves no money and wakes nobody (each party sees it in their
   * context). Nothing happens without a court or between boundaries.
   */
  private settleCourts(): void {
    const world = this.state.world;
    const boundary = nextPublicCourtsBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    const requestId = `courts-${world.clock.now}-${this.state.revision}`;
    const event = publicCourtsSettledEvent({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    if (event?.type !== 'PublicCourtsSettled') return;
    const s = event.payload.settlement;
    this.systemCommit(
      'system',
      requestId,
      'system.courts',
      { worldEvents: [event] },
      { at: s.at, policyVersion: s.policyVersion, lapsed: s.lapsed },
    );
  }
  /**
   * agreements-v1 (gen2): at an instant something falls due, one system commit: offers lapse, due
   * money and goods obligations settle as agreed when the debtor can, unmet ones past their grace
   * are recorded as defaulted (and addressed to both parties).
   */
  /**
   * opening-tenure-v1: at an instant a rent of the town's land falls due, one system commit: the
   * rent paid into the treasury, or the breach and the unpaid month as the lessee's debt.
   */
  private settlePublicRent(): void {
    const w1 = this.state.w1;
    if (w1 === undefined) return;
    const requestId = `public-rent-${this.state.world.clock.now}-${this.state.revision}`;
    let effects = publicRentEffects({
      state: this.state,
      definition: this.townDefinition,
      simulationId: this.manifest.simulationId,
      requestId,
      from: w1.lastRentCheckpointAt,
    });
    // A housed migrant's next month falls due as a debt to the landlord when the paid one ends.
    const rooms = migrantRentObligations(this.state, this.townDefinition);
    if (rooms.length > 0)
      effects = {
        ...effects,
        agreementEvents: [...(effects.agreementEvents ?? []), ...rooms],
      };
    if ((effects.worldEvents ?? []).length === 0 && rooms.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.public-rent',
      withAddressedWakes(
        this.state,
        this.manifest.policy,
        effects,
        'system',
        this.state.world.clock.now,
      ),
      { at: this.state.world.clock.now },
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
      seed: this.manifest.seed,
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
  /** demand-calls-v1: open demand calls past their deadline expire once, as a system commit. */
  private settleDemandCalls(): void {
    const now = this.state.world.clock.now;
    const boundary = nextDemandCallBoundary(this.state.world);
    if (boundary === undefined || now < boundary) return;
    const requestId = `demand-calls-${now}-${this.state.revision}`;
    const events = demandCallExpiryEvents({
      projection: this.state.world,
      simulationId: this.manifest.simulationId,
      requestId,
      at: now,
      nextSequence: this.state.worldSequence + 1,
    });
    if (events.length === 0) return;
    this.systemCommit(
      'system',
      requestId,
      'system.demand-calls',
      { worldEvents: events },
      {
        at: now,
        expired: events.length,
      },
    );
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
    this.systemCommit(
      'system',
      requestId,
      'system.agreements',
      withAddressedWakes(
        this.state,
        this.manifest.policy,
        effects,
        'system',
        this.state.world.clock.now,
      ),
      { at: this.state.world.clock.now },
    );
  }
  /** service-orders-v1: expire ended use rights and overdue service orders as closed facts. */
  private settleServices(): void {
    const effects = serviceCadenceEffects({
      state: this.state,
      simulationId: this.manifest.simulationId,
      requestId: `services-${this.state.world.clock.now}-${this.state.revision}`,
    });
    if (effects === undefined) return;
    this.systemCommit(
      'system',
      `services-${this.state.world.clock.now}-${this.state.revision}`,
      'system.services',
      withAddressedWakes(
        this.state,
        this.manifest.policy,
        effects,
        'system',
        this.state.world.clock.now,
      ),
      { at: this.state.world.clock.now },
    );
  }
  private acceptByMatchingCall(
    actorId: string,
    request: OpenToolRequest & { readonly name: string },
  ): OpenToolResult | undefined {
    const agreements = this.state.agreements;
    const operation = request.arguments['operation'];
    if (agreements === undefined || typeof operation !== 'string') return undefined;
    // Parse caller payload (in cents) so a counter-offer with different terms (e.g. a migrant
    // proposing a lower monthlyRent) creates a new counter-offer instead of accepting the old one.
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
      if (operation !== 'migrant.rent' || callPayload === undefined) return true;
      for (const key of ['landlordId', 'placeId', 'monthlyRent'])
        if (callPayload[key] !== undefined && callPayload[key] !== legPayload[key]) return false;
      return true;
    };
    const offer = [...agreements.openAgreements]
      .reverse()
      .map((id) => agreements.agreements[id]!)
      .find(
        (a) =>
          a.counterpartyId === actorId &&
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
      if (error instanceof ToolRefusal) return this.failure(error.reason);
      throw error;
    }
    return this.systemCommit(
      actorId,
      request.requestId,
      'agreements.respond',
      withAddressedWakes(
        this.state,
        this.manifest.policy,
        execution.effects,
        actorId,
        this.state.world.clock.now,
      ),
      execution.data,
      digest({ name: request.name, arguments: request.arguments }),
    );
  }
  /** The settlement port of agreements-v1: the town's policies and the institutions' own acts. */
  private agreementPorts(): SettlementPorts {
    return {
      policies: this.policies(),
      performAct: (input) =>
        performAgreedAct({ ...input, manifest: this.manifest, definition: this.townDefinition }),
    };
  }
  /**
   * What a resident reads: world amounts in 元 (`money-cents-v1`, every town), and with
   * human-units-v1 (gen2) also `…Cents` fields, % and town times.
   */
  private humanized(data: unknown): unknown {
    const currency = this.townDefinition.currencyUnit ?? '元';
    if (!g2Enabled(this.manifest, 'human-units-v1'))
      return residentMoneyView(data, { kind: 'number' });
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
   * At an arrival boundary (resident-immigration-v1), commits the public evaluation and its
   * arrivals in one system commit: each newcomer's body as a world event (their starting cash an
   * explicit inflow from outside the town), their identity and their runtime record. A newcomer is
   * due at once and is scheduled like everyone else. Nothing happens when immigration is off.
   */
  private settleImmigration(): void {
    const world = this.state.world;
    const boundary = nextResidentImmigrationBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    if (world.clock.now > boundary) throw new Error('resident-immigration-boundary-passed');
    const requestId = `immigration-${boundary}`;
    const at = world.clock.now;
    const evaluated = residentArrivalsEvaluatedEvent({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId: `${requestId}:evaluated`,
      nextSequence: this.state.worldSequence + 1,
    });
    if (evaluated.type !== 'ResidentArrivalsEvaluated') throw new Error('unexpected-event');
    const decision = evaluated.payload.decision;
    const events: WorldEvent[] = [evaluated];
    let working = applyWorldEvent(world, evaluated);
    const newcomers = generatedNewcomers(
      this.manifest,
      this.townDefinition,
      Object.keys(this.state.residents).length,
      decision.arrivals,
    );
    for (const { identity, seed } of newcomers) {
      if (this.state.residents[identity.id] !== undefined || working.agents[identity.id])
        throw new Error('resident-id-taken');
      const arrived = residentArrivedEvent({
        projection: working,
        simulationId: this.manifest.simulationId,
        requestId: `${requestId}:${identity.id}`,
        nextSequence: this.state.worldSequence + events.length + 1,
        agentId: identity.id,
        seed,
      });
      events.push(arrived);
      working = applyWorldEvent(working, arrived);
    }
    this.systemCommit(
      'system',
      requestId,
      'system.immigration',
      {
        worldEvents: events,
        arrivals: newcomers.map((n) => n.identity),
        residents: newcomers.map(({ identity }) => ({
          actorId: identity.id,
          lastTurnOrdinal: 0,
          nextWakeAt: at,
          wakeReason: 'arrived',
          unreadMessageIds: [],
        })),
        experiences: newcomers.map(({ identity }) => {
          const home = working.agents[identity.id]!.residenceLocationId!;
          return {
            id: `experience-arrival-${identity.id}`,
            ownerId: identity.id,
            at,
            kind: 'observation' as const,
            summary: `You arrived in town. Your registered home is ${working.locations[home]?.name ?? home} (${home}), where you are now.`,
            sourceIds: [requestId],
            people: [],
            provenance: 'firsthand' as const,
          };
        }),
      },
      {
        policyVersion: evaluated.payload.policyVersion,
        at,
        population: decision.population,
        vacancy: decision.vacancy,
        limitedBy: decision.limitedBy,
        arrived: newcomers.map((n) => n.identity.id),
      },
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
    const boundary = nextOutsideMarketBoundary(world);
    if (boundary === undefined || world.clock.now < boundary) return;
    if (world.clock.now > boundary) throw new Error('outside-market-boundary-passed');
    const requestId = `outside-market-${boundary}`;
    const event = outsideMarketSettledEvent({
      projection: world,
      simulationId: this.manifest.simulationId,
      requestId,
      nextSequence: this.state.worldSequence + 1,
    });
    if (event.type !== 'OutsideMarketSettled') throw new Error('unexpected-event');
    const p = event.payload;
    this.systemCommit(
      'system',
      requestId,
      'system.outside-market',
      { worldEvents: [event] },
      {
        policyVersion: p.policyVersion,
        at: p.at,
        day: p.day,
        poolsMoved: p.moves.length,
        shockStarted: p.shockStarted ?? null,
        shockEnded: p.shockEnded ?? null,
      },
    );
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
    // `agreements.respond`; a migrant's light session accepts this way too.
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
    const style = g2Enabled(this.manifest, 'human-units-v1')
      ? ({ kind: 'text', currency: this.townDefinition.currencyUnit ?? '元' } as const)
      : ({ kind: 'number' } as const);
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
    const w1 = this.manifest.enabledW1Features ?? [];
    // `list`: every operation this town enabled, with its payload; a town with none has no entry.
    if (operation === 'list') {
      const enabled = manifestEnabledFeatures(this.manifest);
      if (enabled.length === 0) return this.failure('feature-not-enabled');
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
    // appointments-v1: a founding-time policy, not a definition feature.
    if (isAppointmentOperation(operation)) {
      if (this.manifest.policy.appointments === undefined)
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runAppointmentOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (operation === 'attributes.reveal') {
      if (!this.manifest.enabledW2aFeatures?.includes('attribute-space-v1'))
        return this.failure('feature-not-enabled');
      const batchId = payload['batchId'];
      if (typeof batchId !== 'string') return this.failure('feature-payload-invalid');
      const at = this.state.world.clock.now;
      const revealPayload: {
        batchId: string;
        timing: 'on-use' | 'on-inspection';
        remoteOrder?: true;
      } = {
        batchId,
        timing:
          payload['timing'] === 'on-use' || payload['timing'] === 'on-inspection'
            ? payload['timing']
            : 'on-inspection',
      };
      if (payload['remoteOrder'] === true) revealPayload.remoteOrder = true;
      const result = handleAttributeRevealCommand({
        command: {
          id: request.requestId,
          simulationId: this.manifest.simulationId,
          issuedAt: at,
          actorId,
          payload: revealPayload,
        },
        projection: this.state.world,
        nextSequence: this.state.worldSequence + 1,
      });
      if (result.status !== 'accepted') return this.failure(result.reason);
      return this.systemCommit(
        actorId,
        request.requestId,
        'feature.attributes-reveal',
        { worldEvents: [result.event] },
        { batchId },
        fingerprint,
      );
    }
    const w2a = this.manifest.enabledW2aFeatures ?? [];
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
      if (!w2a.includes('charter-kernel-v1')) return this.failure('feature-not-enabled');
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
    if (operation.startsWith('skill.') || operation === 'skill.practice') {
      if (!w2a.includes('skill-tiers-v2')) return this.failure('feature-not-enabled');
      const terms = definition?.w2?.skillTiers;
      if (terms === undefined) return this.failure('feature-not-defined');
      const command = {
        id: request.requestId,
        simulationId: this.manifest.simulationId,
        issuedAt: this.state.world.clock.now,
        actorId,
        payload,
      };
      const result =
        operation === 'skill.apprenticeship'
          ? handleApprenticeshipAgreementCommand({
              command,
              projection: this.state.world,
              terms,
              nextSequence: this.state.worldSequence + 1,
            })
          : operation === 'skill.training'
            ? handleVocationalTrainingCommand({
                command,
                projection: this.state.world,
                terms,
                nextSequence: this.state.worldSequence + 1,
              })
            : handleSkillTierV2PracticeCommand({
                command,
                projection: this.state.world,
                terms,
                nextSequence: this.state.worldSequence + 1,
              });
      if (result.status !== 'accepted') return this.failure(result.reason);
      return commitEvents(result.events, `feature.${operation}`, { operation });
    }
    if (isPartnershipFeatureOperation(operation)) {
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runPartnershipFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }) ?? { kind: 'refused', reason: `unknown-feature-operation:${operation}` },
        fingerprint,
      );
    }
    if (operation === 'durable.repair') {
      if (!w2a.includes('household-durables-v1')) return this.failure('feature-not-enabled');
      const result = handleHouseholdDurableRepairCommand({
        command: {
          id: request.requestId,
          simulationId: this.manifest.simulationId,
          issuedAt: this.state.world.clock.now,
          actorId,
          payload: {
            durableId: payload['durableId'],
            ownerId: actorId,
            points: payload['points'],
          } as never,
        },
        projection: this.state.world,
        nextSequence: this.state.worldSequence + 1,
      });
      if (result.status !== 'accepted') return this.failure(result.reason);
      return commitEvents([result.event], 'feature.durable-repair', { operation });
    }
    if (operation === 'attributes.inspect') {
      if (!w2a.includes('attribute-space-v1')) return this.failure('feature-not-enabled');
      const batchId = payload['batchId'];
      return {
        ok: true,
        data: { batchId },
        revision: this.state.revision,
        simulationTime: this.state.world.clock.now,
      };
    }
    if (isBatch4FeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      const enabled: readonly string[] = [...w1, ...w2a];
      if (entry === undefined || !enabled.includes(entry.feature))
        return this.failure('feature-not-enabled');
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
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runW2bFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (isLeisureFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runLeisureFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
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
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runIndustryFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (isServiceFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runServiceFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }) ?? { kind: 'refused', reason: `feature-operation-not-wired:${operation}` },
        fingerprint,
      );
    }
    if (isRenqingFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runRenqingFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (isDemandCallFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runDemandCallFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }),
        fingerprint,
      );
    }
    if (isIndustryFactoryFeatureOperation(operation)) {
      const entry = FEATURE_OPERATIONS.find((candidate) => candidate.name === operation);
      if (entry === undefined || !manifestEnabledFeatures(this.manifest).includes(entry.feature))
        return this.failure('feature-not-enabled');
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runIndustryFactoryFeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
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
    // W4 (Wave 0 seam, RFC W4 §6 S10): the one W4 branch. The dispatch refuses a key the town did
    // not enable by name before reading state; the commit carries the entry's fingerprint and
    // retry semantics through `featureOutcome`, like every branch above.
    if (isW4FeatureOperation(operation))
      return this.featureOutcome(
        actorId,
        request.requestId,
        () =>
          runW4FeatureOperation(operation, {
            state: this.state,
            manifest: this.manifest,
            definition: this.townDefinition,
            actorId,
            requestId: request.requestId,
            payload,
          }) ?? { kind: 'refused', reason: `feature-operation-not-wired:${operation}` },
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
        actorId,
        requestId,
        payload,
      }) ?? { kind: 'refused', reason: `feature-operation-not-wired:${operation}` }
    );
  }
  /**
   * The light-session entry of an in-town migrant (`migrant-labor-v1`, `naturalization-v1`). A
   * migrant is not a resident: it has no turn, no tool table and no brain of its own here. Its
   * light session calls only its own side of the migrant acts (`W3_MIGRANT_SESSION_OPERATIONS`);
   * the call is journalled, fingerprinted and retried exactly like `feature.invoke`, and a
   * resident, an unknown id or any other operation is refused by name with nothing committed.
   */
  migrantInvoke(
    visitorId: string,
    request: { readonly requestId: string; readonly operation: string; readonly payload?: string },
  ): OpenToolResult {
    this.drainRecoveredBody();
    if (!validInformationId(request.requestId)) return this.failure('invalid-request-id');
    if (this.journal.isHistoricalRequest(request.requestId))
      return this.failure('historical-request-id');
    if (this.state.residents[visitorId] !== undefined) return this.failure('migrant:is-a-resident');
    const cohort = this.townDefinition.w3?.migrantLabor;
    if (cohort === undefined || migrantCandidateOf(cohort, visitorId) === undefined)
      return this.failure('migrant:unknown-visitor');
    if (!W3_MIGRANT_SESSION_OPERATIONS.includes(request.operation))
      return this.failure(`migrant:operation-not-allowed:${request.operation}`);
    const toolRequest = {
      requestId: request.requestId,
      name: 'feature.invoke',
      arguments: {
        operation: request.operation,
        ...(request.payload === undefined ? {} : { payload: request.payload }),
      },
    } as OpenToolRequest & { readonly name: string };
    const fingerprint = digest({ name: toolRequest.name, arguments: toolRequest.arguments });
    const cached = this.journal.lookup(visitorId, request.requestId);
    if (cached !== undefined)
      return cached.fingerprint === fingerprint
        ? cached.result
        : this.failure('request-id-conflict');
    return this.featureInvoke(visitorId, toolRequest);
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
      return this.failure(error instanceof Error ? error.message : 'feature-operation-failed');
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
    if (this.state.residents[actorId]?.deceased) throw new ToolRefusal('resident-deceased');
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
    error?: string,
  ) {
    if (ORIGINAL_READS.has(request.name))
      return error === undefined
        ? readingExperiences(this.state, this.history, actorId, request.name, execution.data)
        : [];
    const definition = OPEN_SOCIETY_TOOLS_BY_NAME.get(request.name);
    if (
      request.name.startsWith('world.') ||
      request.name.startsWith('messages.') ||
      (!definition?.mutates && request.name !== 'files.read')
    )
      return [];
    const data = execution.data;
    const document =
      data !== null && typeof data === 'object' && 'id' in data && 'revision' in data
        ? data
        : undefined;
    // Re-reading an unchanged document does not manufacture another experience.
    const source =
      request.name === 'files.read' && document !== undefined
        ? `document-${digest([document.id, document.revision])}`
        : toolCallRecordSource(actorId, request.requestId);
    const id = `experience-${source}-${actorId}`;
    if (this.history.has('experience', actorId, id)) return [];
    return [
      {
        id,
        ownerId: actorId,
        at: this.state.world.clock.now,
        kind: request.name.startsWith('cognition.') ? ('cognition' as const) : ('action' as const),
        summary: `${request.name} ${error === undefined ? 'succeeded' : `rejected: ${error}`}: ${JSON.stringify(data).slice(0, 8500)}`,
        sourceIds: [
          source,
          ...(error === undefined
            ? (execution.effects.communicationEvents ?? []).flatMap((event) =>
                event.type === 'GroupMessageSent' && event.message.authorId === actorId
                  ? [event.message.id]
                  : [],
              )
            : []),
        ],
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
        this.manifest.canonicalPolicyContinuation,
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
  private policies() {
    return this.policiesFor(this.state.world);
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
  private failure(error: string): OpenToolResult {
    return {
      ok: false,
      error,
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
    /** The request fingerprint an idempotent entry looks up; absent, the effects' own digest. */
    fingerprint: string = digest({ capability, effects }),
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
import { executePublicGovernanceTool } from './publicGovernanceTools';
import { appointPublicOffice, nextPublicOfficesBoundary } from '@aivilization/governance';
import {
  publicOfficesSettledEvent,
  publicOfficeNoticesDueEvents,
  publicTermsCatalogsOf,
} from '@aivilization/world';
import { nextPublicReliefBoundary, publicReliefSettledEvent } from '@aivilization/world';
import { publicOfficeAppointedEvent } from '@aivilization/world';
import { pickAppointee, recalledFrom } from './gen2/townVoice';
import { residentIdentity } from './residentIdentity';
import { nextPublicTransitBoundary, publicTransitSettledEvents } from '@aivilization/world';
import { executeTransitTool } from './transitTools';
import { TRANSIT_CANCEL_TOOLS_BY_NAME } from './transitCatalog';
import {
  nextOrderConfirmationBoundary,
  nextPublicCourtsBoundary,
  publicCourtsSettledEvent,
  residentOrdersAutoConfirmedEvent,
} from '@aivilization/world';
import { executeCourtsTool } from './courtsTools';
import { executeHistoryTool } from './townArchive';
import {
  nextOnlineSaleBoundary,
  nextOutsideMarketBoundary,
  outsideMarketSettledEvent,
} from '@aivilization/world';
import { moodSocialByAgent } from './gen2/moodSocial';
import { buildTownStatsBulletin, formatTownStatsNotice } from './gen2/townStats';
