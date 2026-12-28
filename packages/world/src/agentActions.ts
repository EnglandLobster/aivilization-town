import type { FirmOrders } from './keptStock';
import type { ShopfrontTerms } from '@aivilization/premises';
import type { EbikeTerms, WorkProficiencyTerms } from './gen2Terms';
import type { FirmRecipe } from './residentLaborModel';
import { publicHousingWorldPolicies } from './publicHousing';
import { publicEmploymentWorldPolicies } from './publicEmployment';
import { handleAgentLeavePublicJobCommand, handlePublicLabor } from './publicLabor';
import { educationAuthorityFactsEqual, assertEducationAuthorityState } from './educationAuthority';
import type {
  LaborPayPolicy,
  OccupationCatalog,
  ResidentMoodSocialInputs,
  SocialInsuranceTerms,
} from '@aivilization/society';
import type { CommandEnvelope, CoreCommandType } from '@aivilization/sim-core';
import type { OutsidePort } from '@aivilization/economy';
import type {
  EducationInvestmentPolicy,
  EducationSystemPolicy,
  MedicalTreatmentCostPolicy,
  ClinicTerms,
  RecruitmentCyclePolicy,
  ResidentialPhysiologyCapPolicy,
  ResidentialAssignmentPolicy,
  ResidentialTierUpgradePolicy,
  ResidentialUpkeepPolicy,
  SleepDeprivationHealthDecayPolicy,
  StochasticIllnessPolicy,
  TownPublicService,
  TownCalendarPolicy,
  CollectiveActionPolicy,
  ResidentMoodPolicy,
} from '@aivilization/society';
import type { TownBulletinPolicy } from './bulletin';
import type { CreditPolicy } from './credit';
import type { WorldEconomicPolicies } from './economicPolicies';
import type { SocialMattersPolicy } from './matters';
import type { WorldEvent } from './events';
import type { WorldProjection } from './projection';
import { populationEducationScores } from './policyReadViews';
import { handleAgentConsumeCommand } from './handlers/consumption';
import {
  handleAgentDepositCommand,
  handleAgentRequestLoanCommand,
  handleAgentWithdrawCommand,
} from './handlers/credit';
import {
  handleAgentCloseEnterpriseCommand,
  handleAgentFoundEnterpriseCommand,
  handleAgentFundEnterpriseCommand,
  handleAgentPayDividendCommand,
  handleAgentSetProductionLineCommand,
  handleAgentJoinEnterpriseCommand,
  handleAgentLayoffEnterpriseEmployeeCommand,
  handleAgentLeaveEnterpriseCommand,
  handleAgentSetEnterpriseJobPostingCommand,
} from './handlers/enterprise';
import {
  handleAgentApplyJobCommand,
  handleAgentGiveResourceCommand,
  handleAgentUpgradeResidentialTierCommand,
} from './handlers/economic';
import { handleAgentApplyEducationExamCommand } from './handlers/educationExam';
import { handleAgentMoveToCommand } from './handlers/movement';
import { handleAgentEatCommand, handleAgentSeeDoctorCommand } from './handlers/physiology';
import {
  handleAgentExportCommodityCommand,
  handleAgentImportCommodityCommand,
} from './handlers/externalTrade';
import { handleAdvanceSimulationTimeCommand } from './handlers/timeAdvance';
import { handleAgentChooseResidenceCommand } from './handlers/housing';
import type { ResidencePermitPort } from './residencePermit';
import {
  handleAgentOutworkCommand,
  isAgentOnOutwork,
  outworkAway,
  type OutworkTerms,
} from './outwork';
import { handleAgentOnlineTradeCommand, type OnlineTradeTerms } from './onlineTrade';
import { rejectBusyAgentCommand, rejectCommand } from './handlers/shared';
import { handleElapsedSleep, handleStopResidentRest } from './residentRest';
import { handleElapsedStudy } from './residentStudy';
import { handleResidentLabor, usesResidentLabor, withEndedEmploymentLabor } from './residentLabor';

/**
 * What takes nobody's body, and so can be done whatever they are at. A job somebody signed for
 * begins when the other side signs, be they asleep, at school or on the road.
 */
const NOT_OF_THE_BODY: ReadonlySet<string> = new Set([
  'AgentStopRest',
  'AgentStopStudy',
  'AgentStopWork',
  'AgentClaimWage',
  'AgentJoinEnterprise',
  'AgentSetEnterpriseJobPosting',
]);
/**
 * What several people signed is done when the last of them signs, whatever the others are at: their
 * word is given. The town writes the names in from the agreement (`firmDecisions.ts`).
 */
const isSignedBySeveral = (payload: unknown): boolean => {
  const { signedBy, partners } = (payload ?? {}) as {
    readonly signedBy?: unknown;
    readonly partners?: { readonly signedBy?: unknown };
  };
  const names = signedBy ?? partners?.signedBy;
  return Array.isArray(names) && names.length > 1;
};
export { handleAgentConsumeCommand } from './handlers/consumption';
export {
  handleAgentDepositCommand,
  handleAgentRequestLoanCommand,
  handleAgentWithdrawCommand,
} from './handlers/credit';
export {
  handleAgentCloseEnterpriseCommand,
  handleAgentFoundEnterpriseCommand,
  handleAgentFundEnterpriseCommand,
  handleAgentJoinEnterpriseCommand,
  handleAgentLayoffEnterpriseEmployeeCommand,
  handleAgentLeaveEnterpriseCommand,
  handleAgentSetEnterpriseJobPostingCommand,
} from './handlers/enterprise';
export {
  handleAgentApplyJobCommand,
  handleAgentGiveResourceCommand,
  handleAgentUpgradeResidentialTierCommand,
} from './handlers/economic';
export { handleAgentApplyEducationExamCommand } from './handlers/educationExam';
export {
  handleAgentMoveToCommand,
  hasOwnedEbike,
  noWay,
  placeFull,
  waysFor,
} from './handlers/movement';
export { handleAgentEatCommand, handleAgentSeeDoctorCommand } from './handlers/physiology';
export {
  handleAgentExportCommodityCommand,
  handleAgentImportCommodityCommand,
} from './handlers/externalTrade';
export { handleAdvanceSimulationTimeCommand } from './handlers/timeAdvance';
export { handleAgentChooseResidenceCommand } from './handlers/housing';

export type WorldCommandPolicies = WorldEconomicPolicies & {
  /** Social insurance rates and benefits in force (definition town rules + committed decisions). */
  readonly socialInsurance?: SocialInsuranceTerms;
  /** The town's shops to let (town data); absent: any workplace is free to use. */
  readonly shopfronts?: readonly ShopfrontTerms[];
  readonly randomSeed?: string;
  readonly satietyRecoveryByCommodity: Readonly<Record<string, number>>;
  readonly maxSatiety: number;
  readonly wageCalculator: (occupationName: string) => number;
  /**
   * firm-production-v1: the town's production table for firms (town data, like `occupations`):
   * what a firm of a trade makes from what, and how long a unit takes. Absent: work makes nothing.
   */
  readonly firmRecipes?: readonly FirmRecipe[];
  /** What each firm has signed to deliver next; absent: nothing. */
  readonly firmOrders?: FirmOrders;
  /** work-proficiency-v1 (g2): practice in a trade scales output and an unagreed wage. */
  readonly proficiency?: WorkProficiencyTerms;
  /** ebike-mobility-v1 (g2): household electric bikes on the walking road network. */
  readonly ebike?: EbikeTerms;
  /** outwork: out-of-town migrant work destinations, fares and daily wages (town data). */
  readonly outwork?: OutworkTerms;
  /** online-trade-v1: online shopping, selling and parcel station terms (town data). */
  readonly onlineTrade?: OnlineTradeTerms;
  /**
   * This town's occupations (town data, not code). Decisions that look an occupation up (public
   * employment, labor and services terms, job applications, firm-join qualification) read it
   * here and refuse with `occupation-catalog-required` when it is absent; event appliers never
   * read it. Not part of the recorded world-policy digest.
   */
  readonly occupations?: OccupationCatalog;
  /**
   * The name money is shown in (the town definition's `currencyUnit`); absent: no unit, as in
   * every town before it. Presentation only: no decision reads it, and like the catalogs it is
   * not part of the recorded world-policy digest.
   */
  readonly currencyUnit?: string;
  readonly laborPay?: LaborPayPolicy;
  readonly laborCost: {
    readonly energyCostPerHour: number;
    readonly satietyCostPerHour: number;
  };
  readonly criticalThresholds: {
    readonly energy: number;
    readonly health: number;
  };
  readonly educationInvestment?: EducationInvestmentPolicy;
  /**
   * Optional discrete education-system policy (education-system-v2). When
   * present and enabled, AgentStudy settles tuition per level (compulsory
   * levels are billed to the treasury) with the employed-study efficiency
   * penalty, and AdvanceSimulationTime settles automatic promotions inside the
   * compulsory stage. Absent or disabled keeps the legacy continuous-score
   * study semantics byte-for-byte.
   */
  readonly educationSystem?: EducationSystemPolicy;
  readonly residentialPhysiologyCaps?: ResidentialPhysiologyCapPolicy;
  /**
   * Optional regional-markets configuration. When enabled, each trade settles
   * against the AMM pool of the region the agent currently stands in, and the
   * handler gates the trade on regional co-location (an agent must be located in
   * the region whose pool it trades against). Disabled/omitted keeps the legacy
   * single-global-pool behavior byte-for-byte.
   */
  readonly sleep?: {
    readonly energyRecoveryPerSecond: number;
    readonly maxEnergy: number;
    readonly sleepRecoveryMultipliers?: Readonly<Record<number, number>>;
  };
  readonly seeDoctor?: {
    readonly healthRecoveryPerSecond: number;
    readonly maxHealth: number;
    readonly treatmentCost?: MedicalTreatmentCostPolicy;
    /** town-clinic-v1: care only at a staffed clinic, its fee into the treasury. */
    readonly clinic?: ClinicTerms;
  };
  readonly sleepDeprivation?: SleepDeprivationHealthDecayPolicy;
  readonly stochasticIllness?: StochasticIllnessPolicy;
  /**
   * Optional town-calendar policy (town-calendar-v1). When present,
   * AdvanceSimulationTime emits one TownDayPhaseChanged per crossed phase
   * start and settles the passive physiological decay (energy/satiety) per
   * agent and interval before the wellbeing block. Omitted keeps the world
   * calendar-free and decay-free, byte-for-byte identical to legacy runs.
   */
  readonly calendar?: TownCalendarPolicy;
  /**
   * Optional collective-action policy (collective-action-v1). When present,
   * AgentRaisePetition/AgentSignPetition settle petitions (aggregate →
   * threshold → town-wide event). Omitted rejects both commands and keeps
   * the world petition-free.
   */
  readonly collectiveAction?: CollectiveActionPolicy;
  /**
   * Optional town-bulletin policy (town bulletin board slice). When present,
   * AgentPostBulletin/IssueTownBulletin settle onto the authoritative board;
   * omitted rejects both commands and keeps the world bulletin-free.
   */
  readonly bulletin?: TownBulletinPolicy;
  /**
   * Optional social-matters policy (social matters slice). When present, the
   * matter lifecycle commands settle and conversation commitments escalate
   * into latent matters; omitted rejects the commands and leaves conversation
   * commitments exactly as before.
   */
  readonly socialMatters?: SocialMattersPolicy;
  readonly residentialUpkeep?: ResidentialUpkeepPolicy;
  /**
   * Optional town-bank credit policy. When present, AgentDeposit,
   * AgentWithdraw and AgentRequestLoan settle against the bank aggregate and
   * AdvanceSimulationTime settles the daily credit accrual cadence (loan
   * interest/amortized auto-collection, missed-payment defaults, deposit
   * interest) — all as supply-neutral transfers. Omitted rejects the banking
   * commands and keeps the world bank-free, byte-for-byte.
   */
  readonly credit?: CreditPolicy;
  /**
   * resident-mood-v1: private mood/stress, the efficiency multiplier applied to labour,
   * production and study, and the deterministic risk-driven illness. Omitted keeps every path
   * exactly as before.
   */
  readonly mood?: ResidentMoodPolicy;
  readonly jobApplication?: {
    readonly populationEducationScores: readonly number[];
    readonly quotaByResidentialTier: readonly number[];
    readonly recruitmentCycle?: RecruitmentCyclePolicy;
  };
  readonly residentialTierUpgrade?: ResidentialTierUpgradePolicy;
  readonly residentialAssignment?: ResidentialAssignmentPolicy;
};

export type DispatchWorldCommandInput = {
  readonly command: CommandEnvelope<CoreCommandType, unknown>;
  readonly projection: WorldProjection;
  readonly policies: WorldCommandPolicies;
  /** Cross-partition funding facts used only by authority time advancement. */
  readonly serviceQualityFundingBySettledAt?: Readonly<
    Record<number, Partial<Record<TownPublicService, number>>>
  >;
  readonly nextSequence: number;
  /** Simulation-wide population supplied only when dry-running a global housing action. */
  readonly housingPopulation?: number;
  /** resident-mood-v3: the social situation of each resident for a time advance. */
  readonly moodSocialByAgent?: Readonly<Record<string, ResidentMoodSocialInputs>>;
  /** Bodies a time advance leaves alone (a generation-2 town's dependents: no per-item body decay). */
  readonly bodyDecayExemptAgentIds?: ReadonlySet<string>;
  /** residence-permit-v1: tenancies and registered family, which the world does not keep. */
  readonly residencePermit?: ResidencePermitPort;
  readonly bedFor?: (agentId: string, locationId: string) => boolean;
  /** outside-port-v3: when present, world.import/world.export settle through the port handler. */
  readonly outsidePort?: OutsidePort;
};

/** Every world command's events. */
export function dispatchWorldCommand(input: DispatchWorldCommandInput): WorldEvent[] {
  input = {
    ...input,
    policies: publicHousingWorldPolicies(
      input.projection,
      publicEmploymentWorldPolicies(input.projection, input.policies),
    ),
  };
  assertEducationAuthorityState(input.projection);
  if (
    input.projection.educationAuthority &&
    !educationAuthorityFactsEqual(
      input.policies.educationSystem,
      input.projection.educationAuthority.institution,
    )
  )
    throw Error('education-institution-policy-mismatch');
  if (
    input.command.type.startsWith('Agent') &&
    input.command.type !== 'AgentOutwork' &&
    input.command.actorId !== undefined &&
    isAgentOnOutwork(input.projection, input.command.actorId)
  ) {
    return rejectCommand(
      input,
      input.command.type,
      outworkAway(input.projection, input.command.actorId),
    );
  }

  // Contractual enterprise roster and remote enterprise management/procurement actions are not
  // physical body activities in productive-employment towns: an employer accepting an applicant's
  // offer, setting a production line, funding/paying dividends, laying off, or ordering/shipping
  // firm stock at the port (`asEnterpriseId`) while mid-shift/in-transit/asleep must not fail
  // with busy rejection (live-run-12: 30/38 import failures & 24/26 export failures were busy).
  const commandEnterpriseId =
    typeof input.command.payload === 'object' &&
    input.command.payload !== null &&
    'asEnterpriseId' in input.command.payload &&
    typeof input.command.payload.asEnterpriseId === 'string' &&
    input.command.payload.asEnterpriseId.trim().length > 0
      ? input.command.payload.asEnterpriseId.trim()
      : undefined;
  const isExternalTrade =
    input.command.type === 'AgentImportCommodity' || input.command.type === 'AgentExportCommodity';
  // On-shift quick meal / medicine: eating or consuming already-held hand inventory during
  // `labor` happens in-place without cancelling or resetting the active shift.
  const activeActivityForActor =
    input.command.actorId === undefined
      ? undefined
      : input.projection.activityTimeByAgent[input.command.actorId];
  const isDuringLabor =
    activeActivityForActor !== undefined &&
    input.projection.clock.now < activeActivityForActor.availableAt &&
    activeActivityForActor.activity === 'labor';
  const onShiftQuickConsumption =
    isDuringLabor && (input.command.type === 'AgentEat' || input.command.type === 'AgentConsume');
  const activeLaborId =
    input.command.actorId === undefined
      ? undefined
      : input.projection.residentLabor?.process.activeByActor[input.command.actorId];
  const activeLaborSession =
    activeLaborId === undefined
      ? undefined
      : input.projection.residentLabor?.process.sessions[activeLaborId];
  const activePublicLaborId =
    input.command.actorId === undefined
      ? undefined
      : input.projection.publicLabor?.process.activeByActor[input.command.actorId];
  const targetEnterprise =
    commandEnterpriseId === undefined
      ? undefined
      : input.projection.enterprises[commandEnterpriseId];
  const isAuthorizedForTargetEnterprise =
    input.command.actorId !== undefined &&
    targetEnterprise !== undefined &&
    targetEnterprise.status === 'active' &&
    (String(targetEnterprise.ownerAgentId) === input.command.actorId ||
      (targetEnterprise.operatingPolicy?.managerIds ?? []).some(
        (id) => String(id) === input.command.actorId,
      ));
  const workingAtTargetEnterprise =
    activeLaborSession !== undefined
      ? activeLaborSession.enterpriseId === commandEnterpriseId
      : activePublicLaborId === undefined &&
        targetEnterprise !== undefined &&
        targetEnterprise.placeId !== undefined &&
        input.command.actorId !== undefined &&
        input.projection.agents[input.command.actorId]?.locationId === targetEnterprise.placeId;
  const onShiftOwnerTrade =
    isDuringLabor &&
    isExternalTrade &&
    isAuthorizedForTargetEnterprise &&
    workingAtTargetEnterprise;
  if (
    input.command.type.startsWith('Agent') &&
    !onShiftQuickConsumption &&
    !onShiftOwnerTrade &&
    !NOT_OF_THE_BODY.has(input.command.type) &&
    !isSignedBySeveral(input.command.payload)
  ) {
    const busyRejection = rejectBusyAgentCommand(input);
    if (busyRejection !== undefined) {
      return busyRejection;
    }
  }

  switch (input.command.type) {
    case 'AdvanceSimulationTime':
      return handleAdvanceSimulationTimeCommand({
        command: input.command as CommandEnvelope<'AdvanceSimulationTime', unknown>,
        projection: input.projection,
        ...(input.policies.randomSeed === undefined
          ? {}
          : { randomSeed: input.policies.randomSeed }),
        ...(input.policies.sleepDeprivation === undefined
          ? {}
          : { sleepDeprivation: input.policies.sleepDeprivation }),
        ...(input.policies.stochasticIllness === undefined
          ? {}
          : { stochasticIllness: input.policies.stochasticIllness }),
        ...(input.policies.calendar === undefined ? {} : { calendar: input.policies.calendar }),
        ...(input.policies.residentialUpkeep === undefined
          ? {}
          : { residentialUpkeep: input.policies.residentialUpkeep }),
        ...(input.policies.residentialAssignment === undefined
          ? {}
          : { residentialAssignment: input.policies.residentialAssignment }),
        ...(input.serviceQualityFundingBySettledAt === undefined
          ? {}
          : {
              serviceQualityFundingBySettledAt: input.serviceQualityFundingBySettledAt,
            }),
        ...(input.policies.mood === undefined ? {} : { mood: input.policies.mood }),
        ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
        ...(input.policies.industryFactory === undefined
          ? {}
          : { industryFactory: input.policies.industryFactory }),
        ...(input.policies.proficiency === undefined
          ? {}
          : { proficiency: input.policies.proficiency }),
        ...(input.moodSocialByAgent === undefined
          ? {}
          : { moodSocialByAgent: input.moodSocialByAgent }),
        ...(input.bodyDecayExemptAgentIds === undefined
          ? {}
          : { bodyDecayExemptAgentIds: input.bodyDecayExemptAgentIds }),
        ...(input.policies.jobApplication?.recruitmentCycle === undefined
          ? {}
          : { recruitmentCycle: input.policies.jobApplication.recruitmentCycle }),
        ...(input.policies.consumption === undefined
          ? {}
          : { consumption: input.policies.consumption }),
        ...(input.policies.externalMarket === undefined
          ? {}
          : { externalMarket: input.policies.externalMarket }),
        ...(input.policies.publicBudget === undefined
          ? {}
          : { publicBudget: input.policies.publicBudget }),
        ...(input.policies.enterprise === undefined
          ? {}
          : { enterprise: input.policies.enterprise }),
        ...(input.policies.tax === undefined ? {} : { tax: input.policies.tax }),
        ...(input.policies.credit === undefined ? {} : { credit: input.policies.credit }),
        ...(input.policies.educationSystem === undefined
          ? {}
          : { educationSystem: input.policies.educationSystem }),
        ...(input.policies.lifestyle === undefined ? {} : { lifestyle: input.policies.lifestyle }),
        nextSequence: input.nextSequence,
      });
    case 'AgentEat':
      return handleAgentEatCommand({
        command: input.command as CommandEnvelope<'AgentEat', unknown>,
        projection: input.projection,
        satietyRecoveryByCommodity: input.policies.satietyRecoveryByCommodity,
        ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
        maxSatiety: input.policies.maxSatiety,
        ...(input.policies.residentialPhysiologyCaps === undefined
          ? {}
          : { residentialPhysiologyCaps: input.policies.residentialPhysiologyCaps }),
        ...(input.policies.mood === undefined ? {} : { mood: input.policies.mood }),
        nextSequence: input.nextSequence,
      });
    case 'AgentConsume':
      if (input.policies.consumption === undefined) {
        return rejectCommand(input, 'AgentConsume', 'missing consumption policy');
      }
      return handleAgentConsumeCommand({
        command: input.command as CommandEnvelope<'AgentConsume', unknown>,
        projection: input.projection,
        policy: input.policies.consumption,
        ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
        ...(input.policies.seeDoctor === undefined
          ? {}
          : { maxHealth: input.policies.seeDoctor.maxHealth }),
        ...(input.policies.residentialPhysiologyCaps === undefined
          ? {}
          : { residentialPhysiologyCaps: input.policies.residentialPhysiologyCaps }),
        nextSequence: input.nextSequence,
      });
    case 'AgentMoveTo':
      return handleAgentMoveToCommand({
        command: input.command as CommandEnvelope<'AgentMoveTo', unknown>,
        projection: input.projection,
        ...(input.policies.ebike === undefined ? {} : { ebike: input.policies.ebike }),
        nextSequence: input.nextSequence,
      });
    case 'AgentStudy': {
      return handleElapsedStudy({
        ...input,
        command: input.command as CommandEnvelope<'AgentStudy', unknown>,
        ...(input.policies.mood === undefined ? {} : { mood: input.policies.mood }),
      });
    }
    case 'AgentStopRest':
      return handleStopResidentRest({
        ...input,
        command: input.command as CommandEnvelope<'AgentStopRest', unknown>,
      });
    case 'AgentStopStudy':
      return handleElapsedStudy({
        ...input,
        command: input.command as CommandEnvelope<'AgentStopStudy', unknown>,
      });
    case 'AgentSleep':
      if (input.policies.sleep === undefined) {
        return rejectCommand(input, 'AgentSleep', 'missing sleep policy');
      }
      return handleElapsedSleep({
        command: input.command as CommandEnvelope<'AgentSleep', unknown>,
        projection: input.projection,
        energyRecoveryPerSecond: input.policies.sleep.energyRecoveryPerSecond,
        maxEnergy: input.policies.sleep.maxEnergy,
        ...(input.policies.residentialPhysiologyCaps === undefined
          ? {}
          : { residentialPhysiologyCaps: input.policies.residentialPhysiologyCaps }),
        ...(input.policies.sleep.sleepRecoveryMultipliers === undefined
          ? {}
          : { sleepRecoveryMultipliers: input.policies.sleep.sleepRecoveryMultipliers }),
        nextSequence: input.nextSequence,
      });
    case 'AgentSeeDoctor': {
      if (input.policies.seeDoctor === undefined) {
        return rejectCommand(input, 'AgentSeeDoctor', 'missing see doctor policy');
      }
      return handleAgentSeeDoctorCommand({
        command: input.command as CommandEnvelope<'AgentSeeDoctor', unknown>,
        projection: input.projection,
        healthRecoveryPerSecond: input.policies.seeDoctor.healthRecoveryPerSecond,
        maxHealth: input.policies.seeDoctor.maxHealth,
        ...(input.policies.seeDoctor.treatmentCost === undefined
          ? {}
          : { treatmentCost: input.policies.seeDoctor.treatmentCost }),
        ...(input.policies.seeDoctor.clinic === undefined
          ? {}
          : { clinic: input.policies.seeDoctor.clinic }),
        ...(input.policies.socialInsurance === undefined
          ? {}
          : { socialInsurance: input.policies.socialInsurance }),
        ...(input.policies.residentialPhysiologyCaps === undefined
          ? {}
          : { residentialPhysiologyCaps: input.policies.residentialPhysiologyCaps }),
        ...(input.policies.mood === undefined ? {} : { mood: input.policies.mood }),
        nextSequence: input.nextSequence,
      });
    }
    case 'AgentWork':
      if (usesResidentLabor(input.projection, String(input.command.actorId), input.command.payload))
        return handleResidentLabor({
          ...input,
          command: input.command as CommandEnvelope<'AgentWork', unknown>,
        });
      return handlePublicLabor({
        ...input,
        command: input.command as CommandEnvelope<'AgentWork', unknown>,
      });
    case 'AgentStopWork': {
      const payload = input.command.payload as { id?: unknown } | null;
      if (
        input.projection.publicLabor &&
        payload &&
        typeof payload.id === 'string' &&
        input.projection.publicLabor.process.sessions[payload.id]
      )
        return handlePublicLabor({
          ...input,
          command: input.command as CommandEnvelope<'AgentStopWork', unknown>,
        });
      return handleResidentLabor({
        ...input,
        command: input.command as CommandEnvelope<'AgentStopWork', unknown>,
      });
    }
    case 'AgentClaimWage':
      return handleResidentLabor({
        ...input,
        command: input.command as CommandEnvelope<'AgentStopWork' | 'AgentClaimWage', unknown>,
      });
    case 'AgentFoundEnterprise':
      if (input.policies.enterprise === undefined) {
        return rejectCommand(input, 'AgentFoundEnterprise', 'missing enterprise policy');
      }
      return handleAgentFoundEnterpriseCommand({
        command: input.command as CommandEnvelope<'AgentFoundEnterprise', unknown>,
        projection: input.projection,
        policy: input.policies.enterprise,
        ...(input.policies.shopfronts === undefined
          ? {}
          : { shopfronts: input.policies.shopfronts }),
        nextSequence: input.nextSequence,
      });
    case 'AgentJoinEnterprise':
      if (input.policies.enterprise === undefined) {
        return rejectCommand(input, 'AgentJoinEnterprise', 'missing enterprise policy');
      }
      return handleAgentJoinEnterpriseCommand({
        command: input.command as CommandEnvelope<'AgentJoinEnterprise', unknown>,
        projection: input.projection,
        policy: input.policies.enterprise,
        ...(input.policies.occupations === undefined
          ? {}
          : { occupations: input.policies.occupations }),
        populationEducationScores:
          input.policies.jobApplication?.populationEducationScores ??
          populationEducationScores(input.projection.agents),
        ...(input.policies.educationSystem === undefined
          ? {}
          : { educationSystem: input.policies.educationSystem }),
        nextSequence: input.nextSequence,
      });
    case 'AgentFundEnterprise':
      return handleAgentFundEnterpriseCommand({
        command: input.command as CommandEnvelope<'AgentFundEnterprise', unknown>,
        projection: input.projection,
        nextSequence: input.nextSequence,
      });
    case 'AgentPayDividend':
      if (input.policies.enterprise === undefined)
        return rejectCommand(input, 'AgentPayDividend', 'missing enterprise policy');
      return handleAgentPayDividendCommand({
        command: input.command as CommandEnvelope<'AgentPayDividend', unknown>,
        projection: input.projection,
        policy: input.policies.enterprise,
        nextSequence: input.nextSequence,
        ...(input.policies.tax === undefined ? {} : { tax: input.policies.tax }),
      });
    case 'AgentSetProductionLine':
      return handleAgentSetProductionLineCommand({
        command: input.command as CommandEnvelope<'AgentSetProductionLine', unknown>,
        projection: input.projection,
        firmRecipes: input.policies.firmRecipes ?? [],
        ...(input.policies.useSpace === undefined ? {} : { useSpace: input.policies.useSpace }),
        nextSequence: input.nextSequence,
      });
    case 'AgentOutwork':
      return handleAgentOutworkCommand({
        command: input.command as CommandEnvelope<'AgentOutwork', unknown>,
        projection: input.projection,
        ...(input.policies.outwork === undefined ? {} : { terms: input.policies.outwork }),
        nextSequence: input.nextSequence,
      });
    case 'AgentOnlineTrade':
      return handleAgentOnlineTradeCommand({
        command: input.command as CommandEnvelope<'AgentOnlineTrade', unknown>,
        projection: input.projection,
        ...(input.policies.onlineTrade === undefined ? {} : { terms: input.policies.onlineTrade }),
        ...(input.outsidePort === undefined ? {} : { port: input.outsidePort }),
        nextSequence: input.nextSequence,
      });
    case 'AgentCloseEnterprise':
      return handleAgentCloseEnterpriseCommand({
        command: input.command as CommandEnvelope<'AgentCloseEnterprise', unknown>,
        projection: input.projection,
        nextSequence: input.nextSequence,
        ...(input.policies.tax === undefined ? {} : { tax: input.policies.tax }),
      });
    case 'AgentSetEnterpriseJobPosting':
      if (input.policies.enterprise === undefined) {
        return rejectCommand(input, 'AgentSetEnterpriseJobPosting', 'missing enterprise policy');
      }
      return handleAgentSetEnterpriseJobPostingCommand({
        command: input.command as CommandEnvelope<'AgentSetEnterpriseJobPosting', unknown>,
        projection: input.projection,
        policy: input.policies.enterprise,
        nextSequence: input.nextSequence,
      });
    case 'AgentLeavePublicJob':
      return handleAgentLeavePublicJobCommand({
        projection: input.projection,
        command: input.command as CommandEnvelope<'AgentLeavePublicJob', unknown>,
        nextSequence: input.nextSequence,
      });
    case 'AgentLeaveEnterprise':
      if (input.policies.enterprise === undefined) {
        return rejectCommand(input, 'AgentLeaveEnterprise', 'missing enterprise policy');
      }
      return withEndedEmploymentLabor(
        input,
        handleAgentLeaveEnterpriseCommand({
          command: input.command as CommandEnvelope<'AgentLeaveEnterprise', unknown>,
          projection: input.projection,
          policy: input.policies.enterprise,
          nextSequence: input.nextSequence,
        }),
      );
    case 'AgentLayoffEnterpriseEmployee':
      if (input.policies.enterprise === undefined) {
        return rejectCommand(input, 'AgentLayoffEnterpriseEmployee', 'missing enterprise policy');
      }
      return withEndedEmploymentLabor(
        input,
        handleAgentLayoffEnterpriseEmployeeCommand({
          command: input.command as CommandEnvelope<'AgentLayoffEnterpriseEmployee', unknown>,
          projection: input.projection,
          policy: input.policies.enterprise,
          nextSequence: input.nextSequence,
        }),
      );
    case 'AgentDeposit':
      if (input.policies.credit === undefined) {
        return rejectCommand(input, 'AgentDeposit', 'missing credit policy');
      }
      return handleAgentDepositCommand({
        command: input.command as CommandEnvelope<'AgentDeposit', unknown>,
        projection: input.projection,
        policy: input.policies.credit,
        nextSequence: input.nextSequence,
      });
    case 'AgentWithdraw':
      if (input.policies.credit === undefined) {
        return rejectCommand(input, 'AgentWithdraw', 'missing credit policy');
      }
      return handleAgentWithdrawCommand({
        command: input.command as CommandEnvelope<'AgentWithdraw', unknown>,
        projection: input.projection,
        policy: input.policies.credit,
        nextSequence: input.nextSequence,
      });
    case 'AgentRequestLoan':
      if (input.policies.credit === undefined) {
        return rejectCommand(input, 'AgentRequestLoan', 'missing credit policy');
      }
      return handleAgentRequestLoanCommand({
        command: input.command as CommandEnvelope<'AgentRequestLoan', unknown>,
        projection: input.projection,
        policy: input.policies.credit,
        nextSequence: input.nextSequence,
      });
    case 'AgentExportCommodity':
      return handleAgentExportCommodityCommand({
        command: input.command as CommandEnvelope<'AgentExportCommodity', unknown>,
        projection: input.projection,
        ...(input.outsidePort === undefined ? {} : { outsidePort: input.outsidePort }),
        nextSequence: input.nextSequence,
      });
    case 'AgentImportCommodity':
      return handleAgentImportCommodityCommand({
        command: input.command as CommandEnvelope<'AgentImportCommodity', unknown>,
        projection: input.projection,
        ...(input.outsidePort === undefined ? {} : { outsidePort: input.outsidePort }),
        nextSequence: input.nextSequence,
      });
    case 'AgentGiveResource':
      return handleAgentGiveResourceCommand({
        command: input.command as CommandEnvelope<'AgentGiveResource', unknown>,
        projection: input.projection,
        nextSequence: input.nextSequence,
      });
    case 'AgentApplyJob':
      if (input.policies.jobApplication === undefined) {
        return rejectCommand(input, 'AgentApplyJob', 'missing job application policy');
      }
      if (input.policies.occupations === undefined) {
        return rejectCommand(input, 'AgentApplyJob', 'missing occupation catalog');
      }
      return handleAgentApplyJobCommand({
        command: input.command as CommandEnvelope<'AgentApplyJob', unknown>,
        projection: input.projection,
        occupations: input.policies.occupations,
        populationEducationScores: input.policies.jobApplication.populationEducationScores,
        quotaByResidentialTier: input.policies.jobApplication.quotaByResidentialTier,
        ...(input.policies.jobApplication.recruitmentCycle === undefined
          ? {}
          : { recruitmentCycle: input.policies.jobApplication.recruitmentCycle }),
        ...(input.policies.educationSystem === undefined
          ? {}
          : { educationSystem: input.policies.educationSystem }),
        nextSequence: input.nextSequence,
      });
    case 'AgentApplyEducationExam':
      if (input.policies.educationSystem === undefined) {
        return rejectCommand(input, 'AgentApplyEducationExam', 'missing education system policy');
      }
      return handleAgentApplyEducationExamCommand({
        command: input.command as CommandEnvelope<'AgentApplyEducationExam', unknown>,
        projection: input.projection,
        policy: input.policies.educationSystem,
        nextSequence: input.nextSequence,
      });
    case 'AgentUpgradeResidentialTier':
      if (input.policies.residentialTierUpgrade === undefined) {
        return rejectCommand(
          input,
          'AgentUpgradeResidentialTier',
          'missing residential tier upgrade policy',
        );
      }
      return handleAgentUpgradeResidentialTierCommand({
        command: input.command as CommandEnvelope<'AgentUpgradeResidentialTier', unknown>,
        projection: input.projection,
        policy: input.policies.residentialTierUpgrade,
        nextSequence: input.nextSequence,
      });
    case 'AgentChooseResidence':
      if (input.policies.residentialAssignment === undefined) {
        return rejectCommand(
          input,
          'AgentChooseResidence',
          'missing residential assignment policy',
        );
      }
      return handleAgentChooseResidenceCommand({
        command: input.command as CommandEnvelope<'AgentChooseResidence', unknown>,
        projection: input.projection,
        policy: input.policies.residentialAssignment,
        nextSequence: input.nextSequence,
        ...(input.residencePermit === undefined ? {} : { residencePermit: input.residencePermit }),
        ...(input.bedFor === undefined ? {} : { bedFor: input.bedFor }),
      });
    default:
      throw new Error(`unsupported world command ${input.command.type}`);
  }
}
