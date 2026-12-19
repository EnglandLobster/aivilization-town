import type { AgentRuntimeModuleStatus } from '@aivilization/agent-runtime';
import type { CommodityConfig } from '@aivilization/economy';

export * from './commandDispatch';
export * from './actionSynthesisPolicy';
export * from './ambientObservationMemory';
export * from './bulletinBoard';
export * from './autonomousLifeCourse';
export * from './agentStateSummary';
export * from './aivilizationWorldPolicies';
export * from './openSociety/types';
export * from './openSociety/catalog';
export { residentActivityStage, type ActivityStageView } from './openSociety/body/activityStage';
export {
  capabilityFunctionName,
  residentCapabilityRoute,
  RESIDENT_CLI_VERSION,
  RESIDENT_SKILL_VERSION,
  RESIDENT_SKILL_VERSION_BALANCE_OF_PAYMENTS,
} from './openSociety/capabilityRoutes';
export * from './openSociety/manifest';
export * from './openSociety/runProfile';
export {
  APPEAL_USAGE_TEXT,
  COURT_REMEDY_SHAPES,
  courtFactsFor,
  type CourtCaseHint,
  type CourtFacts,
  type CourtFileOption,
} from './openSociety/agreements/agreementViews';
export { TOWN_BODY_TERMS } from './openSociety/townBodyTerms';
export {
  TOWN_APPOINTMENTS,
  TOWN_LIFE_TERMS,
  TOWN_REPLY_WAKE,
  TOWN_SOCIAL_NEED,
} from './openSociety/townLifeTerms';
export * from './openSociety/commitDelivery';
export {
  BALANCE_OF_PAYMENTS_POLICY,
  BALANCE_OF_PAYMENTS_VERSION,
  applyCommittedWorldEvent,
  balanceOfPaymentsReportOf,
  committedWorldEventFlows,
  initialBalanceOfPayments,
} from './openSociety/boundary';
export type {
  BalanceOfPaymentsPolicy,
  BalanceOfPaymentsState,
  BalanceOfPaymentsView,
} from './openSociety/boundary';
export { balanceOfPaymentsOfTown, replayBalanceOfPayments } from './openSociety/boundary/offline';
export {
  OUTSIDE_PORT_V3_POLICY,
  OUTSIDE_PORT_V3_POLICY_VERSION,
  applyPortTradeToMonthlyImports,
  assertOutsidePortV3Policy,
  importMonthIndex,
  importMonthKey,
  initialMonthlyImports,
  monthlyImportPeriod,
  queryMonthlyImports,
} from './openSociety/boundary/outsidePortV3';
export type {
  MonthlyImportLine,
  MonthlyImportPeriod,
  MonthlyImportTable,
  OutsidePortV3Policy,
} from './openSociety/boundary/outsidePortV3';
export * from './openSociety/runtime';
export { buildOpenResidentContext, buildAssociativeRecallContext } from './openSociety/context';
export * from './openSociety/lifeSpine';
export { resolvePlaceWritten, placesMeant } from './openSociety/body/bodyIntent';
export type { WrittenPlaceMatch, PlaceResident } from './openSociety/body/bodyIntent';
export { readCents, readQuantity, readTime, yuanText } from './openSociety/units/humanUnits';
export { handleOf, resolveHandle } from './openSociety/affordances/affordances';
export * from './openSociety/counterfactual/intervention';
export {
  enabledFeatureOperations,
  manifestEnabledFeatures,
} from './openSociety/featureCommandTool';
export { FEATURE_GROUPS, featureGateOf, featureGroupOf } from './openSociety/featureGroups';
export { socialWakeReport, wakeReasonCategory } from './openSociety/interrupts/socialWakeReport';
export type { FeatureGroup, FeatureGate, RoleKind } from './openSociety/featureGroups';
export {
  RESIDENT_STANDING_VERSION,
  STANDING_HEADER_ROLES,
  residentStanding,
  residentRoles,
  type ResidentStanding,
  type StandingRole,
} from './openSociety/standing/residentStanding';
export * from './openSociety/townReference';
export * from './openSociety/roundSchedule';
// What each brain tier reads (prompt policy), re-exported by the wake seam (attention.ts).
export {
  BRAIN_PROMPT_POLICIES,
  promptPolicyForAssignment,
  type BrainPromptPolicy,
} from './openSociety/attention';
export * from './openSociety/societyMetrics';
export { createEconomicCompositionPayload } from './marketMetrics';
export * from './openSociety/commandGrammar';
export {
  OpenSocietyJournal,
  forEachCommittedRecord,
  recoverOpenSocietyJournal,
  verifyOpenSocietyJournal,
  stableJson,
  digest,
} from './openSociety/journal';
export type { JournalVerificationReport, OpenSocietyJournalStorage } from './openSociety/journal';
export { readWriterLock, writerLockHolderAlive } from './openSociety/writerLock';
export {
  ResidentHistory,
  commitHistory,
  latestVersions,
  type HistoryReader,
  type HistoryStream,
} from './openSociety/residentHistory';
export { snapshotJson } from './openSociety/journalStorage';
export {
  applyOpenSocietyCommit,
  initialOpenSocietyState,
  normalizeOpenSocietyState,
} from './openSociety/state';
export {
  LEDGER_VERSION,
  emptyLedgerState,
  foldLedgerWorldEvents,
  ledgerAccountsOf,
  ledgerGoodsEntries,
  ledgerGoodsViewsFor,
  ledgerMoneyEntries,
  ledgerMoneyEntriesByPurpose,
  ledgerMoneyViewsFor,
  normalizeLedgerState,
} from './openSociety/ledger/ledger';
export {
  PEER_FACT_CHANNELS,
  PEER_FACT_LEDGER_VERSION,
  buildPeerFactLedger,
  collectPeerFacts,
  isCreditObligation,
} from './openSociety/ledger/peerFactLedger';
export type {
  CollectedPeerFact,
  PeerFact,
  PeerFactChannel,
  PeerFactLedger,
  PeerFactLedgerOptions,
  PeerFactSummary,
} from './openSociety/ledger/peerFactLedger';
export {
  AUTHORIZED_FACT_PROJECTION_VERSION,
  NECESSARY_FACTS_VERSION,
  authorizedFactRef,
  permissionScopeKey,
} from './openSociety/ledger/authorizedFactTypes';
export type {
  AuthorizedFact,
  AuthorizedFactChannel,
  AuthorizedFactDetail,
  AuthorizedFactProjection,
  AuthorizedFactProjectionOptions,
  AuthorizedFactRole,
  AuthorizedFactSource,
  AuthorizedFactsPresentation,
  AuthorizedFactsPresentationLimits,
  FactPermissionScope,
  NecessaryDecisionType,
  NecessaryFactCategory,
  NecessaryFactItem,
  NecessaryFactsInput,
  NecessaryFactsResult,
  SupplementalFactChannel,
} from './openSociety/ledger/authorizedFactTypes';
export {
  applyAuthorizedFactsPresentation,
  buildAuthorizedFactProjection,
  dayLengthOfManifest,
  isPermissionScopeAllowed,
  lookupAuthorizedFactDetail,
} from './openSociety/ledger/authorizedFacts';
export { queryNecessaryFacts } from './openSociety/ledger/necessaryFacts';
export {
  checkHighRiskAction,
  classifyHighRiskRequest,
  largePaymentThreshold,
} from './openSociety/ledger/highRiskAction';
export {
  loadReadOnlyOpenSocietyState,
  queryAuthorizedFactDetailReadOnly,
  queryAuthorizedFactsReadOnly,
  queryNecessaryFactsReadOnly,
} from './openSociety/ledger/readOnlyAuthorizedFacts';
export type {
  ReadOnlyAuthorizedFactDetailQuery,
  ReadOnlyAuthorizedFactsQuery,
  ReadOnlyNecessaryFactsQuery,
  ReadOnlyStateAtCommit,
  ReadOnlyStateQuery,
} from './openSociety/ledger/readOnlyAuthorizedFacts';
export type { JournalRecoveryReport } from './openSociety/journalRecovery';
export { townDefinitionOf, verifiedTownDefinition } from './openSociety/townDefinition';
/** The town-definition seam interfaces found, verify and export towns through. */
export { TOWN_DEFINITION_V0 } from '@aivilization/content';
export {
  assertTownDefinition,
  auditTownDefinition,
  auditTownDefinitionV2,
  formatDefinitionAuditReport,
  formatDefinitionAuditV2Report,
  DEFINITION_AUDIT_VERSION,
  DEFINITION_AUDIT_V2_REPORT_VERSION,
  townDefinitionDigest,
  townDefinitionReference,
  type DefinitionAuditFinding,
  type DefinitionAuditInput,
  type DefinitionAuditReport,
  type DefinitionAuditSeverity,
  type DefinitionAuditV2Input,
  type DefinitionAuditV2Report,
  type DefinitionAuditV2ReportFinding,
  type DefinitionAuditGate,
  type TownDefinition,
  type W1Terms,
} from '@aivilization/world';
export * from './experimentalFeatures';
export * from './agentScheduling';
export * from './agentCycleRunner';
export * from './canonicalActivePlanTick';
export * from './canonicalAgentProvider';
export * from './canonicalDomainRuntimes';
export * from './canonicalLocalRepair';
export * from './canonicalMemoryConsolidation';
export * from './canonicalWorkerRuntimeResolver';
export * from './commandStreamConsumer';
export * from './conflictPlanning';
export * from './domainRuntimeRegistry';
export * from './dailyRoutineSchedule';
export * from './economicRuntime';
export * from './educationOpportunityCost';
export * from './enterprisePlanning';
export * from './experimentValidationRunner';
export * from './externalTradePlanning';
export * from './localRuntimeStorage';
export * from './localCommandDrain';
export * from './localExperimentValidationSchedule';
export * from './localSimulationRuntimeRecovery';
export * from './localSimulationRuntimeResolvedRunManifest';
export * from './localRuntimeStep';
export * from './localRuntimeLoop';
export * from './localSimulationLifecycle';
export * from './localSimulationBackend';
export * from './localSimulationBackendRegistry';
export * from './localSimulationRuntimeHost';
export * from './localSimulationSocietyDirectory';
export * from './localSimulationSocietyProjection';
export * from './localSimulationSocialInteraction';
export * from './simulationWideAuthority';
export * from './localSimulationRuntimeManifest';
export * from './localSimulationRuntimeOperationTrace';
export * from './localSimulationRuntimeRunQueue';
export * from './localSimulationRuntimeRunQueueApi';
export * from './localSimulationRuntimeRecoveryApi';
export * from './localSimulationRuntimeRunQueueWorkerApi';
export * from './localSimulationRuntimeRunQueueWorkerHost';
export * from './localSimulationRuntimeScheduler';
export * from './localSimulationRuntimeSchedulerApi';
export * from './localSimulationRuntimeRunSession';
export * from './localSimulationRuntimeSupervisor';
export * from './memoryWorldDecisionContext';
export * from './localSimulationRuntimeSupervisorApi';
export * from './localScenarioBootstrap';
export * from './marketObservationRecording';
export * from './paperAgentTrajectoryAnalysis';
export * from './paperMatureMarketDataset';
export * from './paperMarketCollection';
export * from './paperMarketAnalysis';
export * from './paperPlannerAblationExperiment';
export * from './marketMetrics';
export * from './memoryConsolidation';
export * from './memoryContextSelection';
export * from './objectiveLifecycle';
export * from './objectiveRenewal';
export * from './planningSessionPublication';
export * from './objectiveReplanning';
export * from './projectionHydration';
export * from './scenarioProfileSeeding';
export * from './scenarioProjection';
export * from './scenarioPopulation';
export * from './socialPlanning';
export * from './socialMatterPlanning';
export * from './socialObservationIntentions';
export * from './steering';
export * from './strategicPlanRenewal';
export * from './tickRunner';
export * from './wagePolicy';
export * from './worldCommandPolicySource';
export * from './worldDecisionContext';

export type WorkerBootContract = {
  readonly agentRuntime: AgentRuntimeModuleStatus;
  readonly commodityCount: number;
  readonly commoditySample?: CommodityConfig;
};

export * from './canonicalSocietyBarrier';

export * from './canonicalWorldComposition';

export * from './canonicalPolicyContinuation';

export * from './canonicalMemoryContinuation';

export * from './canonicalCognitiveDocuments';
export * from './canonicalSocietyCandidate';

export * from './canonicalRequestHistory';
export * from './openSociety/residentIdentity';
export * from './openSociety/residentTurns';

export {
  w2aCountyFixture,
  W2A_COUNTY_FIXTURE_VERSION,
  W2A_DEFINITION_NAME_TABLES,
} from './openSociety/goldenTown/w2aCountyFixture';
export {
  w2bCountyFixture,
  W2B_COUNTY_FIXTURE_VERSION,
  W2B_DEFINITION_NAME_TABLES,
  type W2bCountyFixture,
} from './openSociety/goldenTown/w2bCountyFixture';
export {
  w3CountyFixture,
  W3_COUNTY_FIXTURE_VERSION,
  W3_DEFINITION_NAME_TABLES,
  type W3CountyFixture,
} from './openSociety/goldenTown/w3CountyFixture';
export {
  w4MetroFixture,
  W4_METRO_FIXTURE_VERSION,
  W4_DEFINITION_NAME_TABLES,
  type W4MetroFixture,
} from './openSociety/goldenTown/w4MetroFixture';
export * from './openSociety/attributeSpaceV1';
export {
  W1_FEATURE_REGISTRY,
  W1_FEATURE_KEYS,
  w1Feature,
  type W1FeatureKey,
  type W1FeatureRegistration,
} from './openSociety/w1FeatureRegistry';
export {
  FEATURE_REGISTRY,
  W2A_FEATURE_KEYS,
  W2A_FEATURE_REGISTRY,
  W2B_FEATURE_KEYS,
  W2B_FEATURE_REGISTRY,
  assertFeatureRegistry,
  enabledFeatures,
  featureRegistration,
  type FeatureRegistration,
  type W2aFeatureKey,
  type W2bFeatureKey,
  W4_FEATURE_KEYS,
  W4_FEATURE_REGISTRY,
  type W4FeatureKey,
  W5_FEATURE_KEYS,
  W5_FEATURE_REGISTRY,
  W5_FEATURE_BLOCKS,
  type W5FeatureKey,
  INDUSTRY_FEATURE_KEYS,
  INDUSTRY_FEATURE_REGISTRY,
  type IndustryFeatureKey,
} from './openSociety/featureRegistry';
// W5 Wave 0 (RFC W5 §6 S8, S12, S16): selection, the golden federation and the coordinator.
export { enabledW5FeaturesOf } from './openSociety/w5FeatureSelection';
export { enabledG2FeaturesOf, g2Enabled } from './openSociety/g2FeatureSelection';
export { residentMoneyView } from './openSociety/units/residentMoney';
export { enabledIndustryFeaturesOfDefinition } from './openSociety/industryFeatureSelection';
export {
  civFederationFixture,
  CIV_FEDERATION_FIXTURE_VERSION,
  type CivFederationFixture,
} from './openSociety/goldenTown/civFederationFixture';
export * from './civilization/index';
export {
  W2B_STATE_FAMILIES,
  applyW2bStateEvent,
  registerW2bStateApplier,
  registeredW2bStateFamilies,
  type OpenSocietyW2bState,
  type W2bFamilyState,
  type W2bStateEventApplier,
} from './openSociety/w2bStateAppliers';
export type { ResidentSelfContextFragment } from './openSociety/contextDelivery';
export {
  ageDaysOf,
  capacityRefusal,
  hasMindToWake,
  legalCapacityOf,
  lightMindOf,
} from './openSociety/lifeCourseV2/legalCapacity';
export { householdVoting, officeRefusal } from './openSociety/gen2/townVoice';
export {
  careForWard,
  guardianOfWard,
  visiblyHungry,
  wardsWithoutMind,
} from './openSociety/household/wardCare';
