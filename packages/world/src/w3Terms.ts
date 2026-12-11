/**
 * The W3 contract part of a town definition (Wave 0).
 *
 * One optional `w3` key beside `w1`, `w2` and `w2b`; `w2` and `w2b` are not touched, and every
 * earlier definition serializes byte-for-byte because the key is absent. Every sub-clause is
 * optional: a town that carries only the districts clause is valid. A town that enables a key
 * without its clause is refused at founding (RFC W3 §4 D1).
 *
 * This is composition only. The mechanism behind each clause is code plus a policy version the
 * owning block supplies later. Named-good and industry-tag cross checks reuse the definition's
 * own tables.
 */
import {
  assertCourtCustodyAccount,
  assertJudicialAuctionTerms,
  assertRestrictiveCovenantTerms,
  type RestrictiveCovenantTerms,
} from '@aivilization/authority';
import {
  assertClaimAssignment,
  assertInsolvencyProcedureTerms,
  assertMortgageTerms,
  assertPublicBondTerms,
  type InsolvencyProcedureTerms,
  type MortgageTerms,
  type PublicBondTerms,
} from '@aivilization/credit';
import {
  assertConstitutionTerms,
  assertHigherLawTerms,
  assertPublicDebtTerms,
  type ConstitutionTerms,
  type HigherLawTerms,
  type PublicDebtTerms,
} from '@aivilization/governance';
import { assertJournalEntry, type JournalEntry } from '@aivilization/enterprise';
import {
  assertCompositeInventionSpec,
  assertPatentGrant,
  assertPatentLicense,
} from '@aivilization/knowledge';
import { assertConstructionLedger } from '@aivilization/materials';
import {
  assertDevelopmentPermit,
  assertGrantableParcel,
  type GrantableParcel,
  assertFieldDiffusionTerms,
  assertLandGrant,
  assertPropertyRecord,
  type DevelopmentPermitTerms,
  type FieldDiffusionTerms,
} from '@aivilization/premises';
import {
  assertCrossDistrictTransitTerms,
  assertMigrantPotentialCohort,
  assertNaturalizationConditions,
  type CrossDistrictTransitTerms,
  type MigrantPotentialCohort,
  type NaturalizationConditions,
} from '@aivilization/society';
import { assertCarrierQuote } from '@aivilization/commerce';
import { assertDistrictRentFact, type DistrictRentFact } from '@aivilization/economy';
import {
  assertDistrictUtilityLawTerms,
  type DistrictUtilityLawTerms,
} from '@aivilization/premises';

/** The custody clause's auction defaults. */
export type CourtCustodyTerms = {
  readonly version: 'court-custody-v1';
  readonly auctionStepBps: number;
  readonly minimumListingWindowMs: number;
  readonly custodyFeeBps?: number;
};

/** Assignable claims are registered only; the clause carries no other knob. */
export type TransferableClaimsTerms = {
  readonly version: 'transferable-claims-v1';
  readonly registerAssignments: true;
};

export type CompositeTerms = {
  readonly version: 'composite-invention-v1';
  readonly maximumRecursiveDepth: number;
  readonly depthReturnFactor: number;
  readonly registrationFee: number;
};

export type PatentsTerms = {
  readonly version: 'patents-v1';
  readonly maximumTermMs: number;
  readonly filingFee: number;
  /** Block Ⅱ (additive): the public offices whose holder rules an infringement suit. */
  readonly courtOfficeIds?: readonly string[];
};

export type FranchiseTerms = {
  readonly version: 'franchise-v1';
  readonly maximumRoyaltyBps: number;
  readonly maximumTermMs: number;
};

export type LandGrantTerms = {
  readonly version: 'land-grant-v1';
  readonly methods: readonly ('judicial-auction' | 'listed-floor-price' | 'negotiated-lease')[];
  readonly landFundAccountId?: string;
  /** Block Ⅱ (additive): the public parcels on offer, each with its method and published prices. */
  readonly parcels?: readonly GrantableParcel[];
  /** Block Ⅱ (additive): the public offices whose holder agrees a negotiated lease. */
  readonly grantOfficeIds?: readonly string[];
  /** Block Ⅱ (additive): the auction ladder's step and listing window. */
  readonly auctionStepBps?: number;
  readonly listingWindowMs?: number;
};

export type PropertyTerms = {
  readonly version: 'property-transfer-v1';
  readonly registrationFee: number;
  readonly transferFeeBps: number;
};

export type MortgageClauseTerms = Pick<
  MortgageTerms,
  'version' | 'minimumEquityBps' | 'annualRateBps' | 'termMonths' | 'installmentCount'
> & {
  /** The public bank's maximum loan-to-value share; private lenders set their own. */
  readonly maximumLoanToValueBps: number;
};

export type ConstructionLedgerTerms = {
  readonly version: 'built-stock-process-v1';
  readonly maximumWasteBps: number;
};

/** The opening fleet: vehicles the opening's carriers of one industry hold at founding. */
export type CarriageFleetTerms = {
  readonly industryTag: string;
  readonly vehiclesPerEnterprise: number;
  readonly capacityKg: number;
  readonly speedKmh: number;
  readonly fuelCommodity: string;
  readonly fuelPerKm: number;
};

export type PrivateCarriageTerms = {
  readonly version: 'private-carriage-v1';
  readonly maximumCapacityKg: number;
  readonly maximumTripDistanceM: number;
  /** Block Ⅲ additive: the opening fleet (absent: no vehicle at founding). */
  readonly fleet?: CarriageFleetTerms;
};

export type SubscriptionsTerms = {
  readonly version: 'subscriptions-v1';
  readonly maximumPeriodMs: number;
  readonly minimumPeriodMs: number;
};

/**
 * The closed set of district functions. W3's county had the first three; W4.F appends the metro's
 * central business district and south science-and-education new town (append-only).
 */
export const FUNCTIONAL_DISTRICT_FUNCTIONS = [
  'old-town-center',
  'west-residential',
  'east-industrial-logistics',
  'central-business',
  'south-science-education',
] as const;
export type FunctionalDistrictFunction = (typeof FUNCTIONAL_DISTRICT_FUNCTIONS)[number];

/** One functional district: a name, a function and the places that belong to it. */
export type FunctionalDistrictDefinition = {
  readonly districtId: string;
  readonly name: string;
  readonly function: FunctionalDistrictFunction;
  readonly placeIds: readonly string[];
  readonly areaId: string;
  /** Block Ⅲ additive: the place where cross-district lines stop in this district. */
  readonly gatewayPlaceId?: string;
};

/** Block Ⅲ additive: a committed distance between two districts' gateways. */
export type DistrictDistance = {
  readonly fromDistrictId: string;
  readonly toDistrictId: string;
  readonly distanceM: number;
};

export type FunctionalDistrictsTerms = {
  readonly version: 'functional-districts-v1';
  readonly districts: readonly FunctionalDistrictDefinition[];
  /** The town's shared utility law; the districts clause carries it for founding. */
  readonly utilityNetworkLawVersion: 'utility-network-v1';
  readonly townCentreDistrictId: string;
  /** Block Ⅲ additive: gateway-to-gateway distances (symmetric; absent: unknown route). */
  readonly distances?: readonly DistrictDistance[];
  /** Block Ⅲ additive: the network law per district (W2a base debt `utility-network-law`). */
  readonly utilityLaw?: DistrictUtilityLawTerms;
  /** Block Ⅲ additive: the opening slice's rent facts; the only source of the founding gradient. */
  readonly openingRents?: readonly DistrictRentFact[];
  /** Block Ⅲ additive: the district series' k (absent: the town statistics' k, else 3). */
  readonly seriesSuppressionK?: number;
};

/** The whole W3 part. Every clause is optional; absence is the feature-off state. */
export type W3Terms = {
  readonly custody?: CourtCustodyTerms;
  readonly insolvency?: InsolvencyProcedureTerms;
  readonly claims?: TransferableClaimsTerms;
  readonly covenants?: RestrictiveCovenantTerms;
  readonly constitution?: ConstitutionTerms;
  readonly publicDebt?: PublicDebtTerms;
  readonly higherLaw?: HigherLawTerms;
  readonly enterpriseLedger?: { readonly version: 'enterprise-ledger-v1' };
  readonly composite?: CompositeTerms;
  readonly patents?: PatentsTerms;
  readonly franchise?: FranchiseTerms;
  readonly permits?: DevelopmentPermitTerms;
  readonly landGrant?: LandGrantTerms;
  readonly property?: PropertyTerms;
  readonly mortgage?: MortgageClauseTerms;
  readonly districts?: FunctionalDistrictsTerms;
  readonly transit?: CrossDistrictTransitTerms;
  readonly diffusion?: FieldDiffusionTerms;
  readonly carriage?: PrivateCarriageTerms;
  readonly migrantLabor?: MigrantPotentialCohort;
  readonly naturalization?: NaturalizationConditions;
  readonly subscriptions?: SubscriptionsTerms;
  readonly constructionLedger?: ConstructionLedgerTerms;
};

const W3_KEYS = [
  'custody',
  'insolvency',
  'claims',
  'covenants',
  'constitution',
  'publicDebt',
  'higherLaw',
  'enterpriseLedger',
  'composite',
  'patents',
  'franchise',
  'permits',
  'landGrant',
  'property',
  'mortgage',
  'districts',
  'transit',
  'diffusion',
  'carriage',
  'migrantLabor',
  'naturalization',
  'subscriptions',
  'constructionLedger',
] as const satisfies readonly (keyof W3Terms)[];

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isBps = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 10_000;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

function assertCustodyTerms(terms: CourtCustodyTerms): void {
  if (!isRecord(terms) || terms.version !== 'court-custody-v1') throw new Error('version');
  if (
    !Number.isSafeInteger(terms.auctionStepBps) ||
    terms.auctionStepBps <= 0 ||
    terms.auctionStepBps >= 10_000
  )
    throw new Error('auction-step');
  if (!Number.isSafeInteger(terms.minimumListingWindowMs) || terms.minimumListingWindowMs <= 0)
    throw new Error('listing-window');
  if (terms.custodyFeeBps !== undefined && !isBps(terms.custodyFeeBps)) throw new Error('fee');
}

function assertClaimsTerms(terms: TransferableClaimsTerms): void {
  if (!isRecord(terms) || terms.version !== 'transferable-claims-v1') throw new Error('version');
  if (terms.registerAssignments !== true) throw new Error('register');
}

function assertCompositeTerms(terms: CompositeTerms): void {
  if (!isRecord(terms) || terms.version !== 'composite-invention-v1') throw new Error('version');
  if (!Number.isSafeInteger(terms.maximumRecursiveDepth) || terms.maximumRecursiveDepth < 1)
    throw new Error('depth');
  if (
    typeof terms.depthReturnFactor !== 'number' ||
    !Number.isFinite(terms.depthReturnFactor) ||
    terms.depthReturnFactor <= 0 ||
    terms.depthReturnFactor > 1
  )
    throw new Error('return-factor');
  if (
    typeof terms.registrationFee !== 'number' ||
    !Number.isFinite(terms.registrationFee) ||
    terms.registrationFee < 0
  )
    throw new Error('fee');
}

function assertPatentsTerms(terms: PatentsTerms): void {
  if (!isRecord(terms) || terms.version !== 'patents-v1') throw new Error('version');
  if (!Number.isSafeInteger(terms.maximumTermMs) || terms.maximumTermMs <= 0)
    throw new Error('term');
  if (
    typeof terms.filingFee !== 'number' ||
    !Number.isFinite(terms.filingFee) ||
    terms.filingFee < 0
  )
    throw new Error('fee');
}

function assertFranchiseTerms(terms: FranchiseTerms): void {
  if (!isRecord(terms) || terms.version !== 'franchise-v1') throw new Error('version');
  if (!isBps(terms.maximumRoyaltyBps)) throw new Error('royalty');
  if (!Number.isSafeInteger(terms.maximumTermMs) || terms.maximumTermMs <= 0)
    throw new Error('term');
}

function assertLandGrantTerms(terms: LandGrantTerms): void {
  if (!isRecord(terms) || terms.version !== 'land-grant-v1') throw new Error('version');
  if (!isArrayOf<LandGrantTerms['methods'][number]>(terms.methods) || terms.methods.length === 0)
    throw new Error('methods');
  for (const method of terms.methods)
    if (!['judicial-auction', 'listed-floor-price', 'negotiated-lease'].includes(method))
      throw new Error('method');
  if (terms.landFundAccountId !== undefined && typeof terms.landFundAccountId !== 'string')
    throw new Error('fund');
  if (terms.parcels !== undefined) {
    if (!isArrayOf<GrantableParcel>(terms.parcels)) throw new Error('parcels');
    const seen = new Set<string>();
    for (const parcel of terms.parcels) {
      assertGrantableParcel(parcel);
      if (seen.has(parcel.parcelId)) throw new Error(`duplicate-parcel:${parcel.parcelId}`);
      seen.add(parcel.parcelId);
      if (!terms.methods.includes(parcel.method))
        throw new Error(`parcel-method:${parcel.parcelId}`);
    }
  }
  if (
    terms.auctionStepBps !== undefined &&
    (!Number.isSafeInteger(terms.auctionStepBps) ||
      terms.auctionStepBps <= 0 ||
      terms.auctionStepBps >= 10_000)
  )
    throw new Error('auction-step');
  if (
    terms.listingWindowMs !== undefined &&
    (!Number.isSafeInteger(terms.listingWindowMs) || terms.listingWindowMs <= 0)
  )
    throw new Error('listing-window');
}

function assertPropertyTerms(terms: PropertyTerms): void {
  if (!isRecord(terms) || terms.version !== 'property-transfer-v1') throw new Error('version');
  if (
    typeof terms.registrationFee !== 'number' ||
    !Number.isFinite(terms.registrationFee) ||
    terms.registrationFee < 0
  )
    throw new Error('fee');
  if (!isBps(terms.transferFeeBps)) throw new Error('transfer-fee');
}

function assertMortgageClause(terms: MortgageClauseTerms): void {
  if (!isRecord(terms) || terms.version !== 'mortgage-v1') throw new Error('version');
  if (!isBps(terms.minimumEquityBps) || !isBps(terms.annualRateBps)) throw new Error('rate');
  if (!Number.isSafeInteger(terms.termMonths) || terms.termMonths <= 0) throw new Error('term');
  if (!Number.isSafeInteger(terms.installmentCount) || terms.installmentCount <= 0)
    throw new Error('installments');
  if (!isBps(terms.maximumLoanToValueBps)) throw new Error('ltv');
}

function assertDistrictsTerms(terms: FunctionalDistrictsTerms): void {
  if (!isRecord(terms) || terms.version !== 'functional-districts-v1') throw new Error('version');
  if (terms.utilityNetworkLawVersion !== 'utility-network-v1') throw new Error('utility-law');
  if (!isArrayOf<FunctionalDistrictDefinition>(terms.districts) || terms.districts.length === 0)
    throw new Error('districts');
  const ids = new Set<string>();
  for (const district of terms.districts) {
    if (typeof district.districtId !== 'string' || district.districtId.trim() === '')
      throw new Error('district-id');
    if (ids.has(district.districtId)) throw new Error('duplicate-district');
    ids.add(district.districtId);
    if (typeof district.name !== 'string' || district.name.trim() === '')
      throw new Error('district-name');
    if (!(FUNCTIONAL_DISTRICT_FUNCTIONS as readonly string[]).includes(district.function))
      throw new Error('district-function');
    if (typeof district.areaId !== 'string' || district.areaId.trim() === '')
      throw new Error('district-area');
    if (
      !isArrayOf<string>(district.placeIds) ||
      !district.placeIds.every((id: unknown) => typeof id === 'string')
    )
      throw new Error('district-places');
  }
  if (!ids.has(terms.townCentreDistrictId)) throw new Error('town-centre');
  const places = new Set<string>();
  for (const district of terms.districts)
    for (const placeId of district.placeIds) {
      if (places.has(placeId)) throw new Error(`place-in-two-districts:${placeId}`);
      places.add(placeId);
    }
  for (const district of terms.districts)
    if (
      district.gatewayPlaceId !== undefined &&
      !district.placeIds.includes(district.gatewayPlaceId)
    )
      throw new Error(`gateway-outside-district:${district.districtId}`);
  for (const distance of terms.distances ?? []) {
    if (!ids.has(distance.fromDistrictId) || !ids.has(distance.toDistrictId))
      throw new Error('distance-district');
    if (
      typeof distance.distanceM !== 'number' ||
      !Number.isFinite(distance.distanceM) ||
      distance.distanceM <= 0
    )
      throw new Error('distance-metres');
  }
  if (terms.utilityLaw !== undefined) assertDistrictUtilityLawTerms(terms.utilityLaw, [...ids]);
  for (const fact of terms.openingRents ?? []) {
    assertDistrictRentFact(fact);
    if (!ids.has(fact.districtId)) throw new Error(`rent-district:${fact.factId}`);
    if (fact.source !== 'opening-slice') throw new Error(`rent-source:${fact.factId}`);
  }
  if (
    terms.seriesSuppressionK !== undefined &&
    (!Number.isSafeInteger(terms.seriesSuppressionK) || terms.seriesSuppressionK < 1)
  )
    throw new Error('series-k');
}

function assertConstructionLedgerTerms(terms: ConstructionLedgerTerms): void {
  if (!isRecord(terms) || terms.version !== 'built-stock-process-v1') throw new Error('version');
  if (!isBps(terms.maximumWasteBps)) throw new Error('waste');
}

function assertCarriageTerms(terms: PrivateCarriageTerms): void {
  if (!isRecord(terms) || terms.version !== 'private-carriage-v1') throw new Error('version');
  if (
    typeof terms.maximumCapacityKg !== 'number' ||
    !Number.isFinite(terms.maximumCapacityKg) ||
    terms.maximumCapacityKg <= 0
  )
    throw new Error('capacity');
  if (
    typeof terms.maximumTripDistanceM !== 'number' ||
    !Number.isFinite(terms.maximumTripDistanceM) ||
    terms.maximumTripDistanceM <= 0
  )
    throw new Error('distance');
  if (terms.fleet !== undefined) {
    const fleet = terms.fleet;
    if (!isRecord(fleet) || typeof fleet.industryTag !== 'string' || fleet.industryTag === '')
      throw new Error('fleet');
    if (!Number.isSafeInteger(fleet.vehiclesPerEnterprise) || fleet.vehiclesPerEnterprise < 1)
      throw new Error('fleet-size');
    for (const key of ['capacityKg', 'speedKmh', 'fuelPerKm'] as const)
      if (typeof fleet[key] !== 'number' || !Number.isFinite(fleet[key]) || fleet[key] <= 0)
        throw new Error(`fleet-${key}`);
    if (fleet.capacityKg > terms.maximumCapacityKg) throw new Error('fleet-capacity');
    if (typeof fleet.fuelCommodity !== 'string' || fleet.fuelCommodity === '')
      throw new Error('fleet-fuel');
  }
}

function assertSubscriptionsTerms(terms: SubscriptionsTerms): void {
  if (!isRecord(terms) || terms.version !== 'subscriptions-v1') throw new Error('version');
  if (!Number.isSafeInteger(terms.maximumPeriodMs) || terms.maximumPeriodMs <= 0)
    throw new Error('max-period');
  if (!Number.isSafeInteger(terms.minimumPeriodMs) || terms.minimumPeriodMs <= 0)
    throw new Error('min-period');
  if (terms.minimumPeriodMs > terms.maximumPeriodMs) throw new Error('period-order');
}

/** Throws `invalid-w3-terms:<detail>`. */
export function assertW3Terms(terms: W3Terms): void {
  if (!isRecord(terms)) throw new Error('invalid-w3-terms:shape');
  for (const key of Object.keys(terms))
    if (!(W3_KEYS as readonly string[]).includes(key))
      throw new Error(`invalid-w3-terms:unknown:${key}`);
  const part = (name: string, assert: () => void) => {
    try {
      assert();
    } catch (error) {
      throw new Error(
        `invalid-w3-terms:${name}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  if (terms.custody !== undefined) part('custody', () => assertCustodyTerms(terms.custody!));
  if (terms.insolvency !== undefined)
    part('insolvency', () => assertInsolvencyProcedureTerms(terms.insolvency!));
  if (terms.claims !== undefined) part('claims', () => assertClaimsTerms(terms.claims!));
  if (terms.covenants !== undefined)
    part('covenants', () => assertRestrictiveCovenantTerms(terms.covenants!));
  if (terms.constitution !== undefined)
    part('constitution', () => assertConstitutionTerms(terms.constitution!));
  if (terms.publicDebt !== undefined)
    part('publicDebt', () => assertPublicDebtTerms(terms.publicDebt!));
  if (terms.higherLaw !== undefined)
    part('higherLaw', () => assertHigherLawTerms(terms.higherLaw!));
  if (terms.enterpriseLedger !== undefined) {
    const clause = terms.enterpriseLedger;
    if (!isRecord(clause) || clause.version !== 'enterprise-ledger-v1')
      part('enterpriseLedger', () => {
        throw new Error('version');
      });
  }
  if (terms.composite !== undefined)
    part('composite', () => assertCompositeTerms(terms.composite!));
  if (terms.patents !== undefined) part('patents', () => assertPatentsTerms(terms.patents!));
  if (terms.franchise !== undefined)
    part('franchise', () => assertFranchiseTerms(terms.franchise!));
  if (terms.permits !== undefined)
    part('permits', () => {
      if (!isRecord(terms.permits) || terms.permits.version !== 'development-permit-v1')
        throw new Error('version');
    });
  if (terms.landGrant !== undefined)
    part('landGrant', () => assertLandGrantTerms(terms.landGrant!));
  if (terms.property !== undefined) part('property', () => assertPropertyTerms(terms.property!));
  if (terms.mortgage !== undefined) part('mortgage', () => assertMortgageClause(terms.mortgage!));
  if (terms.districts !== undefined)
    part('districts', () => assertDistrictsTerms(terms.districts!));
  if (terms.transit !== undefined)
    part('transit', () => assertCrossDistrictTransitTerms(terms.transit!));
  if (terms.diffusion !== undefined)
    part('diffusion', () => assertFieldDiffusionTerms(terms.diffusion!));
  if (terms.carriage !== undefined) part('carriage', () => assertCarriageTerms(terms.carriage!));
  if (terms.migrantLabor !== undefined)
    part('migrantLabor', () => assertMigrantPotentialCohort(terms.migrantLabor!));
  if (terms.naturalization !== undefined)
    part('naturalization', () => assertNaturalizationConditions(terms.naturalization!));
  if (terms.subscriptions !== undefined)
    part('subscriptions', () => assertSubscriptionsTerms(terms.subscriptions!));
  if (terms.constructionLedger !== undefined)
    part('constructionLedger', () => assertConstructionLedgerTerms(terms.constructionLedger!));
}

/**
 * Every good name the W3 clauses introduce. The frozen clauses name none directly (the fixture
 * names its own tables); kept for the definition's cross part check.
 */
export function w3NamedGoods(terms: W3Terms): string[] {
  void terms;
  return [];
}

/** Every industry tag the W3 clauses introduce (none frozen yet). */
export function w3IndustryTags(terms: W3Terms): string[] {
  void terms;
  return [];
}

/** True when a W3 name is a non-empty, trimmed label. */
export function isW3Name(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0;
}

/**
 * Structural checks a block needs when it composes a clause with a concrete record. Kept here so
 * the frozen contracts have one entry point and no block reaches into another's validator set.
 */
export function assertW3ClauseRecord(input: {
  readonly custodyAccount?: Parameters<typeof assertCourtCustodyAccount>[0];
  readonly auction?: Parameters<typeof assertJudicialAuctionTerms>[0];
  readonly claimAssignment?: Parameters<typeof assertClaimAssignment>[0];
  readonly journalEntry?: JournalEntry;
  readonly bond?: PublicBondTerms;
  readonly mortgage?: MortgageTerms;
  readonly composite?: Parameters<typeof assertCompositeInventionSpec>[0];
  readonly patent?: Parameters<typeof assertPatentGrant>[0];
  readonly license?: Parameters<typeof assertPatentLicense>[0];
  readonly permit?: Parameters<typeof assertDevelopmentPermit>[0];
  readonly landGrant?: Parameters<typeof assertLandGrant>[0];
  readonly property?: Parameters<typeof assertPropertyRecord>[0];
  readonly construction?: Parameters<typeof assertConstructionLedger>[0];
  readonly carrierQuote?: Parameters<typeof assertCarrierQuote>[0];
}): void {
  if (input.custodyAccount !== undefined) assertCourtCustodyAccount(input.custodyAccount);
  if (input.auction !== undefined) assertJudicialAuctionTerms(input.auction);
  if (input.claimAssignment !== undefined) assertClaimAssignment(input.claimAssignment);
  if (input.journalEntry !== undefined) assertJournalEntry(input.journalEntry);
  if (input.bond !== undefined) assertPublicBondTerms(input.bond);
  if (input.mortgage !== undefined) assertMortgageTerms(input.mortgage);
  if (input.composite !== undefined) assertCompositeInventionSpec(input.composite);
  if (input.patent !== undefined) assertPatentGrant(input.patent);
  if (input.license !== undefined) assertPatentLicense(input.license);
  if (input.permit !== undefined) assertDevelopmentPermit(input.permit);
  if (input.landGrant !== undefined) assertLandGrant(input.landGrant);
  if (input.property !== undefined) assertPropertyRecord(input.property);
  if (input.construction !== undefined) assertConstructionLedger(input.construction);
  if (input.carrierQuote !== undefined) assertCarrierQuote(input.carrierQuote);
}
