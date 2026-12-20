import { createOpenSocietyManifest } from './manifest';
import { TOWN_LIFE_BODY, TOWN_LIFE_INTERRUPTS, TOWN_LIFE_ROUTINES } from './townLifeTerms';
import {
  COUNTY_V2_DEFAULT_SEED,
  COUNTY_V2_SUPPORTED_SIZES,
  countyTownV2DefinitionFor,
} from '@aivilization/content/countyTown2024V2';
import { countyTownV2bDefinitionFor } from '@aivilization/content/countyTown2024V2b';
import { countyTownV3DefinitionFor } from '@aivilization/content/countyTown2024V3';
import {
  COUNTY_G2_VARIANTS,
  countyTownG2DefinitionFor,
  isCountyG2Size,
  type CountyG2Variant,
} from '@aivilization/content/countyTown2024G2';

/** The fishbowl's experiment variants, for the operator's `--g2-variant` (re-exported). */
export { COUNTY_G2_VARIANTS, type CountyG2Variant };
import {
  METRO_V4_CANONICAL_SIZE,
  METRO_V4_DEFAULT_SEED,
  isMetroV4Size,
  metroTownV4DefinitionFor,
} from '@aivilization/content/metro2024V4';

/**
 * Town profiles. After the 2026-11-06 cleanup (specs/OPEN_SOCIETY_CLEANUP_V1.md) there is one
 * current town; historical profiles (society-integrated-v1..v4, society-interdependent-v1..v3)
 * remain on branch pre-cleanup-2026-11-06 together with the towns they created.
 */
export const TOWN_PROFILE = 'town-v1';
/**
 * The same town in an economy where residents need each other: a small public purse that only
 * taxes can refill, an outside market for raw materials only, learning by doing and regrowth.
 */
export const TOWN_INTERDEPENDENT_PROFILE = 'town-interdependent-v1';
/**
 * The unified comparison baseline after phase A: town-v1 with every agreed switch of the
 * experiments (addressed wake, open labor, resident provision and spending, public registries,
 * market street, the outside trader, all infrastructure) and every phase A safeguard at its
 * versioned policy. Other profiles are unchanged; a town founded on this one records it in its
 * provenance and its manifest policy versions, so two runs differ only by the profile they name.
 */
export const TOWN_V2_PROFILE = 'town-v2';
/**
 * `county-town-2024-v2` as a profile: the county definition (its four chains, real opening firms,
 * leases and contracts) with the current town bundles. The definition's `w1` and `w2` clauses
 * enable those mechanisms on their own; this profile supplies the definition, the town-v1 feature
 * bundle and the commerce bundle (`COUNTY_V2_COMMERCE`), so `init --profile county-v2` needs no
 * hand-assembled flags.
 */
export const COUNTY_V2_PROFILE = 'county-v2';
/**
 * `county-town-2024-v2b` as a profile: the county-v2 profile on the definition that mounts every
 * W2b clause and the commercial-freedom clause. `contactBook: false` founds the paired control arm
 * (no contact book, no introductions) of the W2b single-factor experiment.
 */
export const COUNTY_V2B_PROFILE = 'county-v2b';
/**
 * `county-town-2024-v3` as a profile: the county-v2b profile on the definition that mounts the W3
 * part. Wave 0 is a skeleton: the clauses exist, the three blocks fill their mechanisms. Existing
 * profiles are untouched.
 */
export const COUNTY_V3_PROFILE = 'county-v3';
/**
 * `metro-town-2024-v4` as a profile (published at W4.F): the five-district metro at N = 500 (or
 * 1,000, 3,000, 10,000 with `--count`) with every block clause mounted, so the town founds with its
 * W3 keys and all twelve W4 keys on (chosen at founding; the registry keeps every key default-off).
 * The engine benchmarks found the skeleton (`metroTownV4SkeletonFor`) through `--definition`.
 * Existing profiles are untouched.
 */
export const METRO_V4_PROFILE = 'metro-v4';
/**
 * `county-town-2024-g2` as a profile: the first generation-2 town (owner decision 2026-12-12). The
 * county-v3 founding with the definition's `gen2` part, so the town founds with agreements,
 * affordance menus, habits and human units on, its loans settling at their due instants, each
 * resident's stakes ledger and mood v3. `--count 40` founds the fishbowl with its opening
 * circumstances; 150 (default) and 300 the v3 opening; `--seed` is also the definition's seed.
 * Founding defaults are those of county-v3 (life, vitality, reply wake, appointments, social need;
 * `apps/residents/src/operator/founding.ts`).
 */
export const COUNTY_G2_PROFILE = 'county-g2';
const PROFILES = [
  TOWN_PROFILE,
  TOWN_INTERDEPENDENT_PROFILE,
  TOWN_V2_PROFILE,
  COUNTY_V2_PROFILE,
  COUNTY_V2B_PROFILE,
  COUNTY_V3_PROFILE,
  METRO_V4_PROFILE,
  COUNTY_G2_PROFILE,
] as const;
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
export const INTERDEPENDENT_ECONOMY = {
  /** Per settlement (a district of town-districts-v1). */
  treasury: 300_000,
  outsideMarket: 'raw-materials-only',
} as const;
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
 * Every infrastructure policy (SOCIETY_ARCHITECTURE §4.1) with the flags each implies: transit,
 * logistics, public services, the court (needs offices, which need payments) and the archive
 * (needs registries). The `init --infrastructure` umbrella; still off unless given. Transit needs
 * two or more districts.
 */
export const TOWN_INFRASTRUCTURE = {
  transit: true,
  logistics: true,
  publicServices: true,
  publicPayments: true,
  publicOffices: true,
  courts: true,
  publicRegistries: true,
  townArchive: true,
} as const;
/**
 * What town-v2 adds to the town-v1 features. Each is a reviewed, versioned policy that is off in
 * every other profile (see the manifest input for what each one does):
 * amm-twap-v1, external-trade-v2, amm-execution-v1, outside-market-trader-v2,
 * price-index-winsorized-v1, credit-v2, public-offices-v3, town-courts-v3, order-settlement-v2,
 * enterprise-closure-dividend-tax-v1 and liquid-asset-assessment-v1. town-transit-v3 is not here:
 * the town is founded as one district, and a transit network needs two or more (see
 * `TOWN_V2_TRANSIT`).
 */
export const TOWN_V2_SAFEGUARDS = {
  ammTwap: true,
  externalTradeV2: true,
  ammExecution: true,
  outsideTraderV2: true,
  priceIndexWinsor: true,
  creditV2: true,
  officeChecks: true,
  courtChecks: true,
  orderSettlement: true,
  enterpriseClosureTax: true,
  liquidAssets: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * Everything of the infrastructure umbrella a one-district town can run. Transit (a stop at each
 * district's town square) is the one policy that needs two or more districts.
 */
const TOWN_V2_INFRASTRUCTURE = {
  logistics: true,
  publicServices: true,
  publicPayments: true,
  publicOffices: true,
  courts: true,
  publicRegistries: true,
  townArchive: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** Added to town-v2 only when the founder names two or more districts: town-transit-v3. */
export const TOWN_V2_TRANSIT = { transit: true, transitDemand: true } as const;
/**
 * Phase B of town-v2: public services staffed by real posts, the directional outside fee with
 * price-preserving liquidity, enterprise sellers, one-step counters, the live electorate,
 * published office acts and the governance roll call. Each is its own versioned opt-in; a town
 * founded before this joined keeps its manifest and replays unchanged.
 */
export const TOWN_V2_PHASE_B = {
  publicServiceProvision: true,
  outsideDirectionalFee: true,
  enterpriseSellers: true,
  counterSales: true,
  liveElectorate: true,
  officeNotice: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * What county-v2 adds to the town-v1 features so its residents can run a business the way the
 * definition's opening firms do: places of sale with service on site (a meal eaten there) and
 * order reviews (market-street-v1, which needs public-registries-v1), offers published by an
 * enterprise's management (commerce-enterprise-sellers-v1), goods on a shelf taken in one step
 * (commerce-counter-v1), hiring without tier gates (open-labor-v1), order settlement v2 and
 * price-limited outside trades (amm-execution-v1, which needs no terms). The public institutions,
 * outside trader and other safeguards of town-v2 need terms the county definition does not carry,
 * so they stay off. Every other profile is unchanged.
 */
export const COUNTY_V2_COMMERCE = {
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
 * treasury, so the town has a judge for its cases and seats to stand for. Live run 2: no judge
 * (every case without an arbitrator refused `case:no-judge`) and an empty town-hall app.
 * `residentSpending` (`resident-public-spending-v1`) starts public budget allocations at zero so
 * the inherited v0 hourly allocations (30 元/h across education/healthcare/infrastructure) do not
 * drain the treasury into unspent service accounts; residents or the mayor enact any budget.
 */
export const COUNTY_G2_PUBLIC_OFFICES = {
  publicPayments: true,
  publicOffices: true,
  // credit-v2: the town bank's own terms for a default (time-weighted interest, a defaulted loan
  // repaid from cash, deposits held against it, dead loans written off). The bank app was written
  // for it; without it a defaulted borrower could neither repay nor borrow again.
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
export const TOWN_V2_FEATURES = {
  addressedWake: true,
  openLabor: true,
  residentProvision: true,
  residentSpending: true,
  marketStreet: true,
  outsideTrader: true,
  ...TOWN_V2_INFRASTRUCTURE,
  ...TOWN_V2_SAFEGUARDS,
  ...TOWN_V2_PHASE_B,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * Stage 1 umbrella: the body executor, routines, the interrupt hook and readable time. It is not
 * part of `TOWN_V2_FEATURES` or any profile: a town founded without this bundle (including every
 * town-v2 founded so far) keeps its manifest byte-for-byte. The interrupt hook requires message
 * pacing and the wake grid, which TOWN_FEATURES already provides.
 */
export const TOWN_V2_BODY = {
  body: true,
  routines: true,
  interrupts: true,
  readableTime: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/**
 * The extra switch a body town with two or more districts also needs: transit exists there, and
 * a waiting rider may cancel before departure. Kept separate so a one-district body town (no
 * transit) never records it and never fails its dependency check.
 */
export const TOWN_V2_BODY_TRANSIT = {
  transitRideCancel: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** The body bundle for a town of `districts` districts; transit cancellation joins at two. */
export function townV2BodyFeatures(districts = 1): {
  readonly body: true;
  readonly routines: true;
  readonly interrupts: true;
  readonly readableTime: true;
  readonly transitRideCancel?: true;
} {
  return districts >= 2 ? { ...TOWN_V2_BODY, ...TOWN_V2_BODY_TRANSIT } : TOWN_V2_BODY;
}
/**
 * Stage 2 umbrella: presence and face-to-face talk, mood/stress and illness, the six city app
 * ledgers, attested reviews, following and households. It is not part of `TOWN_V2_FEATURES` or any
 * profile: a town founded without this bundle keeps its manifest byte-for-byte. Five of the six
 * features need `interrupts` and/or the stage 1 registries and market street, which
 * `townV2LifeFeatures` brings along through `TOWN_V2_BODY` and `town-v2`.
 */
export const TOWN_V2_LIFE = {
  nearby: true,
  mood: true,
  cityLedgers: true,
  attestedReviews: true,
  follow: true,
  household: true,
} as const satisfies Parameters<typeof createOpenSocietyManifest>[0];
/** The stage 1 body bundle and the stage 2 life bundle together; transit cancellation joins at two districts. */
export function townV2LifeFeatures(districts = 1) {
  return {
    ...townV2BodyFeatures(districts),
    ...TOWN_V2_LIFE,
    // `--life` towns only: remote private messages wait for sleep to end and social wakes are
    // capped at six a day; the friendly leg/routine input tier is recorded in the body and routine
    // policies. `TOWN_V2_BODY` and a plain `--body` town keep the stage 1 terms.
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
    /** Stage 1 body layer; all off unless given (see `TOWN_V2_BODY`). */
    readonly body?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['body']>;
    readonly routines?: NonNullable<Parameters<typeof createOpenSocietyManifest>[0]['routines']>;
    readonly interrupts?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['interrupts']
    >;
    readonly readableTime?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['readableTime']
    >;
    /** Waiting-ride cancellation; requires transit (see `TOWN_V2_BODY_TRANSIT`). */
    readonly transitRideCancel?: NonNullable<
      Parameters<typeof createOpenSocietyManifest>[0]['transitRideCancel']
    >;
    /**
     * Stage 2 life layer; all off unless given (see `TOWN_V2_LIFE`). Their hard dependencies are
     * the same as the manifest inputs of these names.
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
    profile = TOWN_PROFILE,
    contactBook,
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
  // following (deferred, registered in the wiring gate), whoever asks for them.
  const gen2Town = profile === COUNTY_G2_PROFILE || input.definition?.gen2 !== undefined;
  const seed = gen2Town
    ? (({ appointments: _appointments, follow: _follow, ...rest }) => {
        void _appointments;
        void _follow;
        return rest;
      })(given)
    : given;
  if (g2Variant !== undefined && profile !== COUNTY_G2_PROFILE)
    throw Error('g2-variant-requires-county-g2');
  if (!isTownProfile(profile)) throw Error('invalid-town-profile');
  if (contactBook !== undefined && profile !== COUNTY_V2B_PROFILE)
    throw Error('contact-book-option-requires-county-v2b');
  const metroSize = seed.count ?? METRO_V4_CANONICAL_SIZE;
  if (profile === METRO_V4_PROFILE && !isMetroV4Size(metroSize))
    throw Error(`metro-v4-unsupported-size:${metroSize}`);
  const countySize = (seed.count ??
    COUNTY_V2_SUPPORTED_SIZES[0]) as (typeof COUNTY_V2_SUPPORTED_SIZES)[number];
  const profileDefinition =
    profile === COUNTY_V2_PROFILE
      ? countyTownV2DefinitionFor(countySize, seed.seed ?? COUNTY_V2_DEFAULT_SEED)
      : profile === COUNTY_V2B_PROFILE
        ? countyTownV2bDefinitionFor(countySize, seed.seed ?? COUNTY_V2_DEFAULT_SEED, {
            contactBook: contactBook !== false,
          })
        : profile === COUNTY_V3_PROFILE
          ? countyTownV3DefinitionFor(countySize, seed.seed ?? COUNTY_V2_DEFAULT_SEED)
          : profile === COUNTY_G2_PROFILE
            ? countyG2Definition(seed.count ?? 150, seed.seed, g2Variant)
            : profile === METRO_V4_PROFILE && isMetroV4Size(metroSize)
              ? metroTownV4DefinitionFor(metroSize, seed.seed ?? METRO_V4_DEFAULT_SEED)
              : undefined;
  const county =
    profile === COUNTY_V2_PROFILE ||
    profile === COUNTY_V2B_PROFILE ||
    profile === COUNTY_V3_PROFILE ||
    profile === COUNTY_G2_PROFILE ||
    profile === METRO_V4_PROFILE;
  const manifest = createOpenSocietyManifest({
    ...seed,
    ...(wakeStepGuardrail === undefined ? {} : { wakeStepGuardrail }),
    ...(wakeLookaheadMs === undefined ? {} : { wakeLookaheadMs }),
    ...(seed.definition !== undefined || profileDefinition === undefined
      ? {}
      : { definition: profileDefinition }),
    ...TOWN_FEATURES,
    ...(county ? COUNTY_V2_COMMERCE : {}),
    ...(profile === COUNTY_G2_PROFILE ? COUNTY_G2_PUBLIC_OFFICES : {}),
    ...(profile === TOWN_INTERDEPENDENT_PROFILE
      ? { materialGrowth: true, economy: INTERDEPENDENT_ECONOMY }
      : {}),
    ...(profile === TOWN_V2_PROFILE
      ? {
          ...TOWN_V2_FEATURES,
          // One district unless the founder says otherwise; two or more bring the transit network.
          ...((seed.districts ?? 1) >= 2 ? TOWN_V2_TRANSIT : {}),
        }
      : {}),
  });
  return { ...manifest, provenance: { ...manifest.provenance, runProfile: profile } };
}
