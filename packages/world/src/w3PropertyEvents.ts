/**
 * Block Ⅱ's additive event vocabulary (RFC W3 §4 D9–D10).
 *
 * The Wave 0 vocabulary (`w3Events.ts`) stays frozen. Block Ⅱ needs a few facts it does not name
 * (a composite production run, a royalty payment, a patent suit and its ruling, the construction
 * ledger's start and completion) and a few final values beside frozen payloads (a composite's
 * registrant and law reading, a grant's parcel data, a mortgage's lien). Each is declared here as
 * an additive type: a frozen payload plus optional fields, or a new event that only the block Ⅱ
 * applier owns. A replay applies exactly these committed values and never decides again
 * (AGENTS.md §4); no other family ever sees one of these events.
 *
 * Types and the event-type list only; no decision and no state lives here.
 */
import type { PropertyInheritedPayload } from './residentEstateTitles';
import type { AccountingTransaction } from '@aivilization/economy';
import type { CompositeReading, FormatTemplate } from '@aivilization/knowledge';
import type { ConstructionLedger } from '@aivilization/materials';
import type {
  BuiltFloor,
  BuiltStockLaw,
  GrantableParcel,
  PropertyRecord,
} from '@aivilization/premises';
import type {
  CompositeInventionRefusedPayload,
  CompositeInventionRegisteredPayload,
  DevelopmentPermitDecidedPayload,
  FormatTemplateRegisteredPayload,
  LandGrantedPayload,
  PropertyRegisteredPayload,
  PropertyTransferredPayload,
} from './w3Events';

/** A decided permit plus the change-of-use fee transaction when one is charged on grant. */
export type W3DevelopmentPermitDecidedPayload = DevelopmentPermitDecidedPayload & {
  readonly transaction?: AccountingTransaction;
};

/** The frozen registration plus the registrant, the parent quantities and the law's reading. */
export type W3CompositeRegisteredPayload = CompositeInventionRegisteredPayload & {
  readonly registrantId: string;
  readonly quantities: Readonly<Record<string, number>>;
  readonly reading: CompositeReading;
  readonly label?: string;
};

export type W3CompositeRefusedPayload = CompositeInventionRefusedPayload & {
  readonly registrantId?: string;
};

/**
 * One composite production run: real goods out of the producer's inventory, the composite's output
 * commodity in. `licenseId` names the licence it ran under, if any; a run without licence or
 * holding of a patented composite is still committed (infringement is physically possible).
 */
export type CompositeProducedPayload = {
  readonly runId: string;
  readonly specificationId: string;
  readonly producerId: string;
  readonly inputs: Readonly<Record<string, number>>;
  readonly outputCommodity: string;
  readonly quantity: number;
  /** The output's committed reference value at production (quantity × reference price). */
  readonly outputValue: number;
  readonly licenseId?: string;
  readonly at: number;
};

export type PatentRoyaltyPaidPayload = {
  readonly licenseId: string;
  readonly patentId: string;
  readonly units: number;
  readonly amount: number;
  readonly runId: string;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

export type W3FormatTemplateRegisteredPayload = FormatTemplateRegisteredPayload & {
  readonly template: FormatTemplate;
  readonly registrantId: string;
};

export type FranchiseRoyaltyPaidPayload = {
  readonly agreementId: string;
  /** The committed takings this payment covers (cumulative through `at`). */
  readonly salesThrough: number;
  readonly sales: number;
  readonly royalty: number;
  readonly transaction: AccountingTransaction;
  readonly at: number;
};

/** The grant plus the parcel it made buildable (area and district for the built-stock ceilings). */
export type W3LandGrantedPayload = LandGrantedPayload & {
  readonly parcel: GrantableParcel;
  readonly landFundAccountId: string;
};

/** A registration plus the committed price fact it starts from (a grant price), if any. */
export type W3PropertyRegisteredPayload = PropertyRegisteredPayload & {
  readonly price?: { readonly price: number; readonly at: number; readonly factId: string };
};

/**
 * A sale, or an enforced transfer that ends a lien: a judicial sale whose price is split between
 * the lien holder and the owner in the same commit, or a security right's foreclosure (the title
 * goes to the lien holder, no money moves).
 */
export type W3PropertyTransferredPayload = PropertyTransferredPayload & {
  readonly enforcement?: {
    readonly lienId: string;
    readonly toLender: number;
    readonly toOwner: number;
    readonly shortfall: number;
    /** A security right's foreclosure: no sale, so the last committed price stays. */
    readonly foreclosure?: true;
  };
};

/**
 * A construction process opened on a permitted parcel. The booked materials leave the builder's
 * inventory here and stay in the process until it completes.
 */
export type ConstructionStartedPayload = {
  readonly processId: string;
  readonly permitId?: string;
  readonly parcelId: string;
  readonly buildingId: string;
  /** The party who executes the work (same as principalId for a self-build). */
  readonly builderId: string;
  /** S5: the client whose parcel and materials are used and who receives the title. */
  readonly principalId?: string;
  /** S5: whose inventory the materials leave (absent: builderId). */
  readonly materialsOwnerId?: string;
  /** S5: the service order that commissioned this work, when it is a contract build. */
  readonly serviceOrderId?: string;
  readonly specId: string;
  readonly floors: readonly BuiltFloor[];
  readonly materials: Readonly<Record<string, number>>;
  /** Tools/equipment batches used by this construction (e.g. a contract builder's tool). */
  readonly equipmentIds?: readonly string[];
  readonly laborTier: string;
  readonly laborMs: number;
  readonly durationMs: number;
  readonly at: number;
  /** `turnkey-construction-v1`: summary when materials were procured atomically at start. */
  readonly turnkey?: TurnkeyConstructionSummary;
};

export type TurnkeyConstructionSummary = {
  readonly maxBudgetCents: number;
  readonly localSpendCents: number;
  readonly importSpendCents: number;
  readonly ownUsedMaterials: Readonly<Record<string, number>>;
};

/**
 * A completed construction: the booked ledger (every material to built stock or waste), the
 * building title registered to the builder, and, the first time a town builds, the definition's
 * building law that opens the built-stock ledger. The `BuiltStockCompleted` fact and the
 * `PropertyRegistered` fact follow in the same commit.
 */
export type ConstructionCompletedPayload = {
  readonly ledger: ConstructionLedger;
  readonly builderId: string;
  /** The most floor the parcel may carry. */
  readonly floorAreaCeilingSqm: number;
  readonly openLedger?: { readonly law: BuiltStockLaw };
  /** The reachable map location opened by this building, when its district has a gateway. */
  readonly createdLocation?: {
    readonly locationId: string;
    readonly name: string;
    readonly kind: 'residence' | 'production' | 'market' | 'social';
    /** What people can do there: what the building's floors are for. */
    readonly activityAffinities: readonly string[];
    readonly capacity: number;
    readonly parentLocationId: string;
    readonly travelDurationSeconds: number;
  };
  readonly at: number;
};

export const W3_PROPERTY_LOCAL_EVENT_TYPES = [
  'CompositeProduced',
  'PatentRoyaltyPaid',
  'FranchiseRoyaltyPaid',
  'ConstructionStarted',
  'ConstructionCompleted',
  'PropertyInherited',
  'PropertySharesChanged',
] as const;
export type W3PropertyLocalEventType = (typeof W3_PROPERTY_LOCAL_EVENT_TYPES)[number];

export type W3PropertyLocalPayloadByType = {
  readonly CompositeProduced: CompositeProducedPayload;
  readonly PatentRoyaltyPaid: PatentRoyaltyPaidPayload;
  readonly FranchiseRoyaltyPaid: FranchiseRoyaltyPaidPayload;
  readonly ConstructionStarted: ConstructionStartedPayload;
  readonly ConstructionCompleted: ConstructionCompletedPayload;
  readonly PropertyInherited: PropertyInheritedPayload;
  readonly PropertySharesChanged: PropertySharesChangedPayload;
};

/**
 * A property held in shares changed (按份共有): a share sold (its price in `transaction`), a
 * co-owner's consent to a sale of the whole recorded, a pledged share taken by its lien holder, or a
 * share the court ordered transferred (its price paid in the ruling's own settlement). The record
 * after the change; the slot (parcel and right) never changes.
 */
export type PropertySharesChangedPayload = {
  readonly propertyId: string;
  readonly reason: 'share-sale' | 'sale-consent' | 'foreclosure' | 'court';
  readonly record: PropertyRecord;
  readonly fromId?: string;
  readonly toId?: string;
  readonly price?: number;
  readonly transaction?: AccountingTransaction;
  readonly at: number;
};

/** One fact a block Ⅱ handler returns; the application layer wraps it in an envelope. */
export type W3PropertyFact = { readonly type: string; readonly payload: unknown };
