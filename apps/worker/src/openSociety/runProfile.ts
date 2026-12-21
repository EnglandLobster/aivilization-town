import { createOpenSocietyManifest } from './manifest';
import { TOWN_LIFE_BODY, TOWN_LIFE_INTERRUPTS, TOWN_LIFE_ROUTINES } from './townLifeTerms';
import {
  COUNTY_G2_VARIANTS,
  countyTownG2DefinitionFor,
  isCountyG2Size,
  type CountyG2Variant,
} from '@aivilization/content/countyTown2024G2';

/** The fishbowl's experiment variants, for the operator's `--g2-variant` (re-exported). */
export { COUNTY_G2_VARIANTS, type CountyG2Variant };

/**
 * `county-town-2024-g2`: the sole canonical town profile.
 */
export const COUNTY_G2_PROFILE = 'county-g2';
const PROFILES = [COUNTY_G2_PROFILE] as const;
export type TownProfile = (typeof PROFILES)[number];
export function isTownProfile(value: unknown): value is TownProfile {
  return PROFILES.some((profile) => profile === value);
}
/** The g2 definition for a founding's count and seed (a seed is also the definition's). */
function countyG2Definition(
  count: number,
  seed: string | undefined,
  variant: readonly CountyG2Variant[] | undefined,
) {
  if (!isCountyG2Size(count)) throw Error(`county-g2-unsupported-size:${count}`);
  if (variant !== undefined) return countyTownG2DefinitionFor(count, seed ?? 's0', variant);
  return seed === undefined
    ? countyTownG2DefinitionFor(count)
    : countyTownG2DefinitionFor(count, seed);
}
/** Everything a current town has. Optional features need a reviewed change here, never implicit enabling. */
export const TOWN_FEATURES = {
  cityChannels: true,
  life: true,
  continuity: true,
  societyKernel: true,
  collectives: true,
  commonAccounts: true,
  programConditions: true,
  programActions: true,
  enterprisePrograms: true,
  elapsedRest: true,
  elapsedStudy: true,
  elapsedLabor: true,
  productiveEmployment: true,
  educationAuthority: true,
  publicLabor: true,
  physicalProduction: true,
  publicGovernance: true,
  publicEmployment: true,
  housingChoice: true,
  housingOccupancy: true,
  physicalHousingRest: true,
  resourcePrincipals: true,
  premisesPrincipals: true,
  publicHousing: true,
  resourceControl: true,
  groupControl: true,
  materials: true,
  premises: true,
  facilityUse: true,
  messagePacing: true,
  wakeGrid: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * What county-g2 adds to the base town features so its residents can run a business the way the
 * definition's opening firms do: places of sale with service on site (a meal eaten there) and
 * order reviews (`marketStreet`, which needs `publicRegistries`), offers published by an
 * enterprise's management, goods on a shelf taken in one step, hiring without tier gates, order
 * settlement and price-limited outside trades.
 */
export const COUNTY_G2_COMMERCE = {
  publicRegistries: true,
  marketStreet: true,
  enterpriseSellers: true,
  counterSales: true,
  openLabor: true,
  orderSettlement: true,
  // amm-execution-v1: a resident's outside-market trade honours its own price limit
  // (`maxCurrencyIn`/`minCurrencyOut`), so no buy pays past what it stated (W2a soak §6.10).
  ammExecution: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * county-g2: the elected offices of the definition's roster (a mayor and a judge), paid from the
 * treasury, so the town has a judge for its cases and seats to stand for.
 * `residentSpending` (`resident-public-spending-v1`) starts public budget allocations at zero so
 * the inherited v0 hourly allocations (30 元/h across education/healthcare/infrastructure) do not
 * drain the treasury into unspent service accounts; residents or the mayor enact any budget.
 */
export const COUNTY_G2_PUBLIC_OFFICES = {
  publicPayments: true,
  publicOffices: true,
  // credit-v2: the town bank's own terms for a default (time-weighted interest, a defaulted loan
  // repaid from cash, deposits held against it, dead loans written off).
  creditV2: true,
  residentSpending: true,
  officeChecks: true,
  officeNotice: true,
  liveElectorate: true,
  enterpriseClosureTax: true,
  liquidAssets: true,
  residentProvision: true,
  logistics: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** Unified founding feature bundle for the sole canonical `county-g2` profile. */
export const COUNTY_G2_FEATURES = {
  ...TOWN_FEATURES,
  ...COUNTY_G2_COMMERCE,
  ...COUNTY_G2_PUBLIC_OFFICES,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** Body layer bundle: body executor, routines, interrupt hook and readable time. */
export const TOWN_BODY_FEATURES = {
  body: true,
  routines: true,
  interrupts: true,
  readableTime: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** The body bundle for a town of `districts` districts; transit cancellation joins at two. */
export function townBodyFeatures(districts = 1): {
  readonly body: true;
  readonly routines: true;
  readonly interrupts: true;
  readonly readableTime: true;
  readonly transitRideCancel?: true;
} {
  return districts >= 2
    ? { ...TOWN_BODY_FEATURES, transitRideCancel: true as const }
    : TOWN_BODY_FEATURES;
}
/** The body and life layers together; transit cancellation joins at two districts. */
export function townLifeFeatures(districts = 1) {
  return {
    ...townBodyFeatures(districts),
    nearby: true as const,
    mood: true as const,
    cityLedgers: true as const,
    attestedReviews: true as const,
    follow: true as const,
    household: true as const,
    body: TOWN_LIFE_BODY,
    routines: TOWN_LIFE_ROUTINES,
    interrupts: TOWN_LIFE_INTERRUPTS,
  };
}
export function createTownManifest(
  input: {
    readonly profile?: TownProfile;
    /**
     * What the town is; absent is v0. A profile is a founding input on top of it: the feature
     * bundle and, for town-interdependent-v1, the economy shape.
     */
    readonly definition?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['definition']
    >;
    readonly count?: number;
    readonly seed?: string;
    readonly simulationId?: string;
    readonly initialization?: 'settled' | 'newcomers';
    /** Room to grow into: districts beyond what the initial population needs. */
    readonly districts?: number;
    /** Registered places in each district's residential block; absent keeps the map's. */
    readonly residenceCapacity?: number;
    /** Off unless given (premises-open-residence-v1); no profile enables it. */
    readonly openResidence?: boolean;
    /** Off unless given (resident-immigration-v1); no profile enables it. */
    readonly immigration?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['immigration']
    >;
    /** Off unless given (resident-memory-v1, resident-addressed-wake-v1); no profile enables them. */
    readonly residentMemory?: boolean;
    readonly addressedWake?: boolean;
    /** Off unless given (resident-products-v1); no profile enables it. */
    readonly residentProducts?: boolean;
    /** Off unless given (resident-vitality-v1); no profile enables it. */
    readonly vitality?: boolean;
    /** Off unless given (town-facilities-v1); no profile enables it. */
    readonly townFacilities?: boolean;
    /** Off unless given (resident-public-payments-v1); no profile enables it. */
    readonly publicPayments?: boolean;
    /** Off unless given (public-offices-v1, needs publicPayments); no profile enables it. */
    readonly publicOffices?: boolean;
    /** Off unless given (open-labor-v1); no profile enables it. */
    readonly openLabor?: boolean;
    /** Off unless given (skilled-work-v1); no profile enables it. */
    readonly skilledWork?: boolean;
    /** Off unless given (resident-driven-provision-v1); no profile enables it. */
    readonly residentProvision?: boolean;
    /** Off unless given (resident-public-spending-v1); no profile enables it. */
    readonly residentSpending?: boolean;
    /** Off unless given (town-transit-v1, needs two or more districts); no profile enables it. */
    readonly transit?: boolean;
    /** Off unless given (public-services-v1); no profile enables it. */
    readonly publicServices?: boolean;
    /** Off unless given (outside-market-trader-v1); no profile enables it. */
    readonly outsideTrader?: boolean;
    /** Off unless given (public-registries-v1); no profile enables it. */
    readonly publicRegistries?: boolean;
    /** Off unless given (market-street-v1, needs publicRegistries); no profile enables it. */
    readonly marketStreet?: boolean;
    /** Off unless given (town-logistics-v1); no profile enables it. */
    readonly logistics?: boolean;
    /** Off unless given (town-courts-v1, needs publicOffices); no profile enables it. */
    readonly courts?: boolean;
    /** Off unless given (town-archive-v1, needs publicRegistries); no profile enables it. */
    readonly townArchive?: boolean;
    /** Off unless given (balance-of-payments-v1); no profile enables it. */
    readonly balanceOfPayments?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['balanceOfPayments']
    >;
    /**
     * Phase A safeguards, each off unless given (the town-v2 profile gives them all): see the
     * manifest input of the same names.
     */
    readonly ammTwap?: boolean;
    readonly externalTradeV2?: boolean;
    readonly ammExecution?: boolean;
    readonly priceIndexWinsor?: boolean;
    readonly enterpriseClosureTax?: boolean;
    readonly liquidAssets?: boolean;
    readonly outsideTraderV2?: boolean;
    readonly creditV2?: boolean;
    readonly officeChecks?: boolean;
    readonly courtChecks?: boolean;
    readonly orderSettlement?: boolean;
    readonly transitDemand?: boolean;
    /**
     * Phase B, each off unless given (the town-v2 profile gives them all): see the manifest input
     * of the same names.
     */
    readonly publicServiceProvision?: boolean;
    readonly outsideDirectionalFee?: boolean;
    readonly enterpriseSellers?: boolean;
    readonly counterSales?: boolean;
    readonly liveElectorate?: boolean;
    readonly officeNotice?: boolean;
    /** Off unless given (journal-group-commit-v1); no profile enables it yet. */
    readonly journalGroupCommit?: boolean;
    /**
     * W5 founding-time policies, each off unless given and never a profile default (RFC W5 §3):
     * `init --bank-distribution-guard`, `--body-input-v2` (needs a body) and `--engine
     * scale-engine-v3`. See the manifest input of the same names.
     */
    readonly bankDistributionGuard?: boolean;
    readonly bodyInputV2?: boolean;
    readonly engine?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['engine']>;
    /** Body layer bundle; all off unless given (see `TOWN_BODY_FEATURES`). */
    readonly body?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['body']>;
    readonly routines?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['routines']>;
    readonly interrupts?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['interrupts']
    >;
    readonly readableTime?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['readableTime']
    >;
    /** Waiting-ride cancellation; requires transit (two or more districts). */
    readonly transitRideCancel?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['transitRideCancel']
    >;
    /**
     * Life layer flags; all off unless given (see `townLifeFeatures`).
     */
    readonly nearby?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['nearby']>;
    readonly mood?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['mood']>;
    readonly cityLedgers?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['cityLedgers']
    >;
    readonly attestedReviews?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['attestedReviews']
    >;
    readonly follow?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['follow']>;
    readonly household?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['household']>;
    readonly appointments?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['appointments']
    >;
    readonly socialNeed?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['socialNeed']
    >;
    /** county-v2b only: false founds the control arm without the contact book. Default on. */
    readonly contactBook?: boolean;
    /** Enable material production expertise tracking. */
    readonly materialGrowth?: boolean;
    /** county-g2 at 40 only: experiment variants of the fishbowl (`CountyG2Variant`), applied in order. */
    readonly g2Variant?: readonly CountyG2Variant[];
    /** The one wake step guardrail for every wake class (default 40). */
    readonly wakeStepGuardrail?: number;
    /**
     * Gen2 wake window lookahead override (ms): replaces only `policy.wakeWindow.lookaheadMs`
     * from the definition's `gen2.scheduling`; absent keeps the definition's terms.
     */
    readonly wakeLookaheadMs?: number;
  } = {},
) {
  const {
    profile = COUNTY_G2_PROFILE,
    g2Variant,
    wakeStepGuardrail,
    wakeLookaheadMs,
    ...given
  } = input;
  if (
    wakeStepGuardrail !== undefined &&
    (!Number.isSafeInteger(wakeStepGuardrail) || wakeStepGuardrail < 1)
  )
    throw Error('invalid-wake-step-guardrail');
  // The owner's ROI rule (2026-12-13): a generation-2 town founds without appointments and
  // following.
  const seed = (({ appointments: _appointments, follow: _follow, ...rest }) => {
    void _appointments;
    void _follow;
    return rest;
  })(given);
  if (!isTownProfile(profile)) throw Error('invalid-town-profile');
  const profileDefinition = countyG2Definition(seed.count ?? 150, seed.seed, g2Variant);
  const manifest = createOpenSocietyManifest({
    ...seed,
    ...(wakeStepGuardrail === undefined ? {} : { wakeStepGuardrail }),
    ...(wakeLookaheadMs === undefined ? {} : { wakeLookaheadMs }),
    ...(seed.definition !== undefined ? {} : { definition: profileDefinition }),
    ...COUNTY_G2_FEATURES,
  });
  return { ...manifest, provenance: { ...manifest.provenance, runProfile: profile } };
}
