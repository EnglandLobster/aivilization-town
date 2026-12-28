import { FEATURE_KEYS } from '@aivilization/world';
import type { HouseholdRegistryState } from './household/householdTypes';
import { openingHouseholdRegistry } from './household/openingHouseholds';
import {
  createStreetFootfallState,
  enablePhysicalHousingRestEvent,
  TOWN_ROAD_NETWORK_VERSION,
  WORLD_REJECTED_ACTION_RING_VERSION,
} from '@aivilization/world';
import { OPEN_LABOR_VERSION, PHYSICAL_HOUSING_REST_POLICY } from '@aivilization/society';
import { enableHousingOccupancyEvent } from '@aivilization/world';
import { publicHousingWorldPolicies, enablePublicHousingEvent } from '@aivilization/world';
import { enableHousingChoiceEvent } from '@aivilization/world';
import {
  enableOpenLaborEvent,
  enablePublicEmploymentEvent,
  openLaborWorldPolicies,
  publicEmploymentWorldPolicies,
} from '@aivilization/world';
import { enablePublicLaborEvent } from '@aivilization/world';
import { foundLandPrices, foundTownTraffic, settlementOf } from '@aivilization/world';
import { foundTownSettlement } from './settlement';
import {
  enableResidentStudyEvent,
  enableResidentLaborEvent,
  enableEducationAuthorityEvent,
  assertEducationAuthorityState,
} from '@aivilization/world';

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
  socialInsuranceTermsOf,
  initialStandingCropsState,
  writeStandingCrops,
} from '@aivilization/world';
import { interruptFilterPolicyForTown } from './interrupts/interruptFilter';
import { foundW3CityWorldSlices } from './city/founding';
import { EMPTY_AGREEMENTS_STATE } from '@aivilization/agreements';
import { foundOpeningTitles } from './housing/openingTenure';
import { foundTownLeases } from './housing/townLeases';
import { industryCatalogFreezeOf, withFirmBooksOpened } from '@aivilization/world';
import { foundOpeningEquipment } from './equipment';
import { foundOpeningPractice } from './workPractice';
import { foundW2aWorldSlices } from './w2aWorldFounding';
import { foundFederationWorldSlice } from './federation/founding';
import { foundMigrationWorldSlice } from './migration/founding';
import { countyG2FoundingSeed } from './countyG2Founding';
import { TOWN_TOOL_CONTRACT_SHA256 } from './aiNative/toolContract';
import { SOCIETY_RULEBOOK_VERSION } from './ruleDefinitions';
import { INVENTORY_REQUEST_PRECISION, MONEY_UNIT } from '@aivilization/economy';
import { RESIDENT_RHYTHM_POLICY, type ResidentRhythmPolicy } from '@aivilization/society';
import { applyResidentRhythm, applyResidentVitality } from './rhythmPolicy';
import {
  COMMERCE_POLICY,
  COUNTER_POLICY,
  ENTERPRISE_SELLERS_POLICY,
  MARKET_STREET_POLICY,
  emptyCommerceState,
} from '@aivilization/commerce';
import { CITY_CHANNELS_VERSION } from '@aivilization/content';
import { COUNTY_TOWN_2024_G2_DEFINITION } from '@aivilization/content/countyTown2024G2';
import {
  assertTownDefinition,
  DEFAULT_TOWN_MAX_RESIDENTS,
  foundingAccounts,
  foundingMarketPools,
  foundTownLayout,
  townDefinitionReference,
  townMaxResidents,
} from '@aivilization/world';
import { EXPLICIT_RESIDENTS_VERSION, foundingResidents, foundingWorld } from './townFounding';
import {
  DEFAULT_OPEN_AGENT_POLICY,
  RESIDENT_MESSAGE_PACING_POLICY,
  RESIDENT_WAKE_GRID_POLICY,
  RESIDENT_MEMORY_POLICY,
  type RESIDENT_BODY_POLICY_VERSION,
  type RESIDENT_INTERRUPTS_POLICY_VERSION,
  type RESIDENT_READABLE_TIME_POLICY_VERSION,
  type RESIDENT_ROUTINES_POLICY_VERSION,
  type RESIDENT_NEARBY_POLICY_VERSION,
  type RESIDENT_MOOD_POLICY_VERSION,
  type CITY_LEDGERS_POLICY_VERSION,
  type ATTESTED_REVIEWS_POLICY_VERSION,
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
  type OpenAgentHouseholdPolicy,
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
  type SCALE_ENGINE_V3_POLICY_VERSION,
  WAKE_WINDOW_POLICY_VERSION,
} from '@aivilization/agent-runtime';
import { DEFAULT_INFORMATION_POLICY, DOCUMENT_METADATA_POLICY } from '@aivilization/information';
import { CONTINUOUS_COGNITION_VERSION } from '@aivilization/memory';
import type {
  Gen2SchedulingTerms,
  TownDefinition,
  WorldCommandPolicies,
  WorldProjection,
} from '@aivilization/world';
import { createAivilizationWorldCommandPolicies } from '../aivilizationWorldPolicies';
import { OPEN_SOCIETY_SCHEMA_VERSION, type OpenSocietyManifest } from './types';
import { OPEN_CAPABILITY_CATALOG_VERSION } from './catalog';
import { stableJson } from './jsonCommitments';
import { TOWN_PHASE_B_TERMS } from './townPhaseBTerms';
import { TOWN_BODY_TERMS } from './townBodyTerms';
import { TOWN_SOCIAL_NEED, TOWN_LIFE_TERMS } from './townLifeTerms';
import { LIVE_ELECTORATE_VERSION, PUBLIC_OFFICES_NOTICE_VERSION } from '@aivilization/governance';
import {
  PUBLIC_GOVERNANCE_POLICY,
  PUBLIC_PAYMENTS_GRANT,
  publicOfficesPolicy,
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
  createInitialStateOwnedState,
  createInitialTownRules,
  publicReliefWorldPolicies,
  resolveEnterpriseTradingPlaceId,
  writeStateOwnedState,
  withOpeningEnterpriseOperatingPolicies,
  withStateOwnedOperatingPolicies,
  writeTownRulesState,
  type TownRuleValue,
} from '@aivilization/world';
import { OUTSIDE_PORT_COMMANDS_PROVENANCE } from '@aivilization/world';
import { PUBLIC_REGISTRIES_POLICY } from './publicRegistries';
import {
  emptyResidentExitState,
  enableResidentVitalityEvent,
  RESIDENT_EXIT_PRESERVATION_POLICY,
} from '@aivilization/world';
import { RESIDENT_VITALITY_POLICY, RESIDENT_VITALITY_VERSION } from '@aivilization/society';
import {
  foundingRecruitmentCycle,
  type PublicEmploymentFoundingTerms,
} from '@aivilization/society';
import {
  createTownLogisticsState,
  logisticsTermsForSettlements,
  TOWN_LOGISTICS_POLICY,
} from '@aivilization/society';
import { requireInstitutionTerms, requireOpenLaborTerms } from '../townDefinitionTerms';
import { requireFeatureTerms } from '../featureTerms';
import { AMM_EXECUTION_VERSION } from '@aivilization/economy';
import { ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY } from '@aivilization/enterprise';
import { CREDIT_RISK_POLICY, LIQUID_ASSET_ASSESSMENT_POLICY } from '@aivilization/credit';
import {
  enableTownSafeguardsEvent,
  startTimeWeightedDepositAccrualEvent,
  TOWN_SAFEGUARDS_VERSION,
  type TownSafeguardsPolicy,
} from '@aivilization/world';
import { ORDER_SETTLEMENT_POLICY } from '@aivilization/commerce';
import { type OfficeChecks } from '@aivilization/governance';
import { TOWN_SAFEGUARD_TERMS } from './townSafeguardTerms';

/**
 * The v0 resident bound (kept for every definition without `scale.capacity`, and as the default
 * for callers that have no definition). A definition may declare its own town and district bound;
 * `openSocietyMaxResidents` resolves it (RFC W1 D15).
 */
export const OPEN_SOCIETY_MAX_RESIDENTS = DEFAULT_TOWN_MAX_RESIDENTS;
/**
 * The world policies of an open town: assembled from its definition (`definition`), then shaped by
 * what the town has enabled in its world. `definition` has a default only as a convenience for
 * tests: the runtime and founding pass it explicitly.
 */
export function openWorldPolicies(
  seed: string,
  world: WorldProjection,
  rhythm?: ResidentRhythmPolicy,
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
) {
  assertEducationAuthorityState(world);
  const policies = applyResidentVitality(
    applyResidentRhythm(
      createAivilizationWorldCommandPolicies(seed, !!world.residentCommerce, definition)(world),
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
  const socialInsurance = socialInsuranceTermsOf(definition, world);
  return socialInsurance === undefined ? composed : { ...composed, socialInsurance };
}
export function serializableWorldPolicy(
  seed: string,
  world: WorldProjection,
  rhythm?: ResidentRhythmPolicy,
  /** Defaults to county-g2 for tests only, as in `openWorldPolicies`. */
  definition: TownDefinition = COUNTY_TOWN_2024_G2_DEFINITION,
): Readonly<Record<string, unknown>> {
  // Callback implementations are pinned by worldPolicyAdapter below; data parameters are recorded in full.
  // The town's catalogs (goods, occupations) are town-definition data, not mechanism parameters:
  // the town-definition digest covers them (and the wage callback computed from them), so they
  // are not recorded here and towns recorded before they travelled on the policies keep their digest.
  // The currency's display name is definition data of the same kind.
  const policies = {
    ...openWorldPolicies(seed, world, rhythm, definition),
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
  /** How many residents the definition is expected to have. */
  count?: number;
  seed?: string;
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
   * delivered immediately or at the next checkpoint. Absent:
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
   * Registered partnerships, kin and their agreements, including the succession order at death
   * (household-registry-v1). No hard dependency; the succession step needs vitality to trigger.
   */
  household?: boolean | typeof HOUSEHOLD_REGISTRY_POLICY_VERSION | OpenAgentHouseholdPolicy;
  /** Company as a body state refilled only by committed company (social-need-v1). Requires nearby. */
  socialNeed?: boolean | OpenAgentSocialNeedPolicy;
  engine?: typeof SCALE_ENGINE_V3_POLICY_VERSION;
  /** Notebook context and bounded archive search (resident-memory-v1); absent keeps previews. */
  residentMemory?: boolean;
  /**
   * Bodies have consequences under resident-vitality-v1 (hunger harms, no floor, no free food, a
   * work threshold, death into estate custody); absent: no body can die. Requires continuity.
   */
  vitality?: boolean;
}): OpenSocietyManifest {
  if (input.body && !input.interrupts) throw Error('body-requires-interrupts');
  if (input.routines && !input.body) throw Error('routines-requires-body');
  if (input.nearby && !input.interrupts) throw Error('nearby-requires-interrupts');
  if (input.mood && !input.interrupts) throw Error('mood-requires-interrupts');
  if (input.cityLedgers && !input.attestedReviews)
    throw Error('city-ledgers-requires-public-registries-and-attested-reviews');
  if (input.socialNeed && !input.nearby) throw Error('social-need-requires-nearby');
  const definition: TownDefinition = input.definition ?? COUNTY_TOWN_2024_G2_DEFINITION;
  assertTownDefinition(definition);
  assertDefinitionCovers(definition);
  const population = definition.founding.population;
  // A definition may size its own town (scale.capacity). Every definition without it keeps the
  // v0 bound, so an old town cannot be founded or grown beyond 2,000 implicitly (RFC W1 D15).
  const maxResidents = townMaxResidents(definition);
  if (input.count !== undefined && input.count !== population.residents.length)
    throw new Error('explicit-population-count-mismatch');
  const count = population.residents.length;
  if (!Number.isSafeInteger(count) || count < 1 || count > maxResidents)
    throw new Error(`open-experiment-count-must-be-1-to-${maxResidents}`);
  const layout = foundTownLayout(definition.spatial);
  // Founding units: the settled areas. The definition's per-settlement institution terms (parcel and care capacity, hiring) scale with them.
  const settlements = layout.settlements.length;
  const seed = input.seed ?? 'open-residents-v1';
  const rhythm = RESIDENT_RHYTHM_POLICY;
  const policiesOf = (founded: WorldProjection) =>
    openWorldPolicies(seed, founded, rhythm, definition);
  const cognitionVersion = CONTINUOUS_COGNITION_VERSION;
  const founders = foundingResidents(definition, layout, rhythm.physiologyMaximum);
  const { treasury, bankReserves } = foundingAccounts(definition.founding, layout.settlements);
  const seededPools = foundingMarketPools(
    definition.founding,
    definition.economy.goods,
    layout.settlements,
  );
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
    ...(definition.founding.opensAt === undefined ? {} : { opensAt: definition.founding.opensAt }),
    treasury,
    bankReserves,
    marketPools: seededPools,
    ...(countyV2 === undefined ? {} : { enterprises: countyV2.enterprises }),
    ...(countyV2 === undefined ? {} : { enterpriseCash: countyV2.enterpriseCash }),
    ...(lifeStageByResident === undefined ? {} : { lifeStageByResident }),
  });
  const lifeWorld = {
    ...baseWorld,
    residentCommerce: emptyCommerceState(
      COMMERCE_POLICY,
      MARKET_STREET_POLICY,
      ORDER_SETTLEMENT_POLICY,
      {
        enterpriseSellers: ENTERPRISE_SELLERS_POLICY,
        counter: COUNTER_POLICY,
      },
    ),
  };
  const premisesWorld = {
    ...lifeWorld,
    premises: definition.premises,
    ...(definition.w1?.production === undefined
      ? {}
      : { recipes: definition.w1.production.recipes }),
  };
  let world: WorldProjection = {
    ...premisesWorld,
    // Refusals are in the journal; the projection keeps a recent window, not every refusal ever.
    rejectedActionRing: { policyVersion: WORLD_REJECTED_ACTION_RING_VERSION, limit: 256 },
    publicGovernance: seedPublicGovernance(
      premisesWorld,
      {
        payments: true,
        offices: true,
        relief: true,
        logistics: true,
        officeChecks: townOfficeChecks(definition),
        officeNotice: definition.scale?.officeNotice ?? TOWN_PHASE_B_TERMS.officeNotice,
        liveElectorate:
          definition.institutions.publicGovernance?.liveElectorate ??
          TOWN_PHASE_B_TERMS.liveElectorate,
        // gen2: a town with agreements-v1 cases seats a judge among its offices.
        ...(definition.gen2?.agreements === undefined ? {} : { cases: true }),
        ...(definition.gen2 !== undefined && definition.w1?.sectorTax !== undefined
          ? { sectorTax: true }
          : {}),
        ...(definition.gen2?.stateOwned !== undefined ? { stateOwned: true } : {}),
        ...(definition.gen2?.townRules !== undefined ? { townRules: true } : {}),
      },
      definition,
    ),
    residentLogistics: createTownLogisticsState(
      premisesWorld.clock.now,
      logisticsTermsForSettlements(requireInstitutionTerms(definition, 'logistics'), settlements),
    ),
    publicRelief: createPublicReliefState(premisesWorld.clock.now),
    // resident-public-spending-v1: founded with a budget that allocates nothing.
    governance: {
      ...createInitialTownGovernanceState(),
      publicBudget: foundingPublicBudget(),
      lastChangedAt: premisesWorld.clock.now,
      lastChangedBy: { kind: 'operator', subjectId: RESIDENT_PUBLIC_SPENDING_POLICY.version },
      lastChangeReason: 'Founded with no public budget; residents set one.',
    },
    publicBank: initialPublicBank(
      policiesOf(premisesWorld).credit ??
        (() => {
          throw Error('public-offices-require-a-town-bank');
        })(),
      premisesWorld.clock.now,
    ),
    residentRest: emptyResidentRestState(),
  };
  if (definition.gen2?.stateOwned !== undefined) {
    world = writeStateOwnedState(world, createInitialStateOwnedState(definition.gen2.stateOwned));
    world = withStateOwnedOperatingPolicies(world, world.clock.now);
  }
  // Seed opening operating policies and Day-0 shelves for every town with recipe firms,
  // regardless of whether `stateOwned` is mounted (covers both 40- and 150-resident bands).
  {
    const portRefPrices: Record<string, number> = {};
    for (const good of definition.w1?.port?.goods ?? []) {
      const price = Math.round(good.path.referencePrice);
      if (price > 0) portRefPrices[good.commodity] = price;
    }
    const openingRecipes = definition.w1?.production?.recipes ?? [];
    if (openingRecipes.length > 0) {
      world = withOpeningEnterpriseOperatingPolicies(world, world.clock.now, {
        recipes: openingRecipes,
        referencePricesCents: portRefPrices,
      });
    }
  }
  if (definition.gen2?.townRules !== undefined) {
    const rules = definition.gen2.townRules;
    const entries: { readonly ruleId: string; readonly value: TownRuleValue }[] = [];
    if (rules !== undefined) {
      for (const rule of rules.rules)
        entries.push({ ruleId: rule.key, value: structuredClone(rule.defaultValue) });
    }
    if (entries.length > 0)
      world = writeTownRulesState(world, createInitialTownRules(entries, world.clock.now));
  }
  world = foundTownSettlement(world, definition);
  if (definition.gen2?.traffic !== undefined)
    world = foundTownTraffic(
      world,
      definition.gen2.traffic,
      definition.spatial,
      settlementOf(world)?.town.roads ?? [],
    );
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
  // enterprise-policy-v1: what opening producers have ready (a cook's bowls, a mill's flour) is on
  // their counters when the town opens, not at the first 6h restock boundary; the stock is conserved
  // (warehouse -> shelf).
  if (world.residentCommerce?.counter !== undefined) {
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
  world = applyWorldEvent(
    world,
    enableHousingOccupancyEvent({
      projection: world,
      requestId: 'seed-housing-occupancy-v1',
      simulationId: 'manifest-seed',
      nextSequence: 1,
    }),
  );
  world = applyWorldEvent(
    world,
    enablePhysicalHousingRestEvent({
      projection: world,
      requestId: 'seed-physical-housing-rest-v1',
      simulationId: 'manifest-seed',
      nextSequence: 1,
    }),
  );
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
  world = applyWorldEvent(
    world,
    enablePublicLaborEvent({
      projection: world,
      policies: policiesOf(world),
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
  assertResidentRestTimeCompatibility(policiesOf(world));
  if (world.bank) {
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
  world = applyWorldEvent(
    world,
    enableTownSafeguardsEvent({
      projection: world,
      policy: TOWN_SAFEGUARDS,
      requestId: 'seed-town-safeguards-v1',
      simulationId: 'manifest-seed',
      nextSequence: 1,
    }),
  );
  world = foundW2aWorldSlices(
    world,
    definition,
    definition.w2 === undefined
      ? []
      : ['charter-kernel-v1', 'built-stock-v1', 'environment-field-v1'],
  );
  world = foundW3CityWorldSlices(
    world,
    definition,
    definition.w3 === undefined
      ? []
      : [
          ...(definition.w3.districts === undefined ? [] : ['functional-districts-v1']),
          ...(definition.w3.diffusion === undefined ? [] : ['field-diffusion-v1']),
          ...(definition.w3.carriage === undefined ? [] : ['private-carriage-v1']),
        ],
  );
  // opening-tenure-v1: the opening's home titles, registered as the town opens.
  world = foundOpeningTitles(world, definition);
  if (definition.gen2?.landPrices !== undefined) {
    world = foundLandPrices(world, definition, definition.gen2.landPrices);
    world = foundTownLeases(world, definition, EMPTY_AGREEMENTS_STATE);
  }
  // standing-crops-v1 (P2-2): opening standing crops on leased farmland parcels.
  if (definition.gen2?.standingCrops !== undefined)
    world = writeStandingCrops(
      world,
      initialStandingCropsState(definition.gen2.standingCrops, world.clock.now),
    );
  world = foundOpeningPractice(world, definition);
  // equipment-depreciation-v1: the opening firms' equipment, valued as the town opens.
  world = foundOpeningEquipment(world, definition);
  world = withFirmBooksOpened(world);
  const bodyPolicy = enabledPolicy(input.body, TOWN_BODY_TERMS.body);
  // W5 founding-time policies.
  const w5Policy = {
    ...(input.engine === undefined ? {} : { scaleEngine: { version: input.engine } }),
  };
  const enabledW5Features: readonly string[] = [
    ...(definition.civ?.trade?.federation === undefined ? [] : ['civilization-federation-v1']),
    ...(definition.civ?.trade?.trade === undefined ? [] : ['inter-town-trade-v2']),
    ...(definition.civ?.migration?.migration === undefined ? [] : ['inter-town-migration-v1']),
    ...(definition.civ?.migration?.gazette === undefined ? [] : ['town-gazette-v1']),
  ];
  world =
    definition.civ?.trade?.federation !== undefined
      ? foundMigrationWorldSlice(
          foundFederationWorldSlice(world, definition, enabledW5Features),
          definition,
          enabledW5Features,
        )
      : world;
  // gen2 scheduling (wake-window-v1): a founding policy from the definition's terms only.
  const schedulingPolicy = gen2SchedulingPolicy(definition.gen2?.scheduling, true);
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
  const interruptFilterSeed = definition.w2?.interruptFilter;
  const interruptsPolicy =
    interruptsBase === undefined || interruptFilterSeed === undefined
      ? interruptsBase
      : {
          ...interruptsBase,
          interruptFilter: interruptFilterPolicyForTown(interruptFilterSeed, founders),
        };
  const readableTimePolicy = enabledPolicy(input.readableTime, TOWN_BODY_TERMS.readableTime);
  const nearbyPolicy = enabledPolicy(input.nearby, TOWN_LIFE_TERMS.nearby);
  const moodPolicy: OpenAgentMoodPolicy | undefined = enabledPolicy(
    input.mood,
    TOWN_LIFE_TERMS.mood,
  );
  const cityLedgersPolicy = enabledPolicy(input.cityLedgers, TOWN_LIFE_TERMS.cityLedgers);
  const attestedReviewsPolicy = enabledPolicy(
    input.attestedReviews,
    TOWN_LIFE_TERMS.attestedReviews,
  );
  const householdPolicy = enabledPolicy(input.household, TOWN_LIFE_TERMS.household);
  const socialNeedPolicy = enabledPolicy(input.socialNeed, TOWN_SOCIAL_NEED);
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
  if (
    definition.spatial.layout === 'explicit-areas' &&
    definition.spatial.version === TOWN_ROAD_NETWORK_VERSION &&
    world.streetFootfall === undefined
  )
    world = { ...world, streetFootfall: createStreetFootfallState() };
  return {
    publicRegistriesPolicy: PUBLIC_REGISTRIES_POLICY,
    ...(definition.industry === undefined
      ? {}
      : { industryCatalog: industryCatalogFreezeOf(definition)! }),
    schemaVersion: OPEN_SOCIETY_SCHEMA_VERSION,
    simulationId: input.simulationId ?? 'open-town',
    seed,
    policy: {
      ...DEFAULT_OPEN_AGENT_POLICY,
      freeActivityIntervalMs: rhythm.freeActivityIntervalMs,
      opportunityCadenceMs: rhythm.opportunityCadenceMs,
      messageWake: RESIDENT_MESSAGE_PACING_POLICY,
      wakeGrid: RESIDENT_WAKE_GRID_POLICY,
      ...(input.residentMemory ? { memory: RESIDENT_MEMORY_POLICY } : {}),
      ...(bodyPolicy ? { body: bodyPolicy } : {}),
      ...(routinesPolicy ? { routines: routinesPolicy } : {}),
      ...(interruptsPolicy ? { interrupts: interruptsPolicy } : {}),
      ...(readableTimePolicy ? { readableTime: readableTimePolicy } : {}),
      ...(nearbyPolicy ? { nearby: nearbyPolicy } : {}),
      ...(moodPolicy ? { mood: moodPolicy } : {}),
      ...(cityLedgersPolicy ? { cityLedgers: cityLedgersPolicy } : {}),
      ...(attestedReviewsPolicy ? { attestedReviews: attestedReviewsPolicy } : {}),
      ...(householdPolicy ? { household: householdPolicy } : {}),
      ...(socialNeedPolicy ? { socialNeed: socialNeedPolicy } : {}),
      ...(overhearingPolicy ? { overhearing: overhearingPolicy } : {}),
      ...(stakesFeedPolicy ? { stakesFeed: stakesFeedPolicy } : {}),
      ...(perceptionPolicy ? { perception: perceptionPolicy } : {}),
      ...(lifeSchedulerPolicy ? { lifeScheduler: lifeSchedulerPolicy } : {}),
      ...(temperamentPolicy ? { temperament: temperamentPolicy } : {}),
      ...(intentionsPolicy ? { intentions: intentionsPolicy } : {}),
      // heterogeneous-brain-v1 tiers only a town with the interrupt hook: the guaranteed
      // promotion (AC5) rides on it, so a town founded without interrupts runs untiered.
      ...w5Policy,
      ...schedulingPolicy,
    },
    rhythm,
    informationPolicy: DEFAULT_INFORMATION_POLICY,
    cognitionVersion,
    // Computed from the world as the town reads it back (the journal persists stable JSON, which
    // orders every record's keys): policy inputs that follow record order, such as the
    // population's education scores, then agree on open whatever order founding wrote them in.
    worldPolicies: serializableWorldPolicy(
      seed,
      JSON.parse(stableJson(world)) as WorldProjection,
      rhythm,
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
    townDefinition: definition,
    provenance: {
      townDefinition: townDefinitionReference(definition),
      ...(definition.w1?.port !== undefined
        ? { outsidePort: OUTSIDE_PORT_COMMANDS_PROVENANCE }
        : {}),
      // money-cents-v1: every amount this town records is whole cents.
      money: MONEY_UNIT,
      rejectedActionRing: WORLD_REJECTED_ACTION_RING_VERSION,
      publicLabor: PUBLIC_LABOR_POLICY.version,
      publicLaborBody: 'resident-public-labor-body-v1',
      publicLaborFunding: 'treasury-prefunded-gross-wage',
      inventoryRequestPrecision: INVENTORY_REQUEST_PRECISION.version,
      publicHousing: 'resident-public-housing-v1',
      housingOccupancy: 'resident-housing-occupancy-v1',
      physicalHousingRest: PHYSICAL_HOUSING_REST_POLICY.version,
      housingChoice: 'resident-housing-choice-v1',
      publicEmployment: 'resident-public-employment-rules-v1',
      publicGovernance: PUBLIC_GOVERNANCE_POLICY.version,
      publicGrant: 'open-town-public-grant-v1',
      publicPayments: PUBLIC_PAYMENTS_GRANT.version,
      publicOffices: publicOfficesPolicy(
        definition.scale?.offices,
        townOfficeChecks(definition),
        definition.scale?.officeNotice ?? TOWN_PHASE_B_TERMS.officeNotice,
      ).version,
      publicBankRates: PUBLIC_BANK_RATES_POLICY.version,
      officeNotice: PUBLIC_OFFICES_NOTICE_VERSION,
      liveElectorate: LIVE_ELECTORATE_VERSION,
      elapsedRest: RESIDENT_REST_POLICY.version,
      elapsedPhysiology: RESIDENT_REST_POLICY.physiologyVersion,
      elapsedLabor: RESIDENT_LABOR_POLICY.version,
      earnedPayroll: 'enterprise-earned-payroll-v1',
      withholding: 'labor-reference-period-withholding-v1',
      employmentOpportunityCost: 'education-opportunity-cost-v3',
      educationAuthority: 'resident-education-authority-v1',
      productiveEmployment: 'resident-productive-employment-v1',
      productivePhysiology: 'resident-productive-physiology-v1',
      elapsedStudy: ELAPSED_STUDY_POLICY.version,
      studySource: 'scenario-education-course-v1',
      rulebook: SOCIETY_RULEBOOK_VERSION,
      ...(world.bank ? { credit: CREDIT_RISK_POLICY.version } : {}),
      townSafeguards: TOWN_SAFEGUARDS_VERSION,
      ammExecution: AMM_EXECUTION_VERSION,
      enterpriseClosureTax: ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY.version,
      liquidAssets: LIQUID_ASSET_ASSESSMENT_POLICY.version,
      ...(input.vitality
        ? {
            vitality: RESIDENT_VITALITY_VERSION,
            exitPreservation: RESIDENT_EXIT_PRESERVATION_POLICY.version,
          }
        : {}),
      openLabor: OPEN_LABOR_VERSION,
      publicRegistries: PUBLIC_REGISTRIES_POLICY.version,
      marketStreet: MARKET_STREET_POLICY.version,
      residentProvision: RESIDENT_DRIVEN_PROVISION_POLICY.version,
      residentSpending: RESIDENT_PUBLIC_SPENDING_POLICY.version,
      logistics: TOWN_LOGISTICS_POLICY.version,
      ...layout.provenance,
      mode: 'experimental-open-agent',
      worldPolicyAdapter: 'resident-natural-day-adapter-v1',
      rhythm: rhythm.version,
      initialization: EXPLICIT_RESIDENTS_VERSION,
      laborPay: 'labor-proportional-pay-v1',
      attention: 'resident-attention-v2',
      reading: 'resident-original-reading-v2',
      settlement: ORDER_SETTLEMENT_POLICY.version,
      context: 'open-agent-context-v1',
      capabilityCatalog: OPEN_CAPABILITY_CATALOG_VERSION,
      cognition: cognitionVersion,
      information: DEFAULT_INFORMATION_POLICY.version,
      commerce: COMMERCE_POLICY.version,
      enterpriseSellers: ENTERPRISE_SELLERS_POLICY.version,
      counter: COUNTER_POLICY.version,
      scheduler: 'open-simulation-round-robin-v1',
      initialBackground: EXPLICIT_RESIDENTS_VERSION,
      toolContract: TOWN_TOOL_CONTRACT_SHA256,
      capabilityBoundaries: 'resident-capability-boundaries-v1',
      cityChannels: CITY_CHANNELS_VERSION,
      documentIndex: 'document-index-v1',
      documentMetadata: DOCUMENT_METADATA_POLICY.version,
    },
  };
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
function assertDefinitionCovers(definition: TownDefinition) {
  requireInstitutionTerms(definition, 'offices');
  requireInstitutionTerms(definition, 'logistics');
  requireInstitutionTerms(definition, 'publicEmployment');
  requireOpenLaborTerms(definition);
  for (const key of FEATURE_KEYS) requireFeatureTerms(definition, key);
}

/** public-offices-v3 checks: the definition's (`scale.officeChecks`), else the baseline. */
export function townOfficeChecks(definition: Pick<TownDefinition, 'scale'>): OfficeChecks {
  return definition.scale?.officeChecks ?? { ...TOWN_SAFEGUARD_TERMS.officeChecks };
}
/** The safeguards every town is founded with. */
const TOWN_SAFEGUARDS: TownSafeguardsPolicy = {
  version: TOWN_SAFEGUARDS_VERSION,
  ammExecution: AMM_EXECUTION_VERSION,
  enterpriseClosureTax: { ...ENTERPRISE_CLOSURE_DIVIDEND_TAX_POLICY },
  liquidAssets: { ...LIQUID_ASSET_ASSESSMENT_POLICY },
};

/**
 * The founding policy of gen2 scheduling (`wake-window-v1`) from the
 * definition's `gen2.scheduling` terms; nothing without them, so a gen1 town keeps the barrier
 * schedule. The window needs the wake grid; `assertOpenAgentPolicy` checks the spans against it.
 */
function gen2SchedulingPolicy(
  terms: Gen2SchedulingTerms | undefined,
  wakeGrid: boolean,
): Pick<OpenAgentPolicy, 'wakeWindow'> {
  if (terms === undefined) return {};
  if (!wakeGrid) throw new Error('wake-window-requires-wake-grid');
  const lookaheadMs = terms.wakeWindow.lookaheadMs;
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
