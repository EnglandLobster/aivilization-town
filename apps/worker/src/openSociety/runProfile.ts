import { createOpenSocietyManifest } from './manifest';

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
const PROFILES = [TOWN_PROFILE, TOWN_INTERDEPENDENT_PROFILE] as const;
export type TownProfile = (typeof PROFILES)[number];
export function isTownProfile(value: unknown): value is TownProfile {
  return PROFILES.some((profile) => profile === value);
}
export const INTERDEPENDENT_ECONOMY = {
  /** Per settlement (a district of town-districts-v1). */
  treasury: 3_000,
  outsideMarket: 'raw-materials-only',
} as const;
/** Everything a current town has. Optional features need a reviewed change here, never implicit enabling. */
export const TOWN_FEATURES = {
  cityApps: true,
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
  actionPlans: 'resident-action-plans-v2',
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
  } = {},
) {
  const { profile = TOWN_PROFILE, ...seed } = input;
  if (!isTownProfile(profile)) throw Error('invalid-town-profile');
  const manifest = createOpenSocietyManifest({
    ...seed,
    ...TOWN_FEATURES,
    ...(profile === TOWN_INTERDEPENDENT_PROFILE
      ? { materialGrowth: true, economy: INTERDEPENDENT_ECONOMY }
      : {}),
  });
  return { ...manifest, provenance: { ...manifest.provenance, runProfile: profile } };
}
