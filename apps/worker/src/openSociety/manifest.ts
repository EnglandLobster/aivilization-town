import {
  resolveCanonicalPolicyContinuation,
  type CanonicalPolicyContinuation,
} from '../canonicalPolicyContinuation';
import type { HouseholdRegistryState } from './household/householdTypes';
import { openingHouseholdRegistry } from './household/openingHouseholds';
import {
  createStreetFootfallState,
  enablePhysicalHousingRestEvent,
  TOWN_ROAD_NETWORK_VERSION,
  WORLD_REJECTED_ACTION_RING_VERSION,
} from '@aivilization/world';
import {
  createPublicTransitState,
  OPEN_LABOR_VERSION,
  PHYSICAL_HOUSING_REST_POLICY,
  PUBLIC_TRANSIT_RIDE_CANCEL_VERSION,
  publicTransitPolicy,
} from '@aivilization/society';
import { enablePremisesPrincipalsEvent } from '@aivilization/world';
import { enableResourcePrincipalsEvent } from '@aivilization/world';
import { enableHousingOccupancyEvent } from '@aivilization/world';
import { publicHousingWorldPolicies, enablePublicHousingEvent } from '@aivilization/world';
import { enableHousingChoiceEvent, enableResidentImmigrationEvent } from '@aivilization/world';
import {
  enableOpenLaborEvent,
  enablePublicEmploymentEvent,
  openLaborWorldPolicies,
  publicEmploymentWorldPolicies,
} from '@aivilization/world';
import { ENTERPRISE_CONTROL_VERSION } from '@aivilization/enterprise';
import {
  enablePublicLaborEvent,
  requireGoodsCatalog,
  requireOccupationCatalog,
} from '@aivilization/world';
import {
  enableResidentExtractionEvent,
  enableResidentMaterialGrowthEvent,
  enableResidentSkilledWorkEvent,
  enableResidentProductsEvent,
  enableResidentStudyEvent,
  enableResidentLaborEvent,
  enableProductiveEmploymentEvent,
  enableEducationAuthorityEvent,
  assertEducationAuthorityState,
} from '@aivilization/world';
import { seedOpenMaterialSources, EXTRACTION_SEED_VERSION } from './extractionPolicy';

import {
  emptyResidentRestState,
  ELAPSED_STUDY_POLICY,
  PUBLIC_LABOR_POLICY,
  RESIDENT_LABOR_POLICY,
  RESIDENT_REST_POLICY,
} from '@aivilization/society';
import {
  assertResidentRestTimeCompatibility,
  applyWorldEvent,
  initialStandingCropsState,
  writeStandingCrops,
} from '@aivilization/world';
import { seedOpenPremises, CONSTRUCTION_SITE_SEED_VERSION } from './premisesPolicy';
import {
  PREMISES_POLICY_VERSION,
  PUBLIC_LAND_USE_POLICY,
  PREMISES_FACILITY_USE_POLICY,
  PREMISES_OPEN_RESIDENCE_POLICY,
  TOWN_FACILITIES_POLICY,
} from '@aivilization/premises';
import {
  createResidentProductsPolicy,
  RESIDENT_PRODUCTS_VERSION,
  emptyMaterialsState,
  MATERIAL_EXPERTISE_POLICY,
  MATERIAL_REGROWTH_POLICY,
  SKILLED_WORK_POLICY,
} from '@aivilization/materials';
import { materialsPolicyOf } from './materialPolicy';
import { interruptFilterPolicyForTown } from './interrupts/interruptFilter';
import { foundW3CityWorldSlices } from './city/founding';
import { foundOpeningTitles } from './housing/openingTenure';
import { industryCatalogFreezeOf } from '@aivilization/world';
import { foundW4WorldSlices } from './w4Founding';
import { foundOpeningPractice } from './workProficiency';
import { foundOpeningEquipment } from './equipment';
import { brainTierPolicyOf } from './brainTier/policy';
import { scaleEnginePolicyOf } from './scaleEngine/policy';
import { foundW2bWorldSlices } from './w2bFounding';
import { foundW2aWorldSlices } from './w2aWorldFounding';
import { foundFederationWorldSlice } from './federation/founding';
import { foundMigrationWorldSlice } from './migration/founding';
import { W2B_INFORMATION_CLAUSE_KEYS } from '@aivilization/world';

function enabledW1FeaturesOfDefinition(definition: TownDefinition | undefined): readonly string[] {
  const w1 = definition?.w1;
  if (w1 === undefined) return [];
  const keys: string[] = [];
  keys.push(
    'production-process-v2',
    'premises-capacity-v2',
    'land-tenure-v1',
    'outside-port-v3',
    'sector-tax-v1',
  );
  if (w1.openingBalanceSheet !== undefined) keys.push('enterprise-pnl-v1', 'household-ledger-v1');
  return keys;
}

function enabledW2aFeaturesOfDefinition(definition: TownDefinition | undefined): readonly string[] {
  const w2 = definition?.w2;
  if (w2 === undefined) return [];
  return [
    'charter-kernel-v1',
    'built-stock-v1',
    'life-course-v2',
    'partnership-v1',
    'visitors-v1',
    'utility-network-v1',
    'waste-stock-v1',
    'environment-field-v1',
    'sector-tax-v2',
    'interrupt-filter-v1',
  ];
}

function enabledW2bFeaturesOfDefinition(definition: TownDefinition | undefined): readonly string[] {
  const w2b = definition?.w2b;
  if (w2b === undefined) return [];
  const keys: string[] = [];
  if (w2b.statistics !== undefined) keys.push('public-statistics-v1');
  if (w2b.hazard !== undefined) keys.push('hazard-physics-v1');
  if (w2b.loss !== undefined) keys.push('loss-facts-v1');
  if (w2b.insurance !== undefined) keys.push('outside-insurance-v1');
  if (w2b.knowledgeTransfer !== undefined) keys.push('knowledge-transfer-v1');
  if (w2b.regeneratingStock !== undefined && w2b.naturalStock !== undefined)
    keys.push('regenerating-stock-v1');
  if (w2b.meteredAccess !== undefined) keys.push('metered-access-v1');
  for (const key of W2B_INFORMATION_CLAUSE_KEYS)
    if (w2b.information?.[key] !== undefined) keys.push(key);
  if (w2b.commerce?.customVenue !== undefined) keys.push('custom-venue-v1');
  if (w2b.commerce?.bundles !== undefined) keys.push('bundles-v1');
  return keys;
}

function enabledW3FeaturesOfDefinition(definition: TownDefinition | undefined): readonly string[] {
  const w3 = definition?.w3;
  if (w3 === undefined) return [];
  const keys: string[] = [];
  if (w3.custody !== undefined) keys.push('court-custody-v1');
  if (w3.insolvency !== undefined) keys.push('insolvency-procedure-v2');
  if (w3.claims !== undefined) keys.push('transferable-claims-v1');
  if (w3.permits !== undefined) keys.push('development-permit-v1');
  if (w3.property !== undefined) keys.push('property-transfer-v1');
  if (w3.districts !== undefined) keys.push('functional-districts-v1');
  if (w3.transit !== undefined) keys.push('cross-district-transit-v1');
  if (w3.diffusion !== undefined) keys.push('field-diffusion-v1');
  if (w3.carriage !== undefined) keys.push('private-carriage-v1');
  if (w3.migrantLabor !== undefined) keys.push('migrant-labor-v1');
  if (w3.naturalization !== undefined) keys.push('naturalization-v1');
  if (Object.keys(w3).length > 0) keys.push('live-cadences-v1');
  return keys;
}

function enabledW4FeaturesOfDefinition(definition: TownDefinition | undefined): readonly string[] {
  const w4 = definition?.w4;
  if (w4 === undefined) return [];
  const keys: string[] = [];
  if (w4.banking !== undefined)
    keys.push(
      'local-commercial-bank-v1',
      'bank-liquidity-v1',
      'deposit-insurance-v1',
      'bank-resolution-v1',
    );
  if (w4.metro !== undefined)
    keys.push(
      'tax-collection-v1',
      'tiered-public-services-v1',
      'multi-branch-enterprise-v1',
      'district-administration-v1',
    );
  if (w4.brain !== undefined) keys.push('heterogeneous-brain-v1', 'scale-engine-v2');
  return keys;
}

function enabledW5FeaturesOf(input: {
  readonly definition?: Pick<TownDefinition, 'civ'>;
  readonly policy?: {
    readonly bankDistribution?: unknown;
    readonly scaleEngine?: unknown;
    readonly body?: { readonly inputTolerance?: unknown } | object | undefined;
  };
}): readonly string[] {
  const keys: string[] = [];
  const civ = input.definition?.civ;
  if (civ?.trade?.federation !== undefined) keys.push('civilization-federation-v1');
  if (civ?.trade?.trade !== undefined) keys.push('inter-town-trade-v2');
  if (civ?.migration?.migration !== undefined) keys.push('inter-town-migration-v1');
  if (civ?.migration?.gazette !== undefined) keys.push('town-gazette-v1');
  if (input.policy?.bankDistribution !== undefined) keys.push('bank-capital-distribution-v1');
  if (input.policy?.scaleEngine !== undefined) keys.push('scale-engine-v3');
  if (
    input.policy?.body !== undefined &&
    'inputTolerance' in input.policy.body &&
    input.policy.body.inputTolerance !== undefined
  )
    keys.push('body-input-v2');
  return keys;
}

function foundCivWorldSlices(
  world: WorldProjection,
  definition: TownDefinition,
  enabled: readonly string[],
): WorldProjection {
  if (!enabled.includes('civilization-federation-v1')) return world;
  return foundMigrationWorldSlice(
    foundFederationWorldSlice(world, definition, enabled),
    definition,
    enabled,
  );
}

function enabledG2FeaturesOf(definition: TownDefinition | undefined): readonly string[] {
  const gen2 = definition?.gen2;
  if (gen2 === undefined) return [];
  const keys: string[] = [];
  if (gen2.agreements !== undefined) keys.push('agreements-v1');
  if (gen2.recurringPayments !== undefined) keys.push('recurring-payments-v1');
  if (gen2.marketCalendar !== undefined) keys.push('market-calendar-v1');
  if (gen2.townRules !== undefined) keys.push('town-rules-v1');
  if (gen2.habits !== undefined) keys.push('habit-v3');
  if (gen2.overhearing !== undefined) keys.push('overhearing-v1');
  if (gen2.stakesFeed !== undefined) keys.push('stakes-feed-v1');
  if (gen2.opening !== undefined) keys.push('opening-circumstances-v1');
  if (gen2.stakes !== undefined) keys.push('stakes-v1');
  if (gen2.mood !== undefined) keys.push('resident-mood-v3');
  if (gen2.childhood !== undefined) keys.push('childhood-v1');
  if (gen2.aging !== undefined) keys.push('life-course-aging-v2');
  if (gen2.memory !== undefined) keys.push('resident-memory-v2');
  if (gen2.experienceGraph !== undefined) keys.push('resident-experience-graph');
  if (gen2.spontaneousRecall !== undefined) keys.push('resident-spontaneous-recall');
  if (gen2.perception !== undefined) keys.push('resident-perception-v1');
  if (gen2.scheduling !== undefined) keys.push('wake-window-v1', 'life-scheduler-v1');
  if (gen2.temperament !== undefined) keys.push('resident-temperament-v1');
  if (gen2.intentions !== undefined) keys.push('resident-intentions-v1');
  if (gen2.governance !== undefined) keys.push('town-voice-v1');
  if (gen2.activities !== undefined) keys.push('gathering-v1');
  keys.push('human-units-v1');
  return keys;
}

function enabledIndustryFeaturesOfDefinition(
  definition: TownDefinition | undefined,
): readonly string[] {
  const ind = definition?.industry;
  if (ind === undefined) return [];
  return [
    'use-space-v1',
    'transformation-laws-v1',
    'product-registry-v1',
    'factory-lines-v1',
    'demand-calls-v1',
    'service-orders-v1',
  ];
}
import { countyG2FoundingSeed } from './countyG2Founding';
import {
  RESIDENT_CLI_VERSION,
  RESIDENT_SKILL_VERSION,
  RESIDENT_SKILL_VERSION_BALANCE_OF_PAYMENTS,
} from './capabilityRoutes';
import { BALANCE_OF_PAYMENTS_POLICY, assertBalanceOfPaymentsPolicy } from './boundary/policy';
import type { BALANCE_OF_PAYMENTS_VERSION, BalanceOfPaymentsPolicy } from './boundary/policy';
import { SOCIETY_RULEBOOK_VERSION } from './ruleDefinitions';
import { RESOURCE_CONTROL_POLICY } from '@aivilization/authority';
import {
  PROGRAM_CONDITIONS_POLICY,
  PROGRAM_ACTIONS_POLICY,
  ENTERPRISE_PROGRAM_ACTIONS_POLICY,
} from '@aivilization/collaboration';
import {
  COMMON_ACCOUNTS_POLICY,
  emptyCommonAccountsState,
  INVENTORY_REQUEST_PRECISION,
  MONEY_UNIT,
  roundCents,
} from '@aivilization/economy';
import { COLLECTIVES_POLICY } from '@aivilization/collaboration';
import {
  RESIDENT_IMMIGRATION_VERSION,
  RESIDENT_RHYTHM_POLICY,
  type ResidentImmigrationPolicy,
  type ResidentRhythmPolicy,
} from '@aivilization/society';
import { applyResidentRhythm, applyResidentVitality } from './rhythmPolicy';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  emptyCommerceState,
} from '@aivilization/commerce';
import { COLLABORATION_POLICY } from '@aivilization/collaboration';
import { SOCIETY_KERNEL_POLICY, societyKernelPolicy } from './kernelPolicy';
import { CITY_CHANNELS_VERSION, V0_RESIDENT_POPULATION } from '@aivilization/content';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  assertTownDefinition,
  DEFAULT_TOWN_MAX_RESIDENTS,
  foundingAccounts,
  foundingMarketPools,
  foundTownLayout,
  minimumTownSettlements,
  newcomerGenerator,
  RESIDENT_INITIALIZATION_VERSION,
  townDefinitionReference,
  townMaxResidents,
} from '@aivilization/world';
import { processedGoods } from '@aivilization/economy';
import {
  EXPLICIT_RESIDENTS_VERSION,
  foundingResidents,
  foundingWorld,
  generatedArrivals,
} from './townFounding';
import {
  DEFAULT_OPEN_AGENT_POLICY,
  RESIDENT_MESSAGE_PACING_POLICY,
  RESIDENT_ADDRESSED_WAKE_POLICY,
  RESIDENT_WAKE_GRID_POLICY,
  RESIDENT_MEMORY_POLICY,
  SCHEDULE_ORDER_POLICY_VERSION,
  RESIDENT_MOOD_V3_POLICY_VERSION,
  type ScheduleOrder,
  type RESIDENT_BODY_POLICY_VERSION,
  type RESIDENT_INTERRUPTS_POLICY_VERSION,
  type RESIDENT_READABLE_TIME_POLICY_VERSION,
  type RESIDENT_ROUTINES_POLICY_VERSION,
  type RESIDENT_NEARBY_POLICY_VERSION,
  type RESIDENT_MOOD_POLICY_VERSION,
  type CITY_LEDGERS_POLICY_VERSION,
  type ATTESTED_REVIEWS_POLICY_VERSION,
  type RESIDENT_FOLLOW_POLICY_VERSION,
  type HOUSEHOLD_REGISTRY_POLICY_VERSION,
  type OpenAgentBodyPolicy,
  type OpenAgentInterruptsPolicy,
  type OpenAgentPolicy,
  type OpenAgentReadableTimePolicy,
  type OpenAgentRoutinesPolicy,
  type OpenAgentNearbyPolicy,
  type OpenAgentMoodPolicy,
  type OpenAgentCityLedgersPolicy,
  type OpenAgentAttestedReviewsPolicy,
  type OpenAgentFollowPolicy,
  type OpenAgentHouseholdPolicy,
  type OpenAgentAppointmentsPolicy,
  type OpenAgentOverhearingPolicy,
  type OpenAgentSocialNeedPolicy,
  type OpenAgentStakesFeedPolicy,
  type OpenAgentPerceptionPolicy,
  type OpenAgentLifeSchedulerPolicy,
  type OpenAgentTemperamentPolicy,
  type OpenAgentIntentionsPolicy,
  RESIDENT_PERCEPTION_POLICY_VERSION,
  LIFE_SCHEDULER_POLICY_VERSION,
  RESIDENT_TEMPERAMENT_POLICY_VERSION,
  RESIDENT_INTENTIONS_POLICY_VERSION,
  type OpenAgentTieredHistoryPolicy,
  BANK_DISTRIBUTION_POLICY_VERSION,
  BODY_INPUT_TOLERANCE_V2,
  type SCALE_ENGINE_V3_POLICY_VERSION,
  WAKE_WINDOW_POLICY_VERSION,
} from '@aivilization/agent-runtime';
import {
  GROUP_CONTROL_POLICY,
  COMMUNICATION_POLICY,
  DEFAULT_INFORMATION_POLICY,
  DOCUMENT_METADATA_POLICY,
} from '@aivilization/information';
import { COGNITION_POLICY_VERSION, CONTINUOUS_COGNITION_VERSION } from '@aivilization/memory';
import type {
  Gen2SchedulingTerms,
  TownDefinition,
  WorldCommandPolicies,
  WorldProjection,
} from '@aivilization/world';
import { createAivilizationWorldCommandPolicies } from '../aivilizationWorldPolicies';
import {
  JOURNAL_GROUP_COMMIT_VERSION,
  OPEN_SOCIETY_SCHEMA_VERSION,
  type OpenSocietyManifest,
} from './types';
import { openCapabilityCatalogVersion } from './catalog';
import { stableJson } from './jsonCommitments';
import { TOWN_PHASE_B_TERMS } from './townPhaseBTerms';
import { TOWN_BODY_TERMS } from './townBodyTerms';
import {
  TOWN_APPOINTMENTS,
  TOWN_SOCIAL_NEED,
  TOWN_TIERED_HISTORY,
  TOWN_LIFE_TERMS,
} from './townLifeTerms';
import { PUBLIC_SERVICE_PROVISION_VERSION } from '@aivilization/society';
import {
  OUTSIDE_DIRECTIONAL_FEE_VERSION,
  type OutsideDirectionalFeePolicy,
} from '@aivilization/economy';
import { LIVE_ELECTORATE_VERSION, PUBLIC_OFFICES_NOTICE_VERSION } from '@aivilization/governance';

export const OPEN_SOCIETY_ECONOMY_SHAPE_VERSION = 'open-society-economy-shape-v1';
/**
 * The v0 resident bound (kept for every definition without `scale.capacity`, and as the default
 * for callers that have no definition). A definition may declare its own town and district bound;
 * `openSocietyMaxResidents` resolves it (RFC W1 D15).
 */
export const OPEN_SOCIETY_MAX_RESIDENTS = DEFAULT_TOWN_MAX_RESIDENTS;
/**
 * Explicit economy shape for experiments about interdependence, a founding input on top of the
 * town's definition. `raw-materials-only` keeps the outside market for extractable raw goods but
 * leaves every processed good to residents. `treasury` replaces each settlement's (district's).
 */
export type OpenSocietyEconomyShape = {
  readonly treasury: number;
  readonly outsideMarket: 'all-commodities' | 'raw-materials-only';
};
/**
 * The world policies of an open town: assembled from its definition (`definition`), then shaped by
 * what the town has enabled in its world. A canonical continuation is a v0 town by construction
 * and assembles its own policies. `definition` defaults to v0 only as a convenience for tests:
 * the runtime, founding and canonical paths pass it explicitly.
 */
export function openWorldPolicies(
  seed: string,
  world: WorldProjection,
  rhythm?: ResidentRhythmPolicy,
  canonicalSource?: CanonicalPolicyContinuation,
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
) {
  assertEducationAuthorityState(world);
  if (canonicalSource && rhythm) throw new Error('canonical-policy-rhythm-transition-required');
  const policies = canonicalSource
    ? resolveCanonicalPolicyContinuation(canonicalSource, seed, world)
    : applyResidentVitality(
        applyResidentRhythm(
          createAivilizationWorldCommandPolicies(
            seed,
            undefined,
            world.residentCommerce
              ? Object.fromEntries(OPEN_TOWN_COMMERCE_FEATURES.map((key) => [key, true]))
              : undefined,
            undefined,
            definition,
          )(world),
          rhythm,
        ),
        world.residentVitality?.policy,
      );
  const composed = publicReliefWorldPolicies(
    world,
    publicBankWorldPolicies(
      world,
      publicHousingWorldPolicies(
        world,
        publicEmploymentWorldPolicies(
          world,
          openLaborWorldPolicies(
            world,
            world.educationAuthority
              ? { ...policies, educationSystem: world.educationAuthority.institution }
              : policies,
          ),
        ),
      ),
    ),
  );
  // outside-market-trader-v1: the outside's own daily movement replaces the hourly reserve floors.
  // A town that records its liquidity ratio on the directional fee (new phase B towns) still needs
  // those floors, and the ratio is the fee's single source of truth. An older fee without that key
  // keeps the historical shape: no externalMarket, so old manifests reopen byte-for-byte.
  if (!world.outsideTrader) return composed;
  const ratio = world.outsideTrader.fee?.maxLiquidityAdjustmentRatioPerCadence;
  if (world.outsideTrader.fee?.liquidity === 'price-preserving' && ratio !== undefined) {
    const externalMarket = composed.externalMarket;
    return externalMarket === undefined
      ? composed
      : {
          ...composed,
          externalMarket: { ...externalMarket, maxAdjustmentRatioPerCadence: ratio },
        };
  }
  const { externalMarket: _floors, ...withoutFloors } = composed;
  void _floors;
  return withoutFloors;
}
export function serializableWorldPolicy(
  seed: string,
  world: WorldProjection,
  rhythm?: ResidentRhythmPolicy,
  canonicalSource?: CanonicalPolicyContinuation,
  /** Defaults to v0 for tests only, as in `openWorldPolicies`. */
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): Readonly<Record<string, unknown>> {
  // Callback implementations are pinned by worldPolicyAdapter below; data parameters are recorded in full.
  // The town's catalogs (goods, occupations) are town-definition data, not mechanism parameters:
  // the town-definition digest covers them (and the wage callback computed from them), so they
  // are not recorded here and towns recorded before they travelled on the policies keep their digest.
  // The currency's display name is definition data of the same kind.
  const policies = {
    ...openWorldPolicies(seed, world, rhythm, canonicalSource, definition),
    goods: undefined,
    occupations: undefined,
    firmRecipes: undefined,
    proficiency: undefined,
    ebike: undefined,
    outwork: undefined,
    onlineTrade: undefined,
    currencyUnit: undefined,
  };
  return JSON.parse(JSON.stringify(policies)) as Record<string, unknown>;
}
/** A switch may be `true`, a version string, or a full policy object; all but false enable it. */
function enabledPolicy<T extends object>(
  value: boolean | string | T | undefined,
  fallback: T,
): T | undefined {
  if (value === undefined || value === false) return undefined;
  return typeof value === 'object' ? value : fallback;
}
export function createOpenSocietyManifest(input: {
  /**
   * What the town is (`TownDefinition`); absent is v0. Recorded in the manifest, with
   * `provenance.townDefinition`, only when it is not v0 (by digest).
   */
  definition?: TownDefinition;
  simulationId?: string;
  /** Residents to generate; an explicit population founds exactly its residents. */
  count?: number;
  seed?: string;
  policy?: OpenAgentPolicy;
  /** The wake step guardrail for every wake class (default 40; see OpenAgentPolicy.maxCallsPerTurn). */
  wakeStepGuardrail?: number;
  /**
   * Founding override for a gen2 town's wake window lookahead (ms): replaces only
   * `policy.wakeWindow.lookaheadMs` from the definition's `gen2.scheduling`, recorded in
   * `provenance.wakeLookaheadMs`; absent keeps the definition's terms and old manifests intact.
   */
  wakeLookaheadMs?: number;
  cityChannels?: boolean;
  life?: boolean;
  /**
   * Commit groups (`journal-group-commit-v1`): commits inside one time advance or one tool-call
   * window share a single fsync; receipts wait for the group. Absent keeps one fsync per commit.
   */
  journalGroupCommit?: boolean;
  continuity?: boolean;
  societyKernel?: boolean;
  collectives?: boolean;
  commonAccounts?: boolean;
  programConditions?: boolean;
  programActions?: boolean;
  enterprisePrograms?: boolean;
  elapsedRest?: boolean;
  elapsedStudy?: boolean;
  elapsedLabor?: boolean;
  productiveEmployment?: boolean;
  educationAuthority?: boolean;
  publicLabor?: boolean;
  physicalProduction?: boolean;
  publicGovernance?: boolean;
  /**
   * Residents may vote to pay existing public money (treasury or a budget account) to a named
   * recipient (resident-public-payments-v1). Requires publicGovernance; absent: no public payments.
   */
  publicPayments?: boolean;
  /**
   * Preset elected public offices whose holders issue their office's actions alone and at once
   * (public-offices-v1). Requires publicGovernance and publicPayments; absent: no offices.
   */
  publicOffices?: boolean;
  /**
   * Official registers of committed facts (listed associations, settled and broken commerce), wake
   * signposts with counts of what is new since the resident's last look, and group messages counted
   * instead of pushed (public-registries-v1). Absent: none of it.
   */
  publicRegistries?: boolean;
  /**
   * Places of sale, service on site (a meal eaten there) and reviews of completed orders by their
   * buyers with the sellers' replies, listed by time and never scored (market-street-v1). Requires
   * publicRegistries; absent: none of it.
   */
  marketStreet?: boolean;
  publicEmployment?: boolean;
  housingChoice?: boolean;
  housingOccupancy?: boolean;
  physicalHousingRest?: boolean;
  resourcePrincipals?: boolean;
  premisesPrincipals?: boolean;
  publicHousing?: boolean;
  resourceControl?: boolean;
  groupControl?: boolean;
  materials?: boolean;
  premises?: boolean;
  facilityUse?: boolean;
  /** Learning by doing plus natural source regrowth (versioned material growth policies). */
  materialGrowth?: boolean;
  /** Residents may define new products over existing goods (resident-products-v1). */
  residentProducts?: boolean;
  /** Paced direct-message wakes (resident-message-pacing-v1); absent keeps immediate wakes. */
  messagePacing?: boolean;
  /**
   * Personally addressed requests wake their addressees under message pacing
   * (resident-addressed-wake-v1; requires messagePacing); absent, only direct messages do.
   */
  addressedWake?: boolean;
  /** Opportunities aligned to a time grid (resident-wake-grid-v1); absent keeps exact wake times. */
  wakeGrid?: boolean;
  /**
   * schedule-order-v1: the same-instant ordering of due residents (an experiment arm); absent keeps
   * longest-waiting first with ties by actor id. The seed defaults to the town's founding seed.
   */
  scheduleOrder?: { readonly order: ScheduleOrder; readonly seed?: string };
  /**
   * The body executor (resident-body-v1): intents are compiled once and their steps are ordinary
   * own calls, each guarded by the terms fixed when the intent was submitted. Requires
   * interrupts; absent: every action still needs a live opportunity. A version string or a full
   * policy object may replace the default calibration.
   */
  body?: boolean | typeof RESIDENT_BODY_POLICY_VERSION | OpenAgentBodyPolicy;
  /**
   * Standing instructions a resident sets for themselves (resident-routines-v1). Requires body;
   * absent: nothing runs between opportunities.
   */
  routines?: boolean | typeof RESIDENT_ROUTINES_POLICY_VERSION | OpenAgentRoutinesPolicy;
  /**
   * The one hook that may wake a resident early (resident-interrupts-v1): deduplicated signals
   * delivered immediately or at the next checkpoint. Requires messagePacing and wakeGrid; absent:
   * the historical wake paths are unchanged.
   */
  interrupts?: boolean | typeof RESIDENT_INTERRUPTS_POLICY_VERSION | OpenAgentInterruptsPolicy;
  /**
   * Readable `Day N · HH:MM` beside simulated milliseconds (resident-readable-time-v1). Requires a
   * town calendar (`continuity`); absent: timestamps stay in milliseconds only.
   */
  readableTime?:
    | boolean
    | typeof RESIDENT_READABLE_TIME_POLICY_VERSION
    | OpenAgentReadableTimePolicy;
  /**
   * Who is at a place, in arrival order and capped, and statements made face to face there
   * (resident-nearby-v1). Requires interrupts; absent: no presence index and no in-person talk.
   */
  nearby?: boolean | typeof RESIDENT_NEARBY_POLICY_VERSION | OpenAgentNearbyPolicy;
  /**
   * Two private mood dimensions and the efficiency multiplier they drive, replacing the historical
   * stochastic illness (resident-mood-v1). Requires interrupts; absent: the old illness path.
   */
  mood?: boolean | typeof RESIDENT_MOOD_POLICY_VERSION | OpenAgentMoodPolicy;
  /**
   * The six town apps as one facade over existing commands (city-apps-v2). Requires publicRegistries
   * and attestedReviews; absent: city-apps-v1 stays exactly as it is.
   */
  cityLedgers?: boolean | typeof CITY_LEDGERS_POLICY_VERSION | OpenAgentCityLedgersPolicy;
  /**
   * One review record per (verified fact, author), with optional stars and one reply
   * (attested-reviews-v1). Requires publicRegistries and marketStreet; absent: marketStreet only.
   */
  attestedReviews?:
    | boolean
    | typeof ATTESTED_REVIEWS_POLICY_VERSION
    | OpenAgentAttestedReviewsPolicy;
  /**
   * Follow a resident's public speech by time (resident-follow-v1). Requires publicRegistries;
   * absent: no following.
   */
  follow?: boolean | typeof RESIDENT_FOLLOW_POLICY_VERSION | OpenAgentFollowPolicy;
  /**
   * Registered partnerships, kin and their agreements, including the succession order at death
   * (household-registry-v1). No hard dependency; the succession step needs vitality to trigger.
   */
  household?: boolean | typeof HOUSEHOLD_REGISTRY_POLICY_VERSION | OpenAgentHouseholdPolicy;
  /** Typed appointments the other side agrees to (appointments-v1). Requires a body; absent: none. */
  appointments?: boolean | OpenAgentAppointmentsPolicy;
  /** Company as a body state refilled only by committed company (social-need-v1). Requires nearby. */
  socialNeed?: boolean | OpenAgentSocialNeedPolicy;
  /** Own experiences folded by day, week and month (tiered-history-v1). Needs a town calendar. */
  tieredHistory?: boolean | OpenAgentTieredHistoryPolicy;
  /**
   * W5 founding-time policies (RFC W5 §3), each default-off and never implied by a profile:
   * `bankDistributionGuard` (bank-capital-distribution-v1: a dividend may not exceed retained
   * earnings), `bodyInputV2` (body-input-v2: the body input layer's shape tolerance; needs a body)
   * and `engine` (`scale-engine-v3`: the engine's execution path only).
   */
  bankDistributionGuard?: boolean;
  bodyInputV2?: boolean;
  engine?: typeof SCALE_ENGINE_V3_POLICY_VERSION;
  /**
   * A waiting rider may cancel before departure and get the fare back, freeing the seat
   * (town-transit-ride-cancel-v1). Requires transit; absent: no cancellation command.
   */
  transitRideCancel?: boolean | typeof PUBLIC_TRANSIT_RIDE_CANCEL_VERSION;
  /** Notebook context and bounded archive search (resident-memory-v1); absent keeps previews. */
  residentMemory?: boolean;
  /** Economy shape for interdependence experiments; omitted keeps the historical defaults. */
  economy?: OpenSocietyEconomyShape;
  initialization?: 'settled' | 'newcomers';
  /**
   * Districts to generate (a replicated-districts layout, such as v0's town-districts-v1); at
   * least the number the population needs, which is the default. More districts are room to grow
   * into: their homes, places and endowments exist from the start. An explicit layout refuses it.
   */
  districts?: number;
  /**
   * Registered-residence capacity of each district's residential block; absent keeps the map's
   * (100). Down to the residents a district starts with, so that all further housing is built.
   */
  residenceCapacity?: number;
  /**
   * Controllers may open a residence building to anyone (premises-open-residence-v1); its free
   * slots then count as homes newcomers can take. Requires premises.
   */
  openResidence?: boolean;
  /**
   * Services happen only at their physical stations, which are finite; resident buildings serve
   * as seeded places do (town-facilities-v1). Requires premises with facility use.
   */
  townFacilities?: boolean;
  /** New residents arrive under resident-immigration-v1; absent: the population is fixed. */
  immigration?: Pick<ResidentImmigrationPolicy, 'maxArrivalsPerInterval' | 'maxPopulation'>;
  /**
   * outside-port-v3 command path: default on for new generation-2 towns carrying port terms;
   * absent on every pre-existing manifest, which keeps the AMM external trade it was founded on.
   */
  outsidePortV3Commands?: boolean;
  /**
   * The outside is a costly trader that moves on its own (outside-market-trader-v1): it buys below
   * and sells above spot, its pools revert daily toward reference reserves that price processed
   * goods above their inputs, seeded shocks shift one good's price for a few days, and completed
   * resident orders enter a public price record. Absent: the historical outside market.
   */
  outsideTrader?: boolean;
  /**
   * Bodies have consequences under resident-vitality-v1 (hunger harms, no floor, no free food, a
   * work threshold, death into estate custody); absent: no body can die. Requires continuity.
   */
  vitality?: boolean;
  /**
   * No job or home is gated by housing tier, education or rank (open-labor-v1): firms decide who
   * stays, public openings fill in order of application under one flat limit, housing upgrades
   * cost only their price. Requires publicEmployment; absent: the old gates.
   */
  openLabor?: boolean;
  /**
   * What people know shows in their work (skilled-work-v1): a worker's education shortens the time
   * and body effort of physical production and gathering by the production-efficiency curve.
   * Requires physicalProduction; absent: education has no effect on production.
   */
  skilledWork?: boolean;
  /**
   * The code stops acting for residents (resident-driven-provision-v1): no free food for a body in
   * distress; relief is a public setting residents enact (`set-relief`, the mayor's too when offices
   * are on), paid from the treasury at daily boundaries. Requires publicGovernance; absent: as before.
   */
  residentProvision?: boolean;
  /**
   * Public spending is what residents decided (resident-public-spending-v1): the town is founded
   * with a budget that allocates nothing, so no seeded spending runs; public money moves only by an
   * enacted `set-budget` (vote or office act) or a payment. Requires publicGovernance; absent: the
   * seeded hourly budget runs as before.
   */
  residentSpending?: boolean;
  /**
   * A transit network (town-transit-v1): one stop at each district's town square; on every
   * headway a departure with a number of seats leaves each stop for any other, faster than
   * walking; fares to the treasury, operating costs from the infrastructure budget account then
   * the treasury, unpaid departures cancelled. Its terms are a public setting (`set-transit`, the
   * mayor's too when offices are on). Requires publicGovernance and two or more districts; absent:
   * walking only.
   */
  transit?: boolean;
  /**
   * Public services wired to public money (public-services-v1): budget accounts pay the services
   * named for them (education: tuition, healthcare: care) before the treasury; public wages are
   * paid as work happens instead of prefunded; a course falls back to self-pay for what public
   * money cannot cover; public wages and the hospital's terms are bounded settings residents enact
   * (`set-services`, the mayor's too with offices). Requires publicGovernance; absent: as before.
   */
  publicServices?: boolean;
  /**
   * public-service-provision-v1: public posts staff education and healthcare, fees go to the
   * service accounts, and public labor v4 pays only service posts from those accounts. Requires
   * publicServices and publicLabor; absent: as before.
   */
  publicServiceProvision?: boolean;
  /**
   * outside-directional-fee-v1: the outside charges more on trades that push its price away from
   * the reference and less on trades that bring it back, within the static band; its pools are
   * topped up by a factor that leaves the spot unchanged (external-market-liquidity-v2). Requires
   * outsideTrader and outsideTraderV2; absent: the static spread.
   */
  outsideDirectionalFee?: boolean;
  /** commerce-enterprise-sellers-v1: an enterprise's current management may publish offers. */
  enterpriseSellers?: boolean;
  /** commerce-counter-v1: an offer may hold goods on a shelf and a buyer take them in one step. */
  counterSales?: boolean;
  /** public-electorate-live-v1: direct votes count the residents still in town, by share. */
  liveElectorate?: boolean;
  /** public-offices-v4: setting acts and large payments wait out a published notice. */
  officeNotice?: boolean;
  /**
   * The parcel network (town-logistics-v1): a pickup point at every place; residents send goods to
   * a named recipient's pickup point for a fee to the treasury, standard or express, within a daily
   * capacity; parcels wait for collection, then go back; a shipped order is fulfilled by parcel.
   * Its terms are a public setting (`set-logistics`, the mayor's too when offices are on). Requires
   * publicGovernance and commerce; absent: no shipping.
   */
  logistics?: boolean;
  /**
   * A public court (town-courts-v1): a party to an order, deposit or payment request files a case
   * for a fee to the treasury; an elected judge rules within the remedies code enforces (divide the
   * escrow, order a bounded payment, dismiss), executed at once; unruled cases lapse. The mayor or a
   * direct proposal sets its terms. Requires publicOffices and commerce; absent: no court.
   */
  courts?: boolean;
  /**
   * The town's public history as an official register (town-archive-v1): elections, office acts,
   * decisions and reversals, rulings, arrivals and deaths, enterprises, associations and shops, one
   * line each, newest first, with a signpost count. Requires publicRegistries; absent: none.
   */
  townArchive?: boolean;
  /**
   * balance-of-payments-v1: keep an optional boundary-flow sub-projection and serve one read-only
   * report in the government app. Off unless given; no profile enables it.
   */
  balanceOfPayments?: boolean | typeof BALANCE_OF_PAYMENTS_VERSION | BalanceOfPaymentsPolicy;
  /**
   * Phase A safeguards, each its own opt-in policy version (none is enabled unless given):
   * - ammTwap (amm-twap-v1): every market pool keeps a time-weighted price.
   * - externalTradeV2 (external-trade-v2): exports and imports priced over the balance path from
   *   the outside's reference price (with the outside trader) or the TWAP (needs ammTwap), the
   *   same anchor in every region.
   * - ammExecution (amm-execution-v1): trades round against the trader and honor price limits.
   * - priceIndexWinsor (price-index-winsorized-v1): bounded commodity ratios in the price index.
   * - enterpriseClosureTax (enterprise-closure-dividend-tax-v1): an owner's closure pays dividend
   *   tax on the profit it returns.
   * - liquidAssets (liquid-asset-assessment-v1): the safety net counts withdrawable deposits.
   * - outsideTraderV2 (outside-market-trader-v2, needs outsideTrader): log-symmetric shocks that
   *   end without a step.
   * - creditV2 (credit-v2): no new loan while defaulted debt is outstanding, the deposit held
   *   against delinquent debt and set off, deposit interest on the time-weighted balance.
   * - officeChecks (public-offices-v3, needs publicOffices): no paying firms or collectives the
   *   holder belongs to, a daily pay cap, a bounded parameter step, no seat without a ballot.
   * - courtChecks (town-courts-v3, needs courts): rulings bounded by the record itself.
   * - orderSettlement (order-settlement-v2, needs commerce): delivered orders confirm themselves
   *   after their window; goods default to parcel delivery where the network runs.
   * - transitDemand (town-transit-v3, needs transit): departures nobody booked do not run.
   */
  ammTwap?: boolean;
  externalTradeV2?: boolean;
  ammExecution?: boolean;
  priceIndexWinsor?: boolean;
  enterpriseClosureTax?: boolean;
  liquidAssets?: boolean;
  outsideTraderV2?: boolean;
  creditV2?: boolean;
  officeChecks?: boolean;
  courtChecks?: boolean;
  orderSettlement?: boolean;
  transitDemand?: boolean;
}): OpenSocietyManifest {
  if (input.outsideTraderV2 && !input.outsideTrader)
    throw Error('outside-trader-v2-requires-outside-trader');
  if (input.externalTradeV2 && !input.outsideTrader && !input.ammTwap)
    throw Error('external-trade-v2-requires-outside-trader-or-amm-twap');
  if (input.officeChecks && !input.publicOffices)
    throw Error('office-checks-require-public-offices');
  if (input.courtChecks && !input.courts) throw Error('court-checks-require-courts');
  if (input.orderSettlement && input.life === false)
    throw Error('order-settlement-requires-commerce');
  if (input.transitDemand && !input.transit) throw Error('transit-demand-requires-transit');
  if (input.transit && !input.publicGovernance) throw Error('transit-requires-public-governance');
  if (input.transitRideCancel && !input.transit)
    throw Error('transit-ride-cancel-requires-transit');
  if (input.body && !input.interrupts) throw Error('body-requires-interrupts');
  if (input.interrupts && (!input.messagePacing || !input.wakeGrid))
    throw Error('interrupts-requires-message-pacing-and-wake-grid');
  if (input.routines && !input.body) throw Error('routines-requires-body');
  if (input.nearby && !input.interrupts) throw Error('nearby-requires-interrupts');
  if (input.mood && !input.interrupts) throw Error('mood-requires-interrupts');
  if (input.attestedReviews && (!input.publicRegistries || !input.marketStreet))
    throw Error('attested-reviews-requires-public-registries-and-market-street');
  if (input.cityLedgers && (!input.publicRegistries || !input.attestedReviews))
    throw Error('city-ledgers-requires-public-registries-and-attested-reviews');
  if (input.follow && !input.publicRegistries) throw Error('follow-requires-public-registries');
  if (input.appointments && !input.body) throw Error('appointments-require-body');
  if (input.socialNeed && !input.nearby) throw Error('social-need-requires-nearby');
  if (input.readableTime && input.continuity !== true)
    throw Error('readable-time-requires-calendar');
  if (input.courts && (!input.publicOffices || input.life === false))
    throw Error('courts-require-public-offices-and-commerce');
  if (input.townArchive && !input.publicRegistries)
    throw Error('town-archive-requires-public-registries');
  if (input.residentProvision && !input.publicGovernance)
    throw Error('resident-provision-requires-public-governance');
  if (input.residentSpending && !input.publicGovernance)
    throw Error('resident-spending-requires-public-governance');
  if (input.publicServices && !input.publicGovernance)
    throw Error('public-services-require-public-governance');
  if (input.publicServiceProvision && (!input.publicServices || !input.publicLabor))
    throw Error('public-service-provision-requires-public-services-and-public-labor');
  if (input.outsideDirectionalFee && (!input.outsideTrader || !input.outsideTraderV2))
    throw Error('outside-directional-fee-requires-outside-trader-and-outside-trader-v2');
  if (input.enterpriseSellers && input.life === false)
    throw Error('enterprise-sellers-requires-commerce');
  if (input.counterSales && (input.life === false || !input.marketStreet))
    throw Error('counter-sales-requires-market-street');
  if (input.liveElectorate && !input.publicGovernance)
    throw Error('live-electorate-requires-public-governance');
  if (input.officeNotice && !input.officeChecks)
    throw Error('office-notice-requires-office-checks');
  if (input.logistics && (!input.publicGovernance || input.life === false))
    throw Error('logistics-requires-public-governance-and-commerce');
  if (input.openLabor && !input.publicEmployment)
    throw Error('open-labor-requires-public-employment');
  if (input.publicPayments && !input.publicGovernance)
    throw Error('public-payments-require-public-governance');
  if (input.publicOffices && !input.publicPayments)
    throw Error('public-offices-require-public-payments');
  if (input.marketStreet && (!input.publicRegistries || input.life === false))
    throw Error('market-street-requires-public-registries-and-commerce');
  if (
    input.enterprisePrograms &&
    (input.societyKernel === false ||
      input.resourceControl === false ||
      input.programActions === false)
  )
    throw Error('enterprise-programs-require-resource-control-and-program-actions');
  const defaultPop = COUNTY_TOWN_2024_G2_DEFINITION.founding.population;
  const firstCountyOcc =
    COUNTY_TOWN_2024_G2_DEFINITION.society?.occupations.occupations[0]?.name ?? '农民';
  const definition =
    input.definition ??
    (input.count !== undefined &&
    defaultPop.kind === 'explicit' &&
    input.count !== defaultPop.residents.length
      ? (() => {
          const {
            gen2: rawGen2,
            w2: _w2,
            w2b: _w2b,
            ...baseDef
          } = COUNTY_TOWN_2024_G2_DEFINITION as TownDefinition & {
            readonly households?: unknown;
          };
          void _w2;
          void _w2b;
          const cleanGen2 =
            rawGen2 === undefined
              ? undefined
              : (() => {
                  const {
                    opening: _opening,
                    scheduling: _scheduling,
                    lifeScheduler: _lifeScheduler,
                    temperament: _temperament,
                    intentions: _intentions,
                    ...restGen2
                  } = rawGen2;
                  void _opening;
                  void _scheduling;
                  void _lifeScheduler;
                  void _temperament;
                  void _intentions;
                  return restGen2;
                })();
          return {
            ...baseDef,
            id: 'generated-county-g2',
            ...(cleanGen2 === undefined ? {} : { gen2: cleanGen2 }),
            founding: {
              ...baseDef.founding,
              population: {
                ...V0_RESIDENT_POPULATION,
                settled: {
                  ...V0_RESIDENT_POPULATION.settled,
                  jobsByMinimumEducation: [
                    { minimumEducation: 0, options: [{ occupation: firstCountyOcc, share: 1 }] },
                  ],
                  inventory: [],
                },
              },
            },
          };
        })()
      : COUNTY_TOWN_2024_G2_DEFINITION);
  const outsidePortV3Commands =
    input.outsidePortV3Commands ??
    (definition.gen2 !== undefined && definition.w1?.port !== undefined);
  const phaseBProvision = input.publicServiceProvision
    ? (definition.institutions.publicServiceProvision ?? TOWN_PHASE_B_TERMS.publicServiceProvision)
    : undefined;
  const recordsDefinition = true;
  assertTownDefinition(definition);
  assertDefinitionCovers(definition, input);
  const population = definition.founding.population;
  // A definition may size its own town (scale.capacity). Every definition without it keeps the
  // v0 bound, so an old town cannot be founded or grown beyond 2,000 implicitly (RFC W1 D15).
  const maxResidents = townMaxResidents(definition);
  const districtMaxResidents = definition.scale?.capacity?.districtMaxResidents;
  const spatial = definition.spatial;
  const neededDistricts = (residents: number) =>
    districtMaxResidents === undefined
      ? minimumTownSettlements(spatial, residents)
      : Math.max(
          minimumTownSettlements(spatial, residents),
          Math.ceil(residents / districtMaxResidents),
        );
  if (
    population.kind === 'explicit' &&
    input.count !== undefined &&
    input.count !== population.residents.length
  )
    throw new Error('explicit-population-count-mismatch');
  // Explicit residents are founded as written, where written: never as arriving newcomers.
  if (population.kind === 'explicit' && input.initialization === 'newcomers')
    throw new Error('explicit-population-cannot-found-as-newcomers');
  const count = population.kind === 'explicit' ? population.residents.length : (input.count ?? 3);
  if (!Number.isSafeInteger(count) || count < 1 || count > maxResidents)
    throw new Error(`open-experiment-count-must-be-1-to-${maxResidents}`);
  if (input.immigration && newcomerGenerator(population) === undefined)
    throw Error('immigration-requires-a-newcomer-generator');
  if (spatial.layout === 'replicated-districts') {
    const needed = neededDistricts(count);
    const districts = input.districts ?? needed;
    if (
      !Number.isSafeInteger(districts) ||
      districts < needed ||
      districts > neededDistricts(maxResidents)
    )
      throw new Error('invalid-town-district-count');
    if (input.transit && districts < 2) throw Error('transit-requires-two-districts');
    const residenceCapacity = input.residenceCapacity;
    if (
      residenceCapacity !== undefined &&
      (!Number.isSafeInteger(residenceCapacity) ||
        residenceCapacity < Math.min(count, spatial.districts.residentsPerDistrict) ||
        residenceCapacity > 9_999)
    )
      throw new Error('invalid-town-residence-capacity');
  }
  const layout = foundTownLayout(spatial, {
    residents: count,
    ...(input.districts === undefined ? {} : { districts: input.districts }),
    ...(input.residenceCapacity === undefined
      ? {}
      : { residenceCapacity: input.residenceCapacity }),
  });
  // Founding units: a replicated layout's districts, or an explicit layout's settled areas. The
  // definition's per-settlement institution terms (parcel and care capacity, hiring) scale with them.
  const settlements = layout.settlements.length;
  if (input.transit && settlements < 2) throw Error('transit-requires-two-districts');
  const seed = input.seed ?? 'open-residents-v1';
  const continuity = input.continuity === true;
  const initialization = input.initialization ?? (continuity ? 'settled' : 'newcomers');
  const rhythm = continuity ? RESIDENT_RHYTHM_POLICY : undefined;
  const policiesOf = (founded: WorldProjection) =>
    openWorldPolicies(seed, founded, rhythm, undefined, definition);
  const cognitionVersion = continuity ? CONTINUOUS_COGNITION_VERSION : COGNITION_POLICY_VERSION;
  const founders = foundingResidents(definition, layout, {
    seed,
    count,
    placement: initialization,
    initialization: continuity ? initialization : undefined,
    physiologyMaximum: rhythm?.physiologyMaximum,
  });
  const { treasury, bankReserves } = foundingAccounts(
    definition.founding,
    layout.settlements,
    input.economy?.treasury,
  );
  const seededPools = foundingMarketPools(
    definition.founding,
    definition.economy.goods,
    layout.settlements,
  );
  const pools = input.outsideTrader ? valueAddedPools(seededPools, definition) : seededPools;
  const processed = processedGoods(definition.economy.goods);
  const countyV2 = countyG2FoundingSeed(definition);
  const lifeStageByResident =
    countyV2 === undefined
      ? undefined
      : new Map(
          countyV2.opening.residents.map(
            (resident) =>
              [
                resident.id,
                resident.lifeStage === 'infant' || resident.lifeStage === 'child'
                  ? ('child' as const)
                  : resident.lifeStage === 'adolescent'
                    ? ('teen' as const)
                    : resident.lifeStage === 'adult'
                      ? ('adult' as const)
                      : ('elderly' as const),
              ] as const,
          ),
        );
  const baseWorld = foundingWorld({
    layout,
    founders,
    treasury,
    bankReserves,
    marketPools:
      input.economy?.outsideMarket === 'raw-materials-only'
        ? pools.filter((pool) => !processed.has(pool.commodity))
        : pools,
    ...(countyV2 === undefined ? {} : { enterprises: countyV2.enterprises }),
    ...(countyV2 === undefined ? {} : { enterpriseCash: countyV2.enterpriseCash }),
    ...(lifeStageByResident === undefined ? {} : { lifeStageByResident }),
  });
  const lifeWorld =
    input.life === false
      ? baseWorld
      : {
          ...baseWorld,
          residentCommerce: emptyCommerceState(
            COMMERCE_POLICY,
            input.marketStreet ? MARKET_STREET_POLICY : undefined,
            input.orderSettlement ? ORDER_SETTLEMENT_POLICY : undefined,
            input.enterpriseSellers || input.counterSales
              ? {
                  ...(input.enterpriseSellers
                    ? { enterpriseSellers: ENTERPRISE_SELLERS_POLICY }
                    : {}),
                  ...(input.counterSales ? { counter: COUNTER_POLICY } : {}),
                }
              : undefined,
          ),
        };
  const groupControlEnabled =
    input.societyKernel !== false &&
    input.resourceControl !== false &&
    input.life !== false &&
    input.groupControl !== false;
  const commonAccountsEnabled =
    input.societyKernel !== false && input.collectives !== false && input.commonAccounts !== false;
  const materialsEnabled = input.societyKernel !== false && input.materials !== false;
  const premisesEnabled = materialsEnabled && input.premises !== false;
  if (input.openResidence && !premisesEnabled) throw Error('open-residence-requires-premises');
  if (input.townFacilities && (!premisesEnabled || input.facilityUse === false))
    throw Error('town-facilities-require-premises-and-facility-use');
  const materialsPolicy = materialsPolicyOf(definition);
  const materialsWorld = {
    ...(materialsEnabled ? { materials: emptyMaterialsState(materialsPolicy) } : {}),
    ...lifeWorld,
    ...(commonAccountsEnabled
      ? { commonAccounts: emptyCommonAccountsState(COMMON_ACCOUNTS_POLICY) }
      : {}),
  };
  const premisesWorld = {
    ...materialsWorld,
    ...(premisesEnabled
      ? seedOpenPremises(
          materialsWorld,
          {
            facilityUse: input.facilityUse !== false,
            openResidence: input.openResidence === true,
            townFacilities: input.townFacilities === true,
          },
          layout.settlements,
          definition.premises,
        )
      : {}),
  };
  let world: WorldProjection = {
    ...premisesWorld,
    // Refusals are in the journal; the projection keeps a recent window, not every refusal ever.
    rejectedActionRing: { policyVersion: WORLD_REJECTED_ACTION_RING_VERSION, limit: 256 },
    ...(input.publicGovernance
      ? {
          publicGovernance: seedPublicGovernance(
            premisesWorld,
            {
              payments: input.publicPayments === true,
              offices: input.publicOffices === true,
              immigration: input.immigration !== undefined,
              relief: input.residentProvision === true,
              transit: input.transit === true,
              services: input.publicServices === true,
              logistics: input.logistics === true,
              courts: input.courts === true,
              ...(input.officeChecks ? { officeChecks: townOfficeChecks(definition) } : {}),
              ...(input.officeNotice
                ? {
                    officeNotice: definition.scale?.officeNotice ?? TOWN_PHASE_B_TERMS.officeNotice,
                  }
                : {}),
              ...(input.liveElectorate
                ? {
                    liveElectorate:
                      definition.institutions.publicGovernance?.liveElectorate ??
                      TOWN_PHASE_B_TERMS.liveElectorate,
                  }
                : {}),
              ...(input.courtChecks ? { courtChecks: true } : {}),
              // gen2: a town with agreements-v1 cases seats a judge among its offices.
              ...(definition.gen2?.agreements === undefined ? {} : { cases: true }),
              ...(definition.gen2 !== undefined && definition.w1?.sectorTax !== undefined
                ? { sectorTax: true }
                : {}),
              ...(definition.gen2?.stateOwned !== undefined ? { stateOwned: true } : {}),
              ...(definition.gen2?.townRules !== undefined ||
              definition.gen2?.activities !== undefined
                ? { townRules: true }
                : {}),
            },
            definition,
          ),
        }
      : {}),
    ...(input.transit
      ? {
          publicTransit: createPublicTransitState({
            at: premisesWorld.clock.now,
            stops: layout.settlements.map((settlement) => settlement.gatewayLocationId),
            terms: requireInstitutionTerms(definition, 'transit'),
            ...(definition.scale?.transit ? { scale: definition.scale.transit } : {}),
            ...(input.transitDemand ? { version: PUBLIC_TRANSIT_DEMAND_VERSION } : {}),
            ...(input.transitRideCancel
              ? { rideCancellation: PUBLIC_TRANSIT_RIDE_CANCEL_VERSION }
              : {}),
          }),
        }
      : {}),
    // public-services-v1: before public labor is enabled, so it records the paid-as-earned policy.
    ...(input.publicServices
      ? {
          publicServices: foundingPublicServices(
            policiesOf(premisesWorld),
            premisesWorld.clock.now,
            settlements,
            requireInstitutionTerms(definition, 'publicServices'),
            definition.scale?.publicServices,
            phaseBProvision,
          ),
        }
      : {}),
    ...(input.logistics
      ? {
          residentLogistics: createTownLogisticsState(
            premisesWorld.clock.now,
            logisticsTermsForSettlements(
              requireInstitutionTerms(definition, 'logistics'),
              settlements,
            ),
          ),
        }
      : {}),
    ...(input.courts
      ? {
          publicCourts: createPublicCourtsState(
            premisesWorld.clock.now,
            requireInstitutionTerms(definition, 'courts'),
            definition.scale?.courts,
            input.courtChecks ? TOWN_COURTS_CHECKED_VERSION : undefined,
          ),
        }
      : {}),
    ...(input.residentProvision
      ? { publicRelief: createPublicReliefState(premisesWorld.clock.now) }
      : {}),
    // resident-public-spending-v1: founded with a budget that allocates nothing.
    ...(input.residentSpending
      ? {
          governance: {
            ...createInitialTownGovernanceState(),
            publicBudget: foundingPublicBudget(),
            lastChangedAt: premisesWorld.clock.now,
            lastChangedBy: { kind: 'operator', subjectId: RESIDENT_PUBLIC_SPENDING_POLICY.version },
            lastChangeReason: 'Founded with no public budget; residents set one.',
          },
        }
      : {}),
    ...(input.publicOffices
      ? {
          publicBank: initialPublicBank(
            policiesOf(premisesWorld).credit ??
              (() => {
                throw Error('public-offices-require-a-town-bank');
              })(),
            premisesWorld.clock.now,
          ),
        }
      : {}),
    ...(input.elapsedRest ? { residentRest: emptyResidentRestState() } : {}),
  };
  if (definition.gen2?.stateOwned !== undefined) {
    world = writeStateOwnedState(world, createInitialStateOwnedState(definition.gen2.stateOwned));
    world = withStateOwnedOperatingPolicies(world, world.clock.now);
    const portRefPrices: Record<string, number> = {};
    for (const good of definition.w1?.port?.goods ?? []) {
      const price = Math.round(good.path.referencePrice);
      if (price > 0) portRefPrices[good.commodity] = price;
    }
    const openingRecipes = [
      ...(definition.w1?.production?.recipes ?? []),
      ...materialsPolicy.recipes,
    ];
    world = withOpeningEnterpriseOperatingPolicies(world, world.clock.now, {
      recipes: openingRecipes,
      referencePricesCents: portRefPrices,
    });
  }
  if (definition.gen2?.townRules !== undefined || definition.gen2?.activities !== undefined) {
    const rules = definition.gen2.townRules;
    const entries: { readonly ruleId: string; readonly value: TownRuleValue }[] = [];
    if (rules !== undefined) {
      for (const rule of rules.rules)
        entries.push({ ruleId: rule.key, value: structuredClone(rule.defaultValue) });
    }
    if (
      definition.gen2.activities !== undefined &&
      !entries.some((entry) => entry.ruleId === 'leisure.stakes')
    ) {
      const initial = definition.gen2.activities.game.initialRules;
      entries.push({
        ruleId: 'leisure.stakes',
        value: { mode: initial.mode, maxStakeCents: initial.maxStakeCents },
      });
    }
    if (entries.length > 0)
      world = writeTownRulesState(world, createInitialTownRules(entries, world.clock.now));
  }
  if (definition.gen2?.activities !== undefined) {
    world = writeLeisureState(
      world,
      createInitialLeisureState(definition.gen2.activities, world.clock.now),
    );
  }
  // state-owned-v1: open founding utility counters (stock moves enterprise -> counter shelf,
  // conserving total stock) so town electricity/water are immediately available from Day 0.
  if (definition.gen2?.stateOwned !== undefined && world.residentCommerce?.counter !== undefined) {
    let offers = world.residentCommerce.offers;
    let enterprises = world.enterprises;
    let updated = false;
    for (const entry of definition.gen2.stateOwned.enterprises) {
      const enterprise = enterprises[entry.enterpriseId];
      const desiredShelf = entry.openingShelf ?? 0;
      if (enterprise === undefined || enterprise.placeId === undefined || desiredShelf <= 0)
        continue;
      const available = Math.floor(enterprise.inventory[entry.commodity] ?? 0);
      const shelf = Math.min(desiredShelf, available, world.residentCommerce.counter.maxShelf);
      if (shelf < 1) continue;
      const offerId = `so-counter:${entry.enterpriseId}`;
      const remaining = (enterprise.inventory[entry.commodity] ?? 0) - shelf;
      const nextInventory =
        remaining <= 0
          ? Object.fromEntries(
              Object.entries(enterprise.inventory).filter(([name]) => name !== entry.commodity),
            )
          : { ...enterprise.inventory, [entry.commodity]: remaining };
      enterprises = {
        ...enterprises,
        [entry.enterpriseId]: { ...enterprise, inventory: nextInventory },
      };
      offers = {
        ...offers,
        [offerId]: {
          id: offerId,
          sellerId: enterprise.ownerAgentId,
          sellerAccount: { kind: 'enterprise', id: entry.enterpriseId },
          kind: 'goods',
          commodity: entry.commodity,
          description: `${enterprise.name}现货 ${entry.commodity}`,
          unitPrice: entry.defaultPrice,
          maxQuantity: Math.max(shelf, entry.minShelfTarget * 4),
          placeId: enterprise.placeId,
          deliveryMode: 'in-person',
          confirmationTimeoutMs: 86_400_000,
          counter: true,
          shelf,
          revision: 1,
          active: true,
          at: world.clock.now,
        },
      };
      updated = true;
    }
    if (updated) {
      world = {
        ...world,
        enterprises,
        residentCommerce: { ...world.residentCommerce, offers },
      };
    }
  }
  // ebike-mobility-v1: open the appliance shop's founding counter from its opening stock
  // (stock moves enterprise -> counter shelf, conserving total stock), so electric bikes are on
  // sale from Day 0 at the shop's place without waiting for its owner to shelve them.
  if (definition.gen2?.ebikes !== undefined && world.residentCommerce?.counter !== undefined) {
    const terms = definition.gen2.ebikes;
    const enterprise = world.enterprises[terms.shopEnterpriseId];
    const offerId = `ebike-counter:${terms.shopEnterpriseId}`;
    if (
      enterprise !== undefined &&
      enterprise.placeId !== undefined &&
      enterprise.placeId === terms.shopPlaceId &&
      world.residentCommerce.offers[offerId] === undefined
    ) {
      const available = Math.floor(enterprise.inventory[terms.commodity] ?? 0);
      const shelf = Math.min(
        terms.openingCounterShelf,
        available,
        world.residentCommerce.counter.maxShelf,
      );
      if (shelf >= 1) {
        const remaining = available - shelf;
        const nextInventory =
          remaining <= 0
            ? Object.fromEntries(
                Object.entries(enterprise.inventory).filter(([name]) => name !== terms.commodity),
              )
            : { ...enterprise.inventory, [terms.commodity]: remaining };
        world = {
          ...world,
          enterprises: {
            ...world.enterprises,
            [terms.shopEnterpriseId]: { ...enterprise, inventory: nextInventory },
          },
          residentCommerce: {
            ...world.residentCommerce,
            offers: {
              ...world.residentCommerce.offers,
              [offerId]: {
                id: offerId,
                sellerId: enterprise.ownerAgentId,
                sellerAccount: { kind: 'enterprise', id: terms.shopEnterpriseId },
                kind: 'goods',
                commodity: terms.commodity,
                description: `${enterprise.name}现货 ${terms.commodity}`,
                unitPrice: terms.retailPriceCents,
                maxQuantity: Math.max(shelf, terms.openingShopStock * 4),
                placeId: terms.shopPlaceId,
                deliveryMode: 'in-person',
                confirmationTimeoutMs: 86_400_000,
                counter: true,
                shelf,
                revision: 1,
                active: true,
                at: world.clock.now,
              },
            },
          },
        };
      }
    }
  }
  // enterprise-policy-v1: open founding counter shelves at t=0 for opening producers (e.g.
  // timber-farm, mill, brickworks, farm-coop) so their output is immediately purchasable from
  // Day 0 without waiting for the first 6h restock boundary, conserving stock (warehouse -> shelf).
  if (definition.gen2?.stateOwned !== undefined && world.residentCommerce?.counter !== undefined) {
    let offers = world.residentCommerce.offers;
    let enterprises = world.enterprises;
    let updated = false;
    for (const enterpriseId of Object.keys(enterprises).sort((a, b) => a.localeCompare(b, 'en'))) {
      const enterprise = enterprises[enterpriseId];
      const policy = enterprise?.operatingPolicy;
      if (enterprise === undefined || enterprise.status !== 'active' || policy === undefined)
        continue;
      const tradingPlaceId = resolveEnterpriseTradingPlaceId(world, enterprise);
      if (tradingPlaceId === undefined) continue;
      for (const commodity of Object.keys(policy.skus).sort((a, b) => a.localeCompare(b, 'zh'))) {
        const sku = policy.skus[commodity];
        const targetShelf = Math.max(0, Math.floor(sku?.targetShelf ?? 0));
        const priceCents = sku?.retailPriceCents;
        if (targetShelf <= 0 || priceCents === undefined || priceCents <= 0) continue;
        const alreadyOpen = Object.values(offers).some(
          (o) =>
            o.active &&
            o.counter === true &&
            o.sellerAccount?.kind === 'enterprise' &&
            o.sellerAccount.id === enterpriseId &&
            o.commodity === commodity,
        );
        if (alreadyOpen) continue;
        const currentFirm = enterprises[enterpriseId]!;
        const available = Math.floor(currentFirm.inventory[commodity] ?? 0);
        const shelf = Math.min(targetShelf, available, world.residentCommerce.counter.maxShelf);
        if (shelf < 1) continue;
        const offerId = canonicalAutoCounterOfferId(enterpriseId, commodity);
        if (offers[offerId] !== undefined) continue;
        const remaining = (currentFirm.inventory[commodity] ?? 0) - shelf;
        const nextInventory =
          remaining <= 1e-6
            ? Object.fromEntries(
                Object.entries(currentFirm.inventory).filter(([name]) => name !== commodity),
              )
            : {
                ...currentFirm.inventory,
                [commodity]: Math.round(remaining * 1e6) / 1e6,
              };
        enterprises = {
          ...enterprises,
          [enterpriseId]: { ...currentFirm, inventory: nextInventory },
        };
        offers = {
          ...offers,
          [offerId]: {
            id: offerId,
            sellerId: currentFirm.ownerAgentId,
            sellerAccount: { kind: 'enterprise', id: enterpriseId },
            kind: 'goods',
            commodity,
            description: `${currentFirm.name}现货 ${commodity}`,
            unitPrice: priceCents,
            maxQuantity: Math.max(shelf, targetShelf * 4),
            placeId: tradingPlaceId,
            deliveryMode: 'in-person',
            confirmationTimeoutMs: 86_400_000,
            counter: true,
            shelf,
            revision: 1,
            active: true,
            at: world.clock.now,
          },
        };
        updated = true;
      }
    }
    if (updated) {
      world = {
        ...world,
        enterprises,
        residentCommerce: { ...world.residentCommerce, offers },
      };
    }
  }
  // First, so every activity enabled below records the body rules of this town.
  if (input.vitality) {
    if (!rhythm || !input.elapsedRest) throw Error('resident-vitality-requires-continuity');
    world = applyWorldEvent(
      { ...world, residentExits: emptyResidentExitState() },
      enableResidentVitalityEvent({
        projection: { ...world, residentExits: emptyResidentExitState() },
        policy: RESIDENT_VITALITY_POLICY,
        requestId: 'seed-resident-vitality-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  }
  // Before housing and public employment, so the terms they record are the open ones.
  if (input.openLabor)
    world = applyWorldEvent(
      world,
      enableOpenLaborEvent({
        projection: world,
        policy: requireOpenLaborTerms(definition),
        requestId: 'seed-open-labor-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.physicalProduction)
    world = applyWorldEvent(
      world,
      enableResidentExtractionEvent({
        projection: world,
        policies: policiesOf(world),
        sources: seedOpenMaterialSources(world, layout, definition),
        requestId: 'seed-physical-production-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.materialGrowth) {
    if (!input.physicalProduction) throw Error('material-growth-requires-physical-production');
    world = applyWorldEvent(
      world,
      enableResidentMaterialGrowthEvent({
        simulationId: 'manifest-seed',
        requestId: 'seed-material-growth-v1',
        nextSequence: 1,
        at: world.clock.now,
        expertise: true,
        regrowth: true,
      }),
    );
  }
  if (input.skilledWork) {
    if (!input.physicalProduction) throw Error('skilled-work-requires-physical-production');
    world = applyWorldEvent(
      world,
      enableResidentSkilledWorkEvent({
        simulationId: 'manifest-seed',
        requestId: 'seed-skilled-work-v1',
        nextSequence: 1,
        at: world.clock.now,
      }),
    );
  }
  if (input.residentProducts) {
    if (!materialsEnabled) throw Error('resident-products-require-materials');
    world = applyWorldEvent(
      world,
      enableResidentProductsEvent({
        simulationId: 'manifest-seed',
        requestId: 'seed-resident-products-v1',
        nextSequence: 1,
        at: world.clock.now,
        policy: createResidentProductsPolicy(seededGoodEffects(policiesOf(world))),
      }),
    );
  }
  if (input.elapsedStudy)
    world = applyWorldEvent(
      world,
      enableResidentStudyEvent({
        projection: world,
        policies: policiesOf(world),
        requestId: 'seed-elapsed-study-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.educationAuthority)
    world = applyWorldEvent(
      world,
      enableEducationAuthorityEvent({
        projection: world,
        policies: policiesOf(world),
        mode: 'scenario',
        requestId: 'seed-education-authority-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.elapsedLabor)
    world = applyWorldEvent(
      world,
      enableResidentLaborEvent({
        projection: world,
        policies: policiesOf(world),
        requestId: 'seed-elapsed-labor-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.resourcePrincipals)
    world = applyWorldEvent(
      world,
      enableResourcePrincipalsEvent({
        projection: world,
        requestId: 'seed-resource-principals-v2',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.premisesPrincipals)
    world = applyWorldEvent(
      world,
      enablePremisesPrincipalsEvent({
        projection: world,
        requestId: 'seed-premises-principals-v2',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.housingOccupancy)
    world = applyWorldEvent(
      world,
      enableHousingOccupancyEvent({
        projection: world,
        requestId: 'seed-housing-occupancy-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.physicalHousingRest)
    world = applyWorldEvent(
      world,
      enablePhysicalHousingRestEvent({
        projection: world,
        requestId: 'seed-physical-housing-rest-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.housingChoice)
    world = applyWorldEvent(
      world,
      enableHousingChoiceEvent({
        projection: world,
        policies: policiesOf(world),
        requestId: 'seed-housing-choice-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.publicHousing)
    world = applyWorldEvent(
      world,
      enablePublicHousingEvent({
        projection: world,
        policies: policiesOf(world),
        requestId: 'seed-public-housing-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.publicEmployment)
    world = applyWorldEvent(
      world,
      enablePublicEmploymentEvent({
        projection: world,
        policies: foundingPublicHiring(
          policiesOf(world),
          requireInstitutionTerms(definition, 'publicEmployment'),
          settlements,
        ),
        requestId: 'seed-public-employment-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.publicLabor)
    world = applyWorldEvent(
      world,
      enablePublicLaborEvent({
        projection: world,
        policies: policiesOf(world),
        // W4.F (W3 soak P2-3): a W4 town keeps enterprise owners off the initial public payroll;
        // every town without `w4` founds its configuration byte for byte as before.
        ...(enabledW4FeaturesOfDefinition(definition).length > 0
          ? { excludeEnterpriseOwners: true }
          : {}),
        // The definition's public posts: only those occupations are paid from public money, each
        // at its places (live run 2: every firm's owner drew a public wage at any workshop).
        ...(definition.institutions.publicEmployment?.posts === undefined
          ? {}
          : { posts: definition.institutions.publicEmployment.posts }),
        requestId: 'seed-public-labor-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.productiveEmployment)
    world = applyWorldEvent(
      world,
      enableProductiveEmploymentEvent({
        projection: world,
        requestId: 'seed-productive-employment-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.elapsedRest) assertResidentRestTimeCompatibility(policiesOf(world));
  if (input.outsideTrader)
    world = applyWorldEvent(
      world,
      enableOutsideTraderEvent({
        projection: world,
        policy: input.outsideTraderV2
          ? { ...requireOutsideTraderTerms(definition), version: OUTSIDE_MARKET_TRADER_V2_VERSION }
          : requireOutsideTraderTerms(definition),
        seed,
        ...(input.outsideDirectionalFee ? { fee: townOutsideDirectionalFee(definition) } : {}),
        requestId: 'seed-outside-trader-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.immigration)
    world = applyWorldEvent(
      world,
      enableResidentImmigrationEvent({
        projection: world,
        policy: residentImmigrationPolicy(input.immigration),
        requestId: 'seed-resident-immigration-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  if (input.creditV2) {
    if (!world.bank) throw Error('credit-v2-requires-a-town-bank');
    world = applyWorldEvent(
      world,
      startTimeWeightedDepositAccrualEvent({
        projection: world,
        requestId: 'seed-credit-v2',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  }
  const safeguards = townSafeguardsPolicy(input, definition, world);
  if (safeguards)
    world = applyWorldEvent(
      world,
      enableTownSafeguardsEvent({
        projection: world,
        policy: safeguards,
        requestId: 'seed-town-safeguards-v1',
        simulationId: 'manifest-seed',
        nextSequence: 1,
      }),
    );
  world = foundW2aWorldSlices(world, definition, enabledW2aFeaturesOfDefinition(definition));
  world = foundW2bWorldSlices(world, definition);
  world = foundW3CityWorldSlices(world, definition, enabledW3FeaturesOfDefinition(definition));
  // opening-tenure-v1: the opening's home titles, registered as the town opens.
  world = foundOpeningTitles(world, definition);
  // standing-crops-v1 (P2-2): opening standing crops on leased farmland parcels.
  if (definition.gen2?.standingCrops !== undefined)
    world = writeStandingCrops(
      world,
      initialStandingCropsState(definition.gen2.standingCrops, world.clock.now),
    );
  // work-proficiency-v1: the opening's owners and hands already know their trade.
  world = foundOpeningPractice(world, definition);
  // equipment-depreciation-v1: the opening firms' equipment, valued as the town opens.
  world = foundOpeningEquipment(world, definition);
  // W4 Wave 0 seam (RFC W4 §6 S8): the one founding call point; a town without W4 keys is unchanged.
  const enabledW4Features = enabledW4FeaturesOfDefinition(definition);
  world = foundW4WorldSlices(world, definition, enabledW4Features);
  const brainTiers = brainTierPolicyOf({ enabledW4Features, definition });
  const scaleEnginePolicy = scaleEnginePolicyOf({ enabledW4Features, definition });
  const strictBodyPolicy = enabledPolicy(input.body, TOWN_BODY_TERMS.body);
  if (input.bodyInputV2 === true && strictBodyPolicy === undefined)
    throw new Error('body-input-v2-requires-body');
  const bodyPolicy =
    strictBodyPolicy === undefined || input.bodyInputV2 !== true
      ? strictBodyPolicy
      : { ...strictBodyPolicy, inputTolerance: BODY_INPUT_TOLERANCE_V2 };
  // W5 Wave 0 seam (RFC W5 §6 S8): the founding-time policies and the one founding call point. A
  // town without a W5 key keeps the same world object and the same manifest bytes.
  const w5Policy = {
    ...(input.bankDistributionGuard === true
      ? { bankDistribution: { version: BANK_DISTRIBUTION_POLICY_VERSION } }
      : {}),
    ...(input.engine === undefined ? {} : { scaleEngine: { version: input.engine } }),
  };
  const enabledW5Features = enabledW5FeaturesOf({
    definition,
    policy: { ...w5Policy, ...(bodyPolicy ? { body: bodyPolicy } : {}) },
  });
  world = foundCivWorldSlices(world, definition, enabledW5Features);
  // gen2 scheduling (wake-window-v1): a founding policy from the definition's terms only, with
  // an explicit founding override of the lookahead when given.
  const schedulingPolicy = gen2SchedulingPolicy(
    definition.gen2?.scheduling,
    input.wakeGrid === true,
    input.wakeLookaheadMs,
  );
  const routinesBase = enabledPolicy(input.routines, TOWN_BODY_TERMS.routines);
  // habit-v2 (gen2): a town whose definition carries habits lets residents write buy habits.
  const routinesPolicy =
    routinesBase === undefined ||
    definition.gen2?.habits === undefined ||
    routinesBase.kinds.includes('buy')
      ? routinesBase
      : { ...routinesBase, kinds: [...routinesBase.kinds, 'buy' as const] };
  const interruptsBase = enabledPolicy(input.interrupts, TOWN_BODY_TERMS.interrupts);
  // interrupt-filter-v1: the definition's filter becomes the sleep-delivery policy (W2a soak §6.2).
  const interruptFilterSeed = enabledW2aFeaturesOfDefinition(definition).includes(
    'interrupt-filter-v1',
  )
    ? definition.w2?.interruptFilter
    : undefined;
  const interruptsPolicy =
    interruptsBase === undefined || interruptFilterSeed === undefined
      ? interruptsBase
      : {
          ...interruptsBase,
          interruptFilter: interruptFilterPolicyForTown(interruptFilterSeed, founders),
        };
  const readableTimePolicy = enabledPolicy(input.readableTime, TOWN_BODY_TERMS.readableTime);
  const nearbyPolicy = enabledPolicy(input.nearby, TOWN_LIFE_TERMS.nearby);
  // resident-mood-v3 is the definition's choice (gen2.mood): the same terms, the social factors on.
  const moodV1 = enabledPolicy(input.mood, TOWN_LIFE_TERMS.mood);
  const moodPolicy: OpenAgentMoodPolicy | undefined =
    moodV1 !== undefined && definition.gen2?.mood !== undefined
      ? { ...moodV1, version: RESIDENT_MOOD_V3_POLICY_VERSION }
      : moodV1;
  const cityLedgersPolicy = enabledPolicy(input.cityLedgers, TOWN_LIFE_TERMS.cityLedgers);
  const attestedReviewsPolicy = enabledPolicy(
    input.attestedReviews,
    TOWN_LIFE_TERMS.attestedReviews,
  );
  const followPolicy = enabledPolicy(input.follow, TOWN_LIFE_TERMS.follow);
  const householdPolicy = enabledPolicy(input.household, TOWN_LIFE_TERMS.household);
  const appointmentsPolicy = enabledPolicy(input.appointments, TOWN_APPOINTMENTS);
  const socialNeedPolicy = enabledPolicy(input.socialNeed, TOWN_SOCIAL_NEED);
  const tieredHistoryPolicy = enabledPolicy(input.tieredHistory, TOWN_TIERED_HISTORY);
  // Generation 2 (track ②): the definition's clauses are the switch. Overhearing is a property of
  // face-to-face talk, so a town without nearby has none to hear.
  const gen2 = definition?.gen2;
  const overhearingPolicy: OpenAgentOverhearingPolicy | undefined =
    gen2?.overhearing === undefined || nearbyPolicy === undefined
      ? undefined
      : { ...gen2.overhearing };
  const stakesFeedPolicy: OpenAgentStakesFeedPolicy | undefined =
    gen2?.stakesFeed === undefined ? undefined : { ...gen2.stakesFeed };
  const perceptionPolicy: OpenAgentPerceptionPolicy | undefined =
    gen2?.perception === undefined ? undefined : { version: RESIDENT_PERCEPTION_POLICY_VERSION };
  const lifeSchedulerPolicy: OpenAgentLifeSchedulerPolicy | undefined =
    gen2?.lifeScheduler === undefined ? undefined : { version: LIFE_SCHEDULER_POLICY_VERSION };
  const temperamentPolicy: OpenAgentTemperamentPolicy | undefined =
    gen2?.temperament === undefined ? undefined : { version: RESIDENT_TEMPERAMENT_POLICY_VERSION };
  const intentionsPolicy: OpenAgentIntentionsPolicy | undefined =
    gen2?.intentions === undefined ? undefined : { version: RESIDENT_INTENTIONS_POLICY_VERSION };
  const balanceOfPaymentsPolicy = enabledPolicy(
    input.balanceOfPayments,
    BALANCE_OF_PAYMENTS_POLICY,
  );
  if (balanceOfPaymentsPolicy) assertBalanceOfPaymentsPolicy(balanceOfPaymentsPolicy);
  if (
    definition.spatial.layout === 'explicit-areas' &&
    definition.spatial.version === TOWN_ROAD_NETWORK_VERSION &&
    world.streetFootfall === undefined
  )
    world = { ...world, streetFootfall: createStreetFootfallState() };
  return {
    ...(groupControlEnabled ? { groupControlPolicy: GROUP_CONTROL_POLICY } : {}),
    ...(input.societyKernel === false
      ? {}
      : {
          societyKernelPolicy: societyKernelPolicy(count),
          ...(input.enterprisePrograms === true || input.programActions === true
            ? {
                programActionsPolicy: input.enterprisePrograms
                  ? ENTERPRISE_PROGRAM_ACTIONS_POLICY
                  : PROGRAM_ACTIONS_POLICY,
              }
            : {}),
          ...(input.resourceControl === false
            ? {}
            : { resourceControlPolicy: RESOURCE_CONTROL_POLICY }),
          ...(input.programConditions === false
            ? {}
            : { programConditionsPolicy: PROGRAM_CONDITIONS_POLICY }),
          ...(input.collectives === false ? {} : { collectivesPolicy: COLLECTIVES_POLICY }),
        }),
    ...(input.publicRegistries ? { publicRegistriesPolicy: PUBLIC_REGISTRIES_POLICY } : {}),
    ...(input.townArchive ? { townArchivePolicy: TOWN_ARCHIVE_POLICY } : {}),
    ...(balanceOfPaymentsPolicy ? { balanceOfPaymentsPolicy } : {}),
    ...(definition.w1 === undefined
      ? {}
      : { enabledW1Features: enabledW1FeaturesOfDefinition(definition) }),
    ...(enabledW2aFeaturesOfDefinition(definition).length === 0
      ? {}
      : { enabledW2aFeatures: enabledW2aFeaturesOfDefinition(definition) }),
    ...(enabledW2bFeaturesOfDefinition(definition).length === 0
      ? {}
      : { enabledW2bFeatures: enabledW2bFeaturesOfDefinition(definition) }),
    ...(enabledW3FeaturesOfDefinition(definition).length === 0
      ? {}
      : { enabledW3Features: enabledW3FeaturesOfDefinition(definition) }),
    ...(enabledW4Features.length === 0 ? {} : { enabledW4Features }),
    ...(enabledW5Features.length === 0 ? {} : { enabledW5Features }),
    ...(enabledG2FeaturesOf(definition).length === 0
      ? {}
      : { enabledG2Features: enabledG2FeaturesOf(definition) }),
    ...(enabledIndustryFeaturesOfDefinition(definition).length === 0
      ? {}
      : { enabledIndustryFeatures: enabledIndustryFeaturesOfDefinition(definition) }),
    ...(definition.industry === undefined
      ? {}
      : { industryCatalog: industryCatalogFreezeOf(definition)! }),
    ...(scaleEnginePolicy === undefined ? {} : { scaleEnginePolicy }),
    ...(input.journalGroupCommit === true
      ? { journalPolicy: { version: JOURNAL_GROUP_COMMIT_VERSION } }
      : {}),
    schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
    simulationId: input.simulationId ?? 'open-town',
    seed,
    policy: {
      ...(input.policy ??
        (rhythm
          ? {
              ...DEFAULT_OPEN_AGENT_POLICY,
              freeActivityIntervalMs: rhythm.freeActivityIntervalMs,
              opportunityCadenceMs: rhythm.opportunityCadenceMs,
            }
          : DEFAULT_OPEN_AGENT_POLICY)),
      ...(input.wakeStepGuardrail === undefined
        ? {}
        : { maxCallsPerTurn: input.wakeStepGuardrail }),
      ...(input.messagePacing ? { messageWake: RESIDENT_MESSAGE_PACING_POLICY } : {}),
      ...(input.addressedWake ? { addressedWake: RESIDENT_ADDRESSED_WAKE_POLICY } : {}),
      ...(input.wakeGrid ? { wakeGrid: RESIDENT_WAKE_GRID_POLICY } : {}),
      ...(input.scheduleOrder === undefined
        ? {}
        : {
            scheduleOrder: {
              version: SCHEDULE_ORDER_POLICY_VERSION,
              order: input.scheduleOrder.order,
              seed: input.scheduleOrder.seed ?? seed,
            },
          }),
      ...(input.residentMemory ? { memory: RESIDENT_MEMORY_POLICY } : {}),
      ...(bodyPolicy ? { body: bodyPolicy } : {}),
      ...(routinesPolicy ? { routines: routinesPolicy } : {}),
      ...(interruptsPolicy ? { interrupts: interruptsPolicy } : {}),
      ...(readableTimePolicy ? { readableTime: readableTimePolicy } : {}),
      ...(nearbyPolicy ? { nearby: nearbyPolicy } : {}),
      ...(moodPolicy ? { mood: moodPolicy } : {}),
      ...(cityLedgersPolicy ? { cityLedgers: cityLedgersPolicy } : {}),
      ...(attestedReviewsPolicy ? { attestedReviews: attestedReviewsPolicy } : {}),
      ...(followPolicy ? { follow: followPolicy } : {}),
      ...(householdPolicy ? { household: householdPolicy } : {}),
      ...(appointmentsPolicy ? { appointments: appointmentsPolicy } : {}),
      ...(socialNeedPolicy ? { socialNeed: socialNeedPolicy } : {}),
      ...(tieredHistoryPolicy ? { tieredHistory: tieredHistoryPolicy } : {}),
      ...(overhearingPolicy ? { overhearing: overhearingPolicy } : {}),
      ...(stakesFeedPolicy ? { stakesFeed: stakesFeedPolicy } : {}),
      ...(perceptionPolicy ? { perception: perceptionPolicy } : {}),
      ...(lifeSchedulerPolicy ? { lifeScheduler: lifeSchedulerPolicy } : {}),
      ...(temperamentPolicy ? { temperament: temperamentPolicy } : {}),
      ...(intentionsPolicy ? { intentions: intentionsPolicy } : {}),
      // heterogeneous-brain-v1 tiers only a town with the interrupt hook (`--life`): the guaranteed
      // promotion (AC5) rides on it, so a town founded without interrupts runs untiered.
      ...(brainTiers === undefined || interruptsPolicy === undefined ? {} : { brainTiers }),
      ...w5Policy,
      ...schedulingPolicy,
    },
    ...(rhythm ? { rhythm, initialization } : {}),
    informationPolicy: DEFAULT_INFORMATION_POLICY,
    ...(input.life === false
      ? {}
      : {
          communicationPolicy: COMMUNICATION_POLICY,
          collaborationPolicy: COLLABORATION_POLICY,
        }),
    cognitionVersion,
    // Computed from the world as the town reads it back (the journal persists stable JSON, which
    // orders every record's keys): policy inputs that follow record order, such as the
    // population's education scores, then agree on open whatever order founding wrote them in.
    worldPolicies: serializableWorldPolicy(
      seed,
      JSON.parse(stableJson(world)) as WorldProjection,
      rhythm,
      undefined,
      definition,
    ),
    initialWorld: world,
    ...(householdPolicy === undefined ? {} : openingHouseholdsOf(definition, world.clock.now)),
    residents: founders.map((founder) => ({
      id: founder.id,
      displayName: founder.displayName,
      background: founder.background,
      ...(founder.acquaintances === undefined ? {} : { acquaintances: founder.acquaintances }),
    })),
    ...(recordsDefinition ? { townDefinition: definition } : {}),
    provenance: {
      ...(recordsDefinition ? { townDefinition: townDefinitionReference(definition) } : {}),
      ...(outsidePortV3Commands ? { outsidePortV3: OUTSIDE_PORT_V3_COMMANDS_PROVENANCE } : {}),
      // A founding override of the definition's wake window, kept so a recorded town says why
      // its policy differs from the definition's terms (only when given; old manifests have none).
      ...(input.wakeLookaheadMs === undefined
        ? {}
        : { wakeLookaheadMs: String(input.wakeLookaheadMs) }),
      // money-cents-v1: every amount this town records is whole cents.
      money: MONEY_UNIT,
      rejectedActionRing: WORLD_REJECTED_ACTION_RING_VERSION,
      ...(input.materialGrowth
        ? {
            materialExpertise: MATERIAL_EXPERTISE_POLICY.version,
            materialRegrowth: MATERIAL_REGROWTH_POLICY.version,
          }
        : {}),
      ...(input.economy
        ? {
            economyShape: OPEN_SOCIETY_ECONOMY_SHAPE_VERSION,
            initialTreasury: String(treasury),
            outsideMarket: input.economy.outsideMarket,
          }
        : {}),
      ...(input.publicLabor
        ? {
            publicLabor: input.publicServices
              ? PUBLIC_LABOR_PAID_AS_EARNED_POLICY.version
              : PUBLIC_LABOR_POLICY.version,
            publicLaborBody: 'resident-public-labor-body-v1',
            publicLaborFunding: input.publicServices
              ? PUBLIC_LABOR_PAID_AS_EARNED_POLICY.funding
              : 'treasury-prefunded-gross-wage',
          }
        : {}),
      inventoryRequestPrecision: INVENTORY_REQUEST_PRECISION.version,
      ...(premisesEnabled && input.facilityUse !== false
        ? { facilityUse: PREMISES_FACILITY_USE_POLICY.version }
        : {}),
      ...(premisesEnabled
        ? {
            premises: PREMISES_POLICY_VERSION,
            publicConstructionUse: PUBLIC_LAND_USE_POLICY.version,
            constructionSites: CONSTRUCTION_SITE_SEED_VERSION,
          }
        : {}),
      ...(materialsEnabled
        ? { materials: materialsPolicy.version, processing: 'resident-processing-v1' }
        : {}),
      ...(groupControlEnabled ? { groupControl: GROUP_CONTROL_POLICY.version } : {}),
      ...(input.publicHousing ? { publicHousing: 'resident-public-housing-v1' } : {}),
      ...(input.housingOccupancy ? { housingOccupancy: 'resident-housing-occupancy-v1' } : {}),
      ...(input.physicalHousingRest
        ? { physicalHousingRest: PHYSICAL_HOUSING_REST_POLICY.version }
        : {}),
      ...(input.premisesPrincipals
        ? { premisesPrincipals: 'premises-resource-principals-v2' }
        : {}),
      ...(input.resourcePrincipals ? { resourcePrincipals: 'resource-principals-v2' } : {}),
      ...(input.housingChoice ? { housingChoice: 'resident-housing-choice-v1' } : {}),
      ...(input.publicEmployment
        ? { publicEmployment: 'resident-public-employment-rules-v1' }
        : {}),
      ...(input.publicGovernance
        ? {
            publicGovernance: PUBLIC_GOVERNANCE_POLICY.version,
            publicGrant: 'open-town-public-grant-v1',
            ...(input.publicPayments ? { publicPayments: PUBLIC_PAYMENTS_GRANT.version } : {}),
            ...(input.publicOffices
              ? {
                  publicOffices: publicOfficesPolicy(
                    definition.scale?.offices,
                    input.officeChecks ? townOfficeChecks(definition) : undefined,
                    input.officeNotice
                      ? (definition.scale?.officeNotice ?? TOWN_PHASE_B_TERMS.officeNotice)
                      : undefined,
                  ).version,
                  publicBankRates: PUBLIC_BANK_RATES_POLICY.version,
                  ...(input.officeNotice ? { officeNotice: PUBLIC_OFFICES_NOTICE_VERSION } : {}),
                }
              : {}),
            ...(input.liveElectorate ? { liveElectorate: LIVE_ELECTORATE_VERSION } : {}),
          }
        : {}),
      ...(input.physicalProduction
        ? {
            physicalProduction: 'resident-extraction-v1',
            materialSourceSeed: EXTRACTION_SEED_VERSION,
          }
        : {}),
      ...(input.elapsedRest
        ? {
            elapsedRest: RESIDENT_REST_POLICY.version,
            elapsedPhysiology: RESIDENT_REST_POLICY.physiologyVersion,
          }
        : {}),
      ...(input.elapsedLabor
        ? {
            elapsedLabor: RESIDENT_LABOR_POLICY.version,
            earnedPayroll: 'enterprise-earned-payroll-v1',
            withholding: 'labor-reference-period-withholding-v1',
            employmentOpportunityCost: 'education-opportunity-cost-v3',
          }
        : {}),
      ...(input.educationAuthority
        ? { educationAuthority: 'resident-education-authority-v1' }
        : {}),
      ...(input.productiveEmployment
        ? {
            productiveEmployment: 'resident-productive-employment-v1',
            productivePhysiology: 'resident-productive-physiology-v1',
            productionEmployment: 'enterprise-production-employment-v1',
          }
        : {}),
      ...(input.elapsedStudy
        ? {
            elapsedStudy: ELAPSED_STUDY_POLICY.version,
            studySource: 'scenario-education-course-v1',
          }
        : {}),
      ...(input.societyKernel === false || input.resourceControl === false
        ? {}
        : {
            resourceControl: RESOURCE_CONTROL_POLICY.version,
            enterpriseControl: ENTERPRISE_CONTROL_VERSION,
          }),
      ...(input.societyKernel === false
        ? {}
        : {
            societyKernel: SOCIETY_KERNEL_POLICY.version,
            sharedRecords: SOCIETY_KERNEL_POLICY.records.version,
            coordination: SOCIETY_KERNEL_POLICY.coordination.version,
            rulebook: SOCIETY_RULEBOOK_VERSION,
          }),
      ...(input.immigration ? { immigration: RESIDENT_IMMIGRATION_VERSION } : {}),
      ...(input.outsideTrader
        ? {
            // The policy the outside actually runs (v2 when the town opted into it).
            outsideTrader: input.outsideTraderV2
              ? OUTSIDE_MARKET_TRADER_V2_VERSION
              : OUTSIDE_MARKET_TRADER_VERSION,
            ...(input.outsideDirectionalFee
              ? {
                  outsideDirectionalFee: OUTSIDE_DIRECTIONAL_FEE_VERSION,
                  externalMarketLiquidity: 'external-market-liquidity-v2',
                }
              : {}),
          }
        : {}),
      ...(input.creditV2 ? { credit: CREDIT_V2_RISK_POLICY.version } : {}),
      ...(safeguards
        ? {
            townSafeguards: TOWN_SAFEGUARDS_VERSION,
            ...(safeguards.twap ? { ammTwap: safeguards.twap.policyVersion } : {}),
            ...(safeguards.externalTrade
              ? {
                  externalTrade: safeguards.externalTrade.policyVersion,
                  externalTradeAnchor: safeguards.externalTrade.referenceAnchor,
                }
              : {}),
            ...(safeguards.ammExecution ? { ammExecution: safeguards.ammExecution } : {}),
            ...(safeguards.priceIndex ? { priceIndex: safeguards.priceIndex.policyVersion } : {}),
            ...(safeguards.enterpriseClosureTax
              ? { enterpriseClosureTax: safeguards.enterpriseClosureTax.version }
              : {}),
            ...(safeguards.liquidAssets ? { liquidAssets: safeguards.liquidAssets.version } : {}),
          }
        : {}),
      ...(input.vitality
        ? {
            vitality: RESIDENT_VITALITY_VERSION,
            exitPreservation: RESIDENT_EXIT_PRESERVATION_POLICY.version,
          }
        : {}),
      ...(input.openResidence ? { openResidence: PREMISES_OPEN_RESIDENCE_POLICY.version } : {}),
      ...(input.townFacilities ? { townFacilities: TOWN_FACILITIES_POLICY.version } : {}),
      ...(input.residentProducts ? { residentProducts: RESIDENT_PRODUCTS_VERSION } : {}),
      ...(input.openLabor ? { openLabor: OPEN_LABOR_VERSION } : {}),
      ...(input.skilledWork ? { skilledWork: SKILLED_WORK_POLICY.version } : {}),
      ...(input.publicRegistries ? { publicRegistries: PUBLIC_REGISTRIES_POLICY.version } : {}),
      ...(input.marketStreet ? { marketStreet: MARKET_STREET_POLICY.version } : {}),
      ...(input.courts
        ? {
            courts: townCourtsPolicy(
              definition.scale?.courts,
              input.courtChecks ? TOWN_COURTS_CHECKED_VERSION : undefined,
            ).version,
          }
        : {}),
      ...(input.townArchive ? { townArchive: TOWN_ARCHIVE_POLICY.version } : {}),
      ...(input.residentProvision
        ? { residentProvision: RESIDENT_DRIVEN_PROVISION_POLICY.version }
        : {}),
      ...(input.residentSpending
        ? { residentSpending: RESIDENT_PUBLIC_SPENDING_POLICY.version }
        : {}),
      ...(input.transit
        ? {
            transit: publicTransitPolicy(
              definition.scale?.transit,
              input.transitDemand ? PUBLIC_TRANSIT_DEMAND_VERSION : undefined,
            ).version,
          }
        : {}),
      ...(input.transitRideCancel ? { transitRideCancel: PUBLIC_TRANSIT_RIDE_CANCEL_VERSION } : {}),
      ...(input.publicServices
        ? {
            publicServices: publicServicesPolicy(definition.scale?.publicServices).version,
            ...(input.publicServiceProvision
              ? {
                  publicServiceProvision: PUBLIC_SERVICE_PROVISION_VERSION,
                  publicLaborProvision: 'resident-public-labor-v4',
                }
              : {}),
          }
        : {}),
      ...(input.logistics ? { logistics: TOWN_LOGISTICS_POLICY.version } : {}),
      ...layout.provenance,
      mode: 'experimental-open-agent',
      worldPolicyAdapter: rhythm ? 'resident-natural-day-adapter-v1' : 'canonical-world-adapter-v1',
      ...(rhythm
        ? {
            rhythm: rhythm.version,
            initialization:
              population.kind === 'explicit'
                ? EXPLICIT_RESIDENTS_VERSION
                : RESIDENT_INITIALIZATION_VERSION,
            laborPay: 'labor-proportional-pay-v1',
          }
        : {}),
      attention: 'resident-attention-v2',
      reading: 'resident-original-reading-v2',
      settlement: input.orderSettlement ? ORDER_SETTLEMENT_POLICY.version : 'order-settlement-v1',
      context: 'open-agent-context-v1',
      capabilityCatalog: openCapabilityCatalogVersion({
        residentMemoryV2: enabledG2FeaturesOf(definition).includes('resident-memory-v2'),
        residentIntentions: enabledG2FeaturesOf(definition).includes('resident-intentions-v1'),
        residentTemperament: enabledG2FeaturesOf(definition).includes('resident-temperament-v1'),
        residentAssociativeRecall: enabledG2FeaturesOf(definition).includes(
          'resident-associative-recall',
        ),
        residentExperienceGraph: enabledG2FeaturesOf(definition).includes(
          'resident-experience-graph',
        ),
        balanceOfPayments: balanceOfPaymentsPolicy !== undefined,
      }),
      cognition: cognitionVersion,
      information: DEFAULT_INFORMATION_POLICY.version,
      ...(input.life === false
        ? {}
        : {
            communication: COMMUNICATION_POLICY.version,
            collaboration: COLLABORATION_POLICY.version,
            commerce: COMMERCE_POLICY.version,
            ...(input.enterpriseSellers
              ? { enterpriseSellers: ENTERPRISE_SELLERS_POLICY.version }
              : {}),
            ...(input.counterSales ? { counter: COUNTER_POLICY.version } : {}),
          }),
      scheduler: 'open-simulation-round-robin-v1',
      initialBackground:
        population.kind === 'explicit'
          ? EXPLICIT_RESIDENTS_VERSION
          : continuity
            ? RESIDENT_INITIALIZATION_VERSION
            : 'explicit-template-v1-not-lived-memory',
      transport: RESIDENT_CLI_VERSION,
      residentSkill:
        balanceOfPaymentsPolicy === undefined
          ? RESIDENT_SKILL_VERSION
          : RESIDENT_SKILL_VERSION_BALANCE_OF_PAYMENTS,
      ...(input.societyKernel === false || input.programConditions === false
        ? {}
        : { programConditions: PROGRAM_CONDITIONS_POLICY.version }),
      ...(input.societyKernel !== false &&
      (input.enterprisePrograms === true || input.programActions === true)
        ? {
            programActions: input.enterprisePrograms
              ? ENTERPRISE_PROGRAM_ACTIONS_POLICY.version
              : PROGRAM_ACTIONS_POLICY.version,
            programExecution: PROGRAM_ACTIONS_POLICY.execution,
          }
        : {}),
      ...(commonAccountsEnabled ? { commonAccounts: COMMON_ACCOUNTS_POLICY.version } : {}),
      ...(input.societyKernel === false || input.collectives === false
        ? {}
        : { collectives: COLLECTIVES_POLICY.version }),
      capabilityBoundaries: 'resident-capability-boundaries-v1',
      ...(input.cityChannels === false ? {} : { cityChannels: CITY_CHANNELS_VERSION }),
      documentIndex: 'document-index-v1',
      documentMetadata: DOCUMENT_METADATA_POLICY.version,
    },
  };
}
/**
 * Each seeded good with what the engine does with it: satiety when eaten (the town's eat policy)
 * and utility when consumed (consumable final goods only; a durable good's utility lasts its
 * lifetime and is not carried into a product).
 */
function seededGoodEffects(policies: WorldCommandPolicies) {
  return Object.fromEntries(
    requireGoodsCatalog(policies).goods.map((c) => {
      const rule = policies.consumption?.rules[c.name];
      return [
        c.name,
        {
          satiety: policies.satietyRecoveryByCommodity[c.name] ?? 0,
          utility: rule?.kind === 'consumable' ? rule.utilityPoints : 0,
        },
      ];
    }),
  );
}
/**
 * outside-market-trader-v1 founding prices: every seeded good keeps its seeded reserve of goods,
 * and its currency reserve is set so its spot price is its value-added reference price, derived
 * from the seeded recipes (`deriveValueAddedReferencePrices`): a recipe output is worth at least
 * its inputs plus the policy premium. Goods no recipe makes keep their seeded price.
 */
export function valueAddedPools<
  T extends { commodity: string; commodityReserve: number; currencyReserve: number },
>(pools: readonly T[], definition: Pick<TownDefinition, 'economy' | 'materials'>): T[] {
  const prices = deriveValueAddedReferencePrices({
    basePrices: Object.fromEntries(
      pools.map((pool) => [pool.commodity, pool.currencyReserve / pool.commodityReserve]),
    ),
    recipes: materialsPolicyOf(definition).recipes,
    premium: requireOutsideTraderTerms(definition).valueAddedPremium,
  });
  return pools.map((pool) => ({
    ...pool,
    currencyReserve: roundCents(prices[pool.commodity]! * pool.commodityReserve),
  }));
}
/** One parameter record for resident-immigration-v1: evaluated once per simulated day. */
export function residentImmigrationPolicy(
  limits: Pick<ResidentImmigrationPolicy, 'maxArrivalsPerInterval' | 'maxPopulation'>,
): ResidentImmigrationPolicy {
  return {
    version: RESIDENT_IMMIGRATION_VERSION,
    intervalMs: RESIDENT_RHYTHM_POLICY.dayLengthMs,
    maxArrivalsPerInterval: limits.maxArrivalsPerInterval,
    maxPopulation: limits.maxPopulation,
  };
}
/**
 * The residents at creation positions `first`..`first + count - 1` (0-based) as the town's own
 * newcomer generator (its definition's population terms) makes them: next IDs in the series,
 * generated backgrounds (template backgrounds in towns without continuity), no acquaintances, the
 * generated schooling and cash and a full body. O(first + count): the seeded draws are sequential.
 */
export function generatedNewcomers(
  manifest: Pick<OpenSocietyManifest, 'seed' | 'rhythm'>,
  definition: TownDefinition,
  first: number,
  count: number,
) {
  return generatedArrivals(definition, {
    seed: manifest.seed,
    first,
    count,
    physiologyMaximum: manifest.rhythm?.physiologyMaximum,
  }).map((founder) => ({
    identity: {
      id: founder.id,
      displayName: founder.displayName,
      background: founder.background,
      ...(founder.acquaintances === undefined ? {} : { acquaintances: founder.acquaintances }),
    },
    seed: {
      physiology: founder.physiology,
      educationScore: founder.educationScore,
      balance: founder.balance,
      residentialTier: founder.residentialTier,
    },
  }));
}
/**
 * public-services-v1 founding terms (`foundingPublicServicesTerms`): public wages from the town's
 * occupations per labor reference period, the care fee from its treatment cost, and the public
 * share and per-settlement admissions from its definition's institutions.
 */
function foundingPublicServices(
  policies: WorldCommandPolicies,
  at: number,
  settlements: number,
  founding: PublicServicesFoundingTerms,
  /** The definition's public services scale; absent: public-services-v1. */
  scale?: PublicServicesScale,
  /** public-service-provision-v1: the town's posts; absent: services as before. */
  provision?: PublicServiceProvisionTerms,
) {
  const occupations = requireOccupationCatalog(policies);
  return createPublicServicesState({
    at,
    occupations,
    ...(scale ? { scale } : {}),
    ...(provision ? { provision } : {}),
    terms: foundingPublicServicesTerms({
      founding,
      occupations,
      wagePerReferencePeriod: (name) => policies.wageCalculator(name),
      referenceSeconds:
        policies.laborPay?.referenceSeconds ?? RESIDENT_RHYTHM_POLICY.wagePeriodSeconds,
      treatmentCostPerSecond: policies.seeDoctor?.treatmentCost?.currencyCostPerSecond ?? 0,
      settlements,
    }),
  });
}
/** Public recruitment opens the recruitment cycle's places as the town's definition says. */
function foundingPublicHiring(
  policies: WorldCommandPolicies,
  founding: PublicEmploymentFoundingTerms,
  settlements: number,
): WorldCommandPolicies {
  const application = policies.jobApplication;
  if (!application?.recruitmentCycle) return policies;
  return {
    ...policies,
    jobApplication: {
      ...application,
      recruitmentCycle: foundingRecruitmentCycle(
        application.recruitmentCycle,
        founding,
        settlements,
      ),
    },
  };
}
/**
 * The definition holds the terms of everything this founding enables: an institution, market
 * regime or feature without terms in the town's definition refuses here, before anything is
 * founded (`town-definition-lacks-terms:<part>.<entry>`, or an unsupported feature version).
 */
function assertDefinitionCovers(
  definition: TownDefinition,
  input: Parameters<typeof createOpenSocietyManifest>[0],
) {
  if (input.publicOffices) requireInstitutionTerms(definition, 'offices');
  if (input.courts) requireInstitutionTerms(definition, 'courts');
  if (input.transit) requireInstitutionTerms(definition, 'transit');
  if (input.logistics) requireInstitutionTerms(definition, 'logistics');
  if (input.publicServices) requireInstitutionTerms(definition, 'publicServices');
  if (input.publicEmployment) requireInstitutionTerms(definition, 'publicEmployment');
  if (input.openLabor) requireOpenLaborTerms(definition);
  if (input.outsideTrader) requireOutsideTraderTerms(definition);
  for (const key of openTownFeatures({
    publicGovernance: input.publicGovernance === true,
    residentCommerce: input.life !== false,
  }))
    requireFeatureTerms(definition, key);
}
import {
  PUBLIC_GOVERNANCE_POLICY,
  PUBLIC_PAYMENTS_GRANT,
  createPublicCourtsState,
  publicOfficesPolicy,
  townCourtsPolicy,
} from '@aivilization/governance';
import { initialPublicBank, PUBLIC_BANK_RATES_POLICY } from '@aivilization/credit';
import { publicBankWorldPolicies } from '@aivilization/world';
import { seedPublicGovernance } from './publicGovernancePolicy';
import { createPublicReliefState, RESIDENT_DRIVEN_PROVISION_POLICY } from '@aivilization/society';
import {
  createInitialTownGovernanceState,
  foundingPublicBudget,
  RESIDENT_PUBLIC_SPENDING_POLICY,
} from '@aivilization/society';
import {
  canonicalAutoCounterOfferId,
  createInitialLeisureState,
  createInitialStateOwnedState,
  createInitialTownRules,
  publicReliefWorldPolicies,
  resolveEnterpriseTradingPlaceId,
  writeLeisureState,
  writeStateOwnedState,
  withOpeningEnterpriseOperatingPolicies,
  withStateOwnedOperatingPolicies,
  writeTownRulesState,
  type TownRuleValue,
} from '@aivilization/world';
import { enableOutsideTraderEvent } from '@aivilization/world';
import { OUTSIDE_PORT_V3_COMMANDS_PROVENANCE } from '@aivilization/world';
import {
  deriveValueAddedReferencePrices,
  OUTSIDE_MARKET_TRADER_VERSION,
} from '@aivilization/economy';
import { PUBLIC_REGISTRIES_POLICY } from './publicRegistries';
import { TOWN_ARCHIVE_POLICY } from './townArchive';
import {
  emptyResidentExitState,
  enableResidentVitalityEvent,
  RESIDENT_EXIT_PRESERVATION_POLICY,
} from '@aivilization/world';
import { RESIDENT_VITALITY_POLICY, RESIDENT_VITALITY_VERSION } from '@aivilization/society';
import {
  createPublicServicesState,
  foundingPublicServicesTerms,
  foundingRecruitmentCycle,
  PUBLIC_LABOR_PAID_AS_EARNED_POLICY,
  publicServicesPolicy,
  type PublicEmploymentFoundingTerms,
  type PublicServiceProvisionTerms,
  type PublicServicesScale,
  type PublicServicesFoundingTerms,
} from '@aivilization/society';
import {
  createTownLogisticsState,
  logisticsTermsForSettlements,
  TOWN_LOGISTICS_POLICY,
} from '@aivilization/society';
import {
  requireInstitutionTerms,
  requireOpenLaborTerms,
  requireOutsideTraderTerms,
} from '../townDefinitionTerms';
import { requireFeatureTerms } from '../experimentalFeatures';
import { OPEN_TOWN_COMMERCE_FEATURES, openTownFeatures } from './openTownFeatures';

/**
 * outside-directional-fee-v1: the definition's terms (else the phase B baseline), with the
 * definition's real liquidity ratio recorded so replay can check the v2 λ bound.
 */
export function townOutsideDirectionalFee(
  definition: Pick<TownDefinition, 'economy'>,
): OutsideDirectionalFeePolicy {
  return {
    ...(definition.economy.outsideDirectionalFee ?? TOWN_PHASE_B_TERMS.outsideDirectionalFee),
    maxLiquidityAdjustmentRatioPerCadence:
      definition.economy.outsideDirectionalFee?.maxLiquidityAdjustmentRatioPerCadence ??
      definition.economy.externalMarket.maxAdjustmentRatioPerCadence,
  };
}

/** public-offices-v3 checks: the definition's (`scale.officeChecks`), else the baseline. */
export function townOfficeChecks(definition: Pick<TownDefinition, 'scale'>): OfficeChecks {
  return definition.scale?.officeChecks ?? { ...TOWN_SAFEGUARD_TERMS.officeChecks };
}
/**
 * The town-safeguards policy these founding flags enable, calibrated from the definition (its
 * `economy.twap`, `economy.priceIndexWinsor`, `economy.externalTrade` numbers) or, where it gives
 * none, the repository baseline. Undefined when no safeguard is enabled.
 */
export function townSafeguardsPolicy(
  input: Pick<
    Parameters<typeof createOpenSocietyManifest>[0],
    | 'ammTwap'
    | 'externalTradeV2'
    | 'ammExecution'
    | 'priceIndexWinsor'
    | 'enterpriseClosureTax'
    | 'liquidAssets'
  >,
  definition: Pick<TownDefinition, 'economy'>,
  world: Pick<WorldProjection, 'outsideTrader'>,
): TownSafeguardsPolicy | undefined {
  if (
    !input.ammTwap &&
    !input.externalTradeV2 &&
    !input.ammExecution &&
    !input.priceIndexWinsor &&
    !input.enterpriseClosureTax &&
    !input.liquidAssets
  )
    return undefined;
  const economy = definition.economy;
  const externalTrade = (): ExternalTradePolicyV2 => {
    const terms = economy.externalTrade;
    if (isExternalTradePolicyV2(terms)) return { ...terms };
    return {
      ...terms,
      policyVersion: EXTERNAL_TRADE_V2_VERSION,
      // The outside's reference when it trades (a price no resident can move), else the TWAP.
      referenceAnchor: world.outsideTrader ? 'outside-reference' : 'twap',
    };
  };
  return {
    version: TOWN_SAFEGUARDS_VERSION,
    ...(input.ammTwap ? { twap: { ...(economy.twap ?? TOWN_SAFEGUARD_TERMS.twap) } } : {}),
    ...(input.externalTradeV2 ? { externalTrade: externalTrade() } : {}),
    ...(input.ammExecution ? { ammExecution: AMM_EXECUTION_VERSION } : {}),
    ...(input.priceIndexWinsor
      ? {
          priceIndex: {
            ...(economy.priceIndexWinsor ?? TOWN_SAFEGUARD_TERMS.priceIndexWinsor),
          },
        }
      : {}),
    ...(input.enterpriseClosureTax
      ? { enterpriseClosureTax: { ...ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } }
      : {}),
    ...(input.liquidAssets ? { liquidAssets: { ...LIQUID_ASSET_ASSESSMENT_POLICY } } : {}),
  };
}
import {
  AMM_EXECUTION_VERSION,
  EXTERNAL_TRADE_V2_VERSION,
  isExternalTradePolicyV2,
  OUTSIDE_MARKET_TRADER_V2_VERSION,
  type ExternalTradePolicyV2,
} from '@aivilization/economy';
import { ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } from '@aivilization/enterprise';
import { CREDIT_V2_RISK_POLICY, LIQUID_ASSET_ASSESSMENT_POLICY } from '@aivilization/credit';
import {
  enableTownSafeguardsEvent,
  startTimeWeightedDepositAccrualEvent,
  TOWN_SAFEGUARDS_VERSION,
  type TownSafeguardsPolicy,
} from '@aivilization/world';
import { ORDER_SETTLEMENT_POLICY } from '@aivilization/commerce';
import { TOWN_COURTS_CHECKED_VERSION, type OfficeChecks } from '@aivilization/governance';
import { PUBLIC_TRANSIT_DEMAND_VERSION } from '@aivilization/society';
import { TOWN_SAFEGUARD_TERMS } from './townSafeguardTerms';

/**
 * The founding policy of gen2 scheduling (`wake-window-v1`) from the
 * definition's `gen2.scheduling` terms; nothing without them, so a gen1 town keeps the barrier
 * schedule. The window needs the wake grid; `assertOpenAgentPolicy` checks the spans against it.
 */
function gen2SchedulingPolicy(
  terms: Gen2SchedulingTerms | undefined,
  wakeGrid: boolean,
  wakeLookaheadMs: number | undefined,
): Pick<OpenAgentPolicy, 'wakeWindow'> {
  if (terms === undefined) {
    if (wakeLookaheadMs !== undefined) throw new Error('wake-lookahead-requires-wake-window');
    return {};
  }
  if (!wakeGrid) throw new Error('wake-window-requires-wake-grid');
  const lookaheadMs = wakeLookaheadMs ?? terms.wakeWindow.lookaheadMs;
  const { quantumMs } = RESIDENT_WAKE_GRID_POLICY;
  if (
    !Number.isSafeInteger(lookaheadMs) ||
    lookaheadMs < quantumMs ||
    lookaheadMs > 86_400_000 ||
    lookaheadMs % quantumMs !== 0
  )
    throw new Error('invalid-wake-lookahead');
  return {
    wakeWindow: {
      version: WAKE_WINDOW_POLICY_VERSION,
      lookaheadMs,
      holdAtPlace: terms.wakeWindow.holdAtPlace,
      openingSpreadMs: terms.wakeWindow.openingSpreadMs,
    },
  };
}

/** The opening's registered families, when it lists any (a generation-2 opening). */
function openingHouseholdsOf(
  definition: TownDefinition,
  at: number,
): { readonly initialHouseholds?: HouseholdRegistryState } {
  const registry = openingHouseholdRegistry(definition, at);
  return Object.keys(registry.partnerships).length === 0 && Object.keys(registry.kin).length === 0
    ? {}
    : { initialHouseholds: registry };
}
