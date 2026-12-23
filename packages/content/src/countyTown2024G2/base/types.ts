/**
 * Structural aliases and the opening record shapes for `county-town-2024-v2`.
 *
 * `content` may import `@aivilization/world` (and the domain packages it is allowed to reach) but
 * must not import `materials`, `premises` or `society` directly; every alias below takes its shape
 * from the composed definition so the data is still checked against the owning context's type.
 */
import type { TownDefinition } from '@aivilization/world';

const DAY_MS = 86_400_000;

export type CountyV2W1Terms = NonNullable<TownDefinition['w1']>;
export type CountyV2W2Terms = NonNullable<TownDefinition['w2']>;
export type CountyV2ProcessCatalog = CountyV2W1Terms['production'];
export type CountyV2ProcessRecipe = CountyV2ProcessCatalog['recipes'][number];
export type CountyV2ProcessSkillTier = CountyV2ProcessRecipe['skillRequirements'][number]['tier'];
export type CountyV2PremisesTerms = TownDefinition['premises'];
export type CountyV2CapacityTerms = CountyV2W1Terms['capacity'];
export type CountyV2LandParcel = CountyV2W1Terms['land']['parcels'][number];
export type CountyV2LeaseTerms = CountyV2W1Terms['land']['leases'][number];
export type CountyV2OpeningBalanceSheet = CountyV2W1Terms['openingBalanceSheet'];
export type CountyV2PortTerms = CountyV2W1Terms['port'];
export type CountyV2BuiltStockTerms = CountyV2W2Terms['builtStock'];
export type CountyV2UtilityTerms = CountyV2W2Terms['utilityNetwork'];
export type CountyV2WasteTerms = CountyV2W2Terms['wasteStock'];

export const DAY = DAY_MS;
export const YEAR = 365 * DAY_MS;

/** The life stage the opening generator assigns; `unborn` is carried only by a pregnancy. */
export type CountyV2LifeStage = 'infant' | 'child' | 'adolescent' | 'adult' | 'elder';

/** One pregnancy at founding: the child is registered only on birth, never created from code. */
export type CountyV2Pregnancy = {
  readonly householdId: string;
  readonly motherId: string;
  readonly partnerId: string;
  /** Gestation days already elapsed at founding. */
  readonly elapsedDays: number;
  /** The definition's birth procedure uses this id to link the registered child. */
  readonly registrationId: string;
};

/** A past relationship fact the opening seeds for the interrupt filter and later contact book. */
export type CountyV2Relationship = {
  readonly fromId: string;
  readonly toId: string;
  /** `parent`: `fromId` is a parent of `toId`. `family`: related, with no more recorded. */
  readonly kind: 'parent' | 'family' | 'colleague' | 'neighbour' | 'counterparty';
};

/** One employment agreement written into the opening; materialised by the founding transcript. */
export type CountyV2EmploymentContract = {
  readonly contractId: string;
  readonly employeeId: string;
  readonly employerId: string;
  readonly employerKind: 'private' | 'public';
  readonly occupationName: string;
  readonly industryTag: string;
  readonly workplaceId: string;
  /** Daily wage anchor in yuan; the runtime reads it as eight hours of work. */
  readonly dailyWage: number;
  readonly weeklyHours: number;
  readonly shift: 'day' | 'evening' | 'split' | 'night';
  /** Contract term in simulation milliseconds. */
  readonly termMs: number;
};

export type CountyV2Resident = {
  readonly id: string;
  readonly displayName: string;
  readonly householdId: string;
  /** Age in simulation days at founding. */
  readonly ageDays: number;
  readonly lifeStage: CountyV2LifeStage;
  readonly gender: 'female' | 'male';
  readonly background: string;
  readonly locationId: string;
  readonly residenceLocationId: string;
  readonly educationScore: number;
  readonly balance: number;
  readonly residentialTier: number;
  readonly job: string | null;
  readonly employerId: string | null;
  readonly employerKind: 'private' | 'public' | 'self' | 'none';
  readonly retired: boolean;
  readonly pregnant: boolean;
  readonly inventory: Readonly<Record<string, number>>;
  /** Past relationships this resident is an endpoint of (family first). */
  readonly relatedIds: readonly string[];
};

export type CountyV2Household = {
  readonly householdId: string;
  readonly displayName: string;
  readonly residenceLocationId: string;
  readonly memberIds: readonly string[];
  readonly relationships: readonly CountyV2Relationship[];
  /**
   * The household's registered couple at founding (the two adults whose partnership the opening
   * registers). Absent for a household without one. The family edges alone do not say which pair
   * is the couple, so the registration is written down here rather than guessed by a reader.
   */
  readonly partnerIds?: readonly [string, string];
  readonly monthlyRemittance: number;
  /** The household's contracted weekly rent in yuan; paid to the landlord account. */
  readonly monthlyRent: number;
};

export type CountyV2Enterprise = {
  readonly id: string;
  readonly name: string;
  readonly chain: CountyV2Chain;
  readonly industryTag: string;
  readonly form: 'sole' | 'partnership' | 'cooperative';
  readonly ownerId: string;
  readonly partnerIds: readonly string[];
  readonly placeId: string;
  readonly employeeIds: readonly string[];
  readonly cash: number;
  readonly fixedCapitalValue: number;
  readonly monthlyRent: number;
  readonly inventory: Readonly<Record<string, number>>;
  readonly buildings: readonly string[];
  /** firm-production-v1: what its people make when they come to work; absent: it only sells. */
  readonly productionRecipeId?: string;
  /** Ownership class; absent means `'private'`. */
  readonly ownership?: 'private' | 'state-owned';
  readonly note: string;
};

export type CountyV2PublicEmployer = {
  readonly id: string;
  readonly name: string;
  readonly industryTag: string;
  readonly placeId: string;
  readonly employeeIds: readonly string[];
  readonly budgetAccount: string;
};

export type CountyV2Chain =
  | 'agri-food'
  | 'building'
  | 'light-industry'
  | 'energy-machinery'
  | 'services';

export type CountyV2StandingCrop = {
  readonly parcelId: string;
  readonly crop: string;
  readonly areaSqm: number;
  readonly plantedOnDay: number;
  readonly expectedHarvestDay: number;
  readonly expectedQuantity: number;
};

export type CountyV2Visitor = {
  readonly visitorId: string;
  readonly reason: 'passerby';
  readonly walletId: string;
  readonly arrivesAt: number;
  readonly leavesAt: number;
  /** The external schedule names the season band, not a per-visitor decision. */
  readonly scheduleId: string;
};

export type CountyV2UtilityConnection = {
  readonly connectionId: string;
  readonly accountId: string;
  readonly carrier: string;
  readonly mode: 'metered' | 'flat-rate';
  readonly monthlyPrice?: number;
  readonly meterId?: string;
};

export type CountyV2FoundingFact = {
  readonly id: string;
  readonly kind: string;
  readonly at: number;
  readonly subject: string;
  readonly detail: Readonly<Record<string, unknown>>;
};

export type CountyOpening = {
  readonly n: number;
  readonly seed: string;
  readonly households: readonly CountyV2Household[];
  readonly residents: readonly CountyV2Resident[];
  readonly enterprises: readonly CountyV2Enterprise[];
  readonly publicEmployers: readonly CountyV2PublicEmployer[];
  readonly employmentContracts: readonly CountyV2EmploymentContract[];
  readonly parcels: readonly CountyV2LandParcel[];
  readonly leases: readonly CountyV2LeaseTerms[];
  readonly standingCrops: readonly CountyV2StandingCrop[];
  readonly pregnancies: readonly CountyV2Pregnancy[];
  readonly relationships: readonly CountyV2Relationship[];
  readonly visitors: readonly CountyV2Visitor[];
  readonly utilityConnections: readonly CountyV2UtilityConnection[];
  readonly wasteStops: readonly string[];
  readonly foundingFacts: readonly CountyV2FoundingFact[];
  readonly openingBalanceSheet: CountyV2OpeningBalanceSheet;
  /**
   * Generation-2-only wholesale prices for goods added beyond the v2 catalog (for example 电动车).
   * Old v2/v2b/v3 openings omit it; absent keeps every lookup on the base catalog.
   */
  readonly referencePriceOverrides?: Readonly<Record<string, number>>;
};
