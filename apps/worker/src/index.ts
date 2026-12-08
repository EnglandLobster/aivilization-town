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
/**
 * The `vitality-v1` analysis is published by `@aivilization/observability`. It is re-exported here
 * for the operator CLI, which may import only this app; the read side's own modules import the
 * published package directly.
 */
export {
  computeVitalityComparison,
  computeVitalityReport,
  VITALITY_INDICATOR_IDS,
  VITALITY_REPORT_VERSION,
  vitalityComparisonDigest,
  vitalityReportDigest,
  type VitalityBrainLedgerView,
  type VitalityComparisonReport,
  type VitalityComponent,
  type VitalityEmploymentPoint,
  type VitalityEmploymentSector,
  type VitalityEvidenceGrade,
  type VitalityIndicator,
  type VitalityIndicatorId,
  type VitalityInput,
  type VitalityMeasurement,
  type VitalityReport,
  type VitalityResidentDriven,
  type VitalitySource,
  type VitalityWealthPoint,
} from '@aivilization/observability';
/**
 * The read-side adapter surface (observation context): only HTTP adapters may consume it. It is
 * re-exported through the package barrel rather than a subpath so that the adapter needs no new
 * workspace edge; write-side code must not import it (AGENTS.md §2.4, §3 observation context).
 * The observer routes in `apps/residents` are its only consumer; no write-side module imports
 * `createTownObserver`, and the read side itself imports only published contracts and pure appliers.
 */
// eslint-disable-next-line no-restricted-imports -- The package's one public adapter seam (see above).
export * from './openSociety/observation/live';
export {
  capabilityFunctionName,
  residentCapabilityRoute,
  RESIDENT_CLI_VERSION,
  RESIDENT_SKILL_VERSION,
} from './openSociety/capabilityRoutes';
export * from './openSociety/manifest';
export * from './openSociety/runProfile';
export { TOWN_BODY_TERMS } from './openSociety/townBodyTerms';
export { TOWN_LIFE_TERMS } from './openSociety/townLifeTerms';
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
export * from './openSociety/runtime';
export * from './openSociety/townReference';
export * from './openSociety/roundSchedule';
export * from './openSociety/societyMetrics';
export { createEconomicCompositionPayload } from './marketMetrics';
export * from './openSociety/commandGrammar';
export {
  forEachCommittedRecord,
  recoverOpenSocietyJournal,
  verifyOpenSocietyJournal,
} from './openSociety/journal';
export type { JournalVerificationReport, OpenSocietyJournalStorage } from './openSociety/journal';
export {
  latestVersions,
  type HistoryReader,
  type HistoryStream,
} from './openSociety/residentHistory';
export type { JournalRecoveryReport } from './openSociety/journalRecovery';
export { townDefinitionOf, verifiedTownDefinition } from './openSociety/townDefinition';
/** The town-definition seam interfaces found, verify and export towns through. */
export { TOWN_DEFINITION_V0 } from '@aivilization/content';
export {
  assertTownDefinition,
  auditTownDefinition,
  formatDefinitionAuditReport,
  DEFINITION_AUDIT_VERSION,
  townDefinitionDigest,
  townDefinitionReference,
  type DefinitionAuditFinding,
  type DefinitionAuditInput,
  type DefinitionAuditReport,
  type DefinitionAuditSeverity,
  type TownDefinition,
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
