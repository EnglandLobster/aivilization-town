/**
 * The W3 event vocabulary, frozen in Wave 0 (RFC W3 §7 W3.1).
 *
 * Every W3 fact is a world event. The projection-side families (institutions, property, city)
 * register empty appliers in `worldAppliers.ts`; the worker-side subscription visibility folds in
 * `w3StateAppliers.ts`. A payload carries every final fact a replay needs, and a field a replay can
 * derive from an earlier fact is optional with an explicit normalization default (AGENTS.md §4).
 *
 * Types and version constants only. No decision, no ledger and no state lives here.
 */
import type { EventEnvelope } from '@aivilization/sim-core';
import type { AccountingTransaction, DistrictSeriesPublication } from '@aivilization/economy';
import type {
  CourtCustodyAccount,
  JudicialAuctionReading,
  JudicialAuctionTerms,
  RestrictiveCovenant,
} from '@aivilization/authority';
import type {
  ClaimAssignment,
  InsolvencyClaim,
  InsolvencyDistribution,
  InsolvencyPlan,
  InsolvencyProcedureRecord,
  PublicBondTerms,
  MortgageInstallment,
  MortgageTerms,
} from '@aivilization/credit';
import type {
  ConstitutionAmendment,
  PublicDebtIssuance,
  PublicDebtReading,
} from '@aivilization/governance';
import type { JournalEntry } from '@aivilization/enterprise';
import type {
  CompositeInventionSpec,
  FormatTemplate,
  FranchiseAgreement,
  PatentGrant,
  PatentLicense,
} from '@aivilization/knowledge';
import type { CompositeProcessSpec } from '@aivilization/materials';
import type {
  DevelopmentPermit,
  FieldDiffusionTerms,
  LandGrant,
  PropertyRecord,
  PropertyTransfer,
} from '@aivilization/premises';
import type { CarrierQuote, CarriageAgreement, FranchiseSign } from '@aivilization/commerce';
import type { CrossDistrictLine, MigrantAccess, NaturalizationClaim } from '@aivilization/society';

/** The subscription clause is information data; `world` never imports `information` (RFC W3 §3). */
export type W3SubscriptionTerms = Readonly<Record<string, unknown>>;

/** Custody and its only liquidation path (D4). */
export type CustodyOpenedPayload = {
  readonly account: CourtCustodyAccount;
  readonly transaction?: AccountingTransaction;
};
export type CustodyMovedPayload = {
  readonly custodyId: string;
  readonly fromId: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type JudicialAuctionListedPayload = {
  readonly terms: JudicialAuctionTerms;
  readonly at: number;
};
export type JudicialAuctionSettledPayload = {
  readonly auctionId: string;
  readonly reading: JudicialAuctionReading;
  readonly buyerId?: string;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

/** The insolvency procedure (D5). */
export type InsolvencyFiledPayload = {
  readonly caseId: string;
  readonly debtorId: string;
  readonly debtorKind: InsolvencyProcedureRecord['debtorKind'];
  readonly applicantId: string;
  readonly factRefs: readonly string[];
  readonly at: number;
};
export type InsolvencyAcceptedPayload = {
  readonly record: InsolvencyProcedureRecord;
  readonly administratorId: string;
  readonly suspendedGrantIds: readonly string[];
  readonly at: number;
};
export type InsolvencyClaimFiledPayload = {
  readonly claim: InsolvencyClaim;
};
export type InsolvencyPlanFiledPayload = {
  readonly plan: InsolvencyPlan;
};
export type InsolvencyVotedPayload = {
  readonly caseId: string;
  readonly votes: readonly {
    readonly tier: string;
    readonly inFavorCount: number;
    readonly againstCount: number;
    readonly inFavorAmount: number;
    readonly againstAmount: number;
    readonly passed: boolean;
  }[];
  readonly at: number;
};
export type InsolvencyDistributionRecordedPayload = {
  readonly distribution: InsolvencyDistribution;
  readonly transactions?: readonly AccountingTransaction[];
};
export type InsolvencyClosedPayload = {
  readonly caseId: string;
  readonly outcome: 'liquidated' | 'reorganized' | 'dismissed';
  readonly at: number;
};

/** Assignable claims (D8). */
export type ClaimAssignedPayload = {
  readonly assignment: ClaimAssignment;
};

/** Voluntary restrictions (D8). */
export type CovenantRegisteredPayload = {
  readonly covenant: RestrictiveCovenant;
};
export type CovenantBreachRecordedPayload = {
  readonly covenantId: string;
  readonly breachId: string;
  readonly factRefs: readonly string[];
  readonly at: number;
};

/** Constitution and higher law (D6). */
export type ConstitutionAmendedPayload = {
  readonly amendment: ConstitutionAmendment;
  readonly at: number;
};
export type ConstitutionAmendmentRefusedPayload = {
  readonly amendmentId: string;
  readonly ruleId: string;
  readonly reason: string;
  readonly at: number;
};

/** Public debt (D7). */
export type PublicDebtIssuedPayload = {
  readonly issuance: PublicDebtIssuance;
  readonly bond: PublicBondTerms;
  readonly reading: PublicDebtReading;
};
export type PublicDebtSubscribedPayload = {
  readonly issuanceId: string;
  readonly subscriberId: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type PublicDebtPaymentMadePayload = {
  readonly bondId: string;
  readonly holderId: string;
  readonly coupon: number;
  readonly principal: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type PublicDebtDefaultedPayload = {
  readonly issuanceId: string;
  readonly reading: PublicDebtReading;
  readonly at: number;
};
export type PublicDebtTighteningPayload = {
  readonly issuanceId: string;
  readonly status: 'defaulted' | 'receivership' | 'recovered';
  readonly essentialServices: readonly string[];
  readonly at: number;
};

/**
 * A discretionary or essential public spending act under the constitution (block Ⅰ, additive):
 * the treasury pays a payee for a named service; statutory tightening refuses non-essential ones.
 */
export type PublicSpendingRecordedPayload = {
  readonly spendingId: string;
  readonly institutionId?: string;
  readonly service: string;
  readonly payeeId: string;
  readonly actorId: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

/** Ledger entries (W2a base debt). */
export type LedgerEntryCommittedPayload = {
  readonly entry: JournalEntry;
};

/** Composite invention, patents and formats (D9). */
export type CompositeInventionRegisteredPayload = {
  readonly specification: CompositeInventionSpec;
  readonly process: CompositeProcessSpec;
  readonly transaction?: AccountingTransaction;
};
export type CompositeInventionRefusedPayload = {
  readonly specificationId: string;
  readonly ruleId: 'T1' | 'T2' | 'T11' | 'T12';
  readonly reason: string;
  readonly at: number;
};
export type PatentGrantedPayload = {
  readonly grant: PatentGrant;
  readonly transaction?: AccountingTransaction;
};
export type PatentExpiredPayload = {
  readonly patentId: string;
  readonly at: number;
};
export type PatentLicensedPayload = {
  readonly license: PatentLicense;
  readonly transaction?: AccountingTransaction;
};
export type FormatTemplateRegisteredPayload = {
  readonly template: FormatTemplate;
  readonly transaction?: AccountingTransaction;
};
export type FranchiseAgreedPayload = {
  readonly agreement: FranchiseAgreement;
  readonly transaction?: AccountingTransaction;
};
export type FranchiseSignPostedPayload = {
  readonly sign: FranchiseSign;
};
export type FranchiseSignWithdrawnPayload = {
  readonly signId: string;
  readonly at: number;
};

/** Permits, land grants, property and mortgages (D10). */
export type DevelopmentPermitAppliedPayload = {
  readonly permit: DevelopmentPermit;
};
export type DevelopmentPermitDecidedPayload = {
  readonly permit: DevelopmentPermit;
  readonly at: number;
};
export type LandGrantedPayload = {
  readonly grant: LandGrant;
  readonly transaction: AccountingTransaction;
};
export type PropertyRegisteredPayload = {
  readonly record: PropertyRecord;
};
export type PropertyTransferredPayload = {
  readonly transfer: PropertyTransfer;
  readonly record: PropertyRecord;
  readonly transaction: AccountingTransaction;
};
export type PropertyLienPayload = {
  readonly propertyId: string;
  readonly lienId: string;
  readonly kind: string;
  readonly holderId: string;
  readonly amount: number;
  readonly at: number;
};
export type MortgageIssuedPayload = {
  readonly terms: MortgageTerms;
  readonly transaction: AccountingTransaction;
};
export type MortgageInstallmentPaidPayload = {
  readonly installment: MortgageInstallment;
  readonly transaction: AccountingTransaction;
};
export type MortgageDefaultedPayload = {
  readonly mortgageId: string;
  readonly at: number;
};
export type MortgageEnforcedPayload = {
  readonly mortgageId: string;
  readonly auctionId: string;
  readonly at: number;
};

/** Districts, transit, diffusion and carriage (D11–D12). */
export type DistrictPlanAdoptedPayload = {
  readonly districtIds: readonly string[];
  readonly at: number;
};
export type DistrictSeriesPublishedPayload = {
  readonly publication: DistrictSeriesPublication;
};
export type TransitLineOpenedPayload = {
  readonly line: CrossDistrictLine;
  readonly at: number;
  /** Block Ⅲ additive: the public official who published a changed headway or fare. */
  readonly publishedBy?: string;
};
export type TransitDepartedPayload = {
  readonly lineId: string;
  readonly at: number;
  readonly seatsTaken: number;
  /** Block Ⅲ additive: the riders who boarded and the rides they held. */
  readonly riders?: readonly {
    readonly rideId: string;
    readonly riderId: string;
    readonly fromPlaceId: string;
    readonly toPlaceId: string;
    readonly arrivesAt: number;
  }[];
  /** Block Ⅲ additive: booked rides whose rider was not at the stop when the bus left. */
  readonly missedRideIds?: readonly string[];
  /**
   * W4.F additive (`tiered-public-services-v1`, D11): the departure's operating cost paid from the
   * line's public budget account to the outside operator. Absent on every town without the cost.
   */
  readonly operatingCost?: { readonly amount: number; readonly transaction: AccountingTransaction };
  /**
   * W4.F additive: the budget account could not cover the operating cost, so the bus did not leave;
   * every booked ride is in `missedRideIds` and nobody boarded.
   */
  readonly stoppedForBudget?: { readonly shortfall: number };
};
/** Block Ⅲ additive: one booked seat on a line's next departure, the fare paid to the treasury. */
export type TransitRideBookedPayload = {
  readonly rideId: string;
  readonly lineId: string;
  readonly riderId: string;
  readonly fromDistrictId: string;
  readonly toDistrictId: string;
  readonly departureAt: number;
  readonly fare: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};
export type FieldDiffusedPayload = {
  readonly terms: FieldDiffusionTerms;
  readonly at: number;
  /** Block Ⅲ additive: the integer readings after the settled steps. */
  readonly readings?: Readonly<Record<string, number>>;
  /** Block Ⅲ additive: the day's committed sources, in the same integer units. */
  readonly daySources?: Readonly<Record<string, number>>;
  readonly settledThrough?: number;
  readonly steps?: number;
};
export type CarrierQuotePostedPayload = {
  readonly quote: CarrierQuote;
  /** Block Ⅲ additive: the vehicle that runs the trip and its departure instant. */
  readonly vehicleId?: string;
  readonly departAt?: number;
  readonly distanceM?: number;
};
export type CarriageAgreedPayload = {
  readonly agreement: CarriageAgreement;
  readonly transaction: AccountingTransaction;
  /** Block Ⅲ additive: the goods that leave the shipper's stock for the vehicle. */
  readonly cargo?: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly consigneeId?: string;
};
/** Block Ⅲ additive: a trip arrived; its goods change holder and the fuel it burned is consumed. */
export type CarriageDeliveredPayload = {
  readonly quoteId: string;
  readonly carrierId: string;
  readonly vehicleId: string;
  readonly deliveries: readonly {
    readonly agreementId: string;
    readonly consigneeId: string;
    readonly cargo: readonly { readonly commodity: string; readonly quantity: number }[];
  }[];
  readonly fuel: { readonly commodity: string; readonly quantity: number };
  readonly distanceKm: number;
  readonly at: number;
};
/** Block Ⅲ additive: a district network grew by one expansion process. */
export type UtilityNetworkExpandedPayload = {
  readonly districtId: string;
  readonly carrier: string;
  readonly capacityBefore: number;
  readonly capacityAfter: number;
  readonly contractorId: string;
  readonly commissionedBy: string;
  readonly materials: readonly { readonly commodity: string; readonly quantity: number }[];
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

/** Migrant labour and naturalization (D13). */
export type MigrantConsideredPayload = {
  readonly cohortId: string;
  readonly visitorId: string;
  readonly at: number;
  readonly came: boolean;
};
export type MigrantAccessGrantedPayload = {
  readonly access: MigrantAccess;
  /** Block Ⅲ additive: the boundary wallet's opening balance and where the migrant stands. */
  readonly walletBalance?: number;
  readonly placeId?: string;
  readonly occupation?: string;
  readonly at?: number;
};
export type MigrantEmployedPayload = {
  readonly visitorId: string;
  readonly employerId: string;
  readonly contractId: string;
  readonly at: number;
  /** Block Ⅲ additive: the agreed daily wage. */
  readonly wagePerDay?: number;
};
/** Block Ⅲ additive: a wage paid to a non-resident (a domestic account to the boundary wallet). */
export type MigrantWagePaidPayload = {
  readonly visitorId: string;
  readonly employerId: string;
  readonly contractId: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
/** Block Ⅲ additive: a rented room; the rent leaves the boundary wallet for the landlord. */
export type MigrantHousedPayload = {
  readonly visitorId: string;
  readonly landlordId: string;
  readonly placeId: string;
  readonly districtId: string;
  readonly monthlyRent: number;
  readonly floorAreaM2: number;
  readonly paidThrough: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type MigrantRemittedPayload = {
  readonly visitorId: string;
  readonly amount: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};
export type NaturalizationClaimedPayload = {
  readonly claim: NaturalizationClaim;
};
export type NaturalizationRegisteredPayload = {
  readonly claimId: string;
  readonly residentId: string;
  readonly transaction: AccountingTransaction;
  readonly at: number;
  /** Block Ⅲ additive: where the new resident lives. */
  readonly residenceLocationId?: string;
};

/** Subscriptions (D14). */
export type SubscriptionOpenedPayload = {
  readonly terms: W3SubscriptionTerms;
  readonly transaction?: AccountingTransaction;
};
export type SubscriptionEndedPayload = {
  readonly subscriptionId: string;
  readonly at: number;
  /** Block Ⅲ additive: the party who ended it early. */
  readonly endedBy?: string;
};
/** Block Ⅲ additive: an item readable only by its author's valid subscription counterparties. */
export type SubscriberPostPublishedPayload = {
  readonly postId: string;
  readonly authorId: string;
  readonly body: string;
  readonly visibility: 'agreed-counterparty';
  readonly at: number;
};

export const W3_EVENT_TYPES = [
  'CustodyOpened',
  'CustodyDeposited',
  'CustodyWithdrawn',
  'JudicialAuctionListed',
  'JudicialAuctionLowered',
  'JudicialAuctionSold',
  'InsolvencyFiled',
  'InsolvencyAccepted',
  'InsolvencyClaimFiled',
  'InsolvencyPlanFiled',
  'InsolvencyVoted',
  'InsolvencyDistributionRecorded',
  'InsolvencyClosed',
  'ClaimAssigned',
  'CovenantRegistered',
  'CovenantBreachRecorded',
  'ConstitutionAmended',
  'ConstitutionAmendmentRefused',
  'PublicDebtIssued',
  'PublicDebtSubscribed',
  'PublicDebtPaymentMade',
  'PublicDebtDefaulted',
  'PublicDebtTighteningStarted',
  'PublicDebtReceivershipStarted',
  'PublicDebtRecovered',
  'PublicSpendingRecorded',
  'LedgerEntryCommitted',
  'CompositeInventionRegistered',
  'CompositeInventionRefused',
  'PatentGranted',
  'PatentExpired',
  'PatentLicensed',
  'FormatTemplateRegistered',
  'FranchiseAgreed',
  'FranchiseSignPosted',
  'FranchiseSignWithdrawn',
  'DevelopmentPermitApplied',
  'DevelopmentPermitDecided',
  'LandGranted',
  'PropertyRegistered',
  'PropertyTransferred',
  'PropertyLienRegistered',
  'PropertyLienReleased',
  'MortgageIssued',
  'MortgageInstallmentPaid',
  'MortgageDefaulted',
  'MortgageEnforced',
  'DistrictPlanAdopted',
  'DistrictSeriesPublished',
  'TransitLineOpened',
  'TransitDeparted',
  'FieldDiffused',
  'CarrierQuotePosted',
  'CarriageAgreed',
  'MigrantConsidered',
  'MigrantAccessGranted',
  'MigrantEmployed',
  'MigrantRemitted',
  'NaturalizationClaimed',
  'NaturalizationRegistered',
  'SubscriptionOpened',
  'SubscriptionEnded',
  'TransitRideBooked',
  'CarriageDelivered',
  'UtilityNetworkExpanded',
  'MigrantWagePaid',
  'MigrantHoused',
  'SubscriberPostPublished',
] as const;
export type W3EventType = (typeof W3_EVENT_TYPES)[number];

export type W3EventPayloadByType = {
  readonly CustodyOpened: CustodyOpenedPayload;
  readonly CustodyDeposited: CustodyMovedPayload;
  readonly CustodyWithdrawn: CustodyMovedPayload;
  readonly JudicialAuctionListed: JudicialAuctionListedPayload;
  readonly JudicialAuctionLowered: JudicialAuctionListedPayload;
  readonly JudicialAuctionSold: JudicialAuctionSettledPayload;
  readonly InsolvencyFiled: InsolvencyFiledPayload;
  readonly InsolvencyAccepted: InsolvencyAcceptedPayload;
  readonly InsolvencyClaimFiled: InsolvencyClaimFiledPayload;
  readonly InsolvencyPlanFiled: InsolvencyPlanFiledPayload;
  readonly InsolvencyVoted: InsolvencyVotedPayload;
  readonly InsolvencyDistributionRecorded: InsolvencyDistributionRecordedPayload;
  readonly InsolvencyClosed: InsolvencyClosedPayload;
  readonly ClaimAssigned: ClaimAssignedPayload;
  readonly CovenantRegistered: CovenantRegisteredPayload;
  readonly CovenantBreachRecorded: CovenantBreachRecordedPayload;
  readonly ConstitutionAmended: ConstitutionAmendedPayload;
  readonly ConstitutionAmendmentRefused: ConstitutionAmendmentRefusedPayload;
  readonly PublicDebtIssued: PublicDebtIssuedPayload;
  readonly PublicDebtSubscribed: PublicDebtSubscribedPayload;
  readonly PublicDebtPaymentMade: PublicDebtPaymentMadePayload;
  readonly PublicDebtDefaulted: PublicDebtDefaultedPayload;
  readonly PublicDebtTighteningStarted: PublicDebtTighteningPayload;
  readonly PublicDebtReceivershipStarted: PublicDebtTighteningPayload;
  readonly PublicDebtRecovered: PublicDebtTighteningPayload;
  readonly PublicSpendingRecorded: PublicSpendingRecordedPayload;
  readonly LedgerEntryCommitted: LedgerEntryCommittedPayload;
  readonly CompositeInventionRegistered: CompositeInventionRegisteredPayload;
  readonly CompositeInventionRefused: CompositeInventionRefusedPayload;
  readonly PatentGranted: PatentGrantedPayload;
  readonly PatentExpired: PatentExpiredPayload;
  readonly PatentLicensed: PatentLicensedPayload;
  readonly FormatTemplateRegistered: FormatTemplateRegisteredPayload;
  readonly FranchiseAgreed: FranchiseAgreedPayload;
  readonly FranchiseSignPosted: FranchiseSignPostedPayload;
  readonly FranchiseSignWithdrawn: FranchiseSignWithdrawnPayload;
  readonly DevelopmentPermitApplied: DevelopmentPermitAppliedPayload;
  readonly DevelopmentPermitDecided: DevelopmentPermitDecidedPayload;
  readonly LandGranted: LandGrantedPayload;
  readonly PropertyRegistered: PropertyRegisteredPayload;
  readonly PropertyTransferred: PropertyTransferredPayload;
  readonly PropertyLienRegistered: PropertyLienPayload;
  readonly PropertyLienReleased: PropertyLienPayload;
  readonly MortgageIssued: MortgageIssuedPayload;
  readonly MortgageInstallmentPaid: MortgageInstallmentPaidPayload;
  readonly MortgageDefaulted: MortgageDefaultedPayload;
  readonly MortgageEnforced: MortgageEnforcedPayload;
  readonly DistrictPlanAdopted: DistrictPlanAdoptedPayload;
  readonly DistrictSeriesPublished: DistrictSeriesPublishedPayload;
  readonly TransitLineOpened: TransitLineOpenedPayload;
  readonly TransitDeparted: TransitDepartedPayload;
  readonly FieldDiffused: FieldDiffusedPayload;
  readonly CarrierQuotePosted: CarrierQuotePostedPayload;
  readonly CarriageAgreed: CarriageAgreedPayload;
  readonly MigrantConsidered: MigrantConsideredPayload;
  readonly MigrantAccessGranted: MigrantAccessGrantedPayload;
  readonly MigrantEmployed: MigrantEmployedPayload;
  readonly MigrantRemitted: MigrantRemittedPayload;
  readonly NaturalizationClaimed: NaturalizationClaimedPayload;
  readonly NaturalizationRegistered: NaturalizationRegisteredPayload;
  readonly SubscriptionOpened: SubscriptionOpenedPayload;
  readonly SubscriptionEnded: SubscriptionEndedPayload;
  readonly TransitRideBooked: TransitRideBookedPayload;
  readonly CarriageDelivered: CarriageDeliveredPayload;
  readonly UtilityNetworkExpanded: UtilityNetworkExpandedPayload;
  readonly MigrantWagePaid: MigrantWagePaidPayload;
  readonly MigrantHoused: MigrantHousedPayload;
  readonly SubscriberPostPublished: SubscriberPostPublishedPayload;
};

export type W3EventOf<TType extends W3EventType> = EventEnvelope<
  TType,
  W3EventPayloadByType[TType]
>;

export type W3Event = {
  readonly [TType in W3EventType]: W3EventOf<TType>;
}[W3EventType];
/** The three block appliers' shared shape: a fact family is owned by exactly one of them. */
export const W3_BLOCK_APPLIER_NAMES = [
  'w3InstitutionApplier',
  'w3PropertyApplier',
  'w3CityApplier',
] as const;
export type W3BlockApplierName = (typeof W3_BLOCK_APPLIER_NAMES)[number];
