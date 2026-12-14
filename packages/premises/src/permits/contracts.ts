/**
 * `development-permit-v1`, public land grants and the property registry (RFC W3 §4 D10).
 *
 * Each parcel carries a use class, a floor-area ratio and a height cap (public parameters the
 * constitution may change). New construction, an extension, a change of use or demolition needs a
 * permit first; the holder applies and the competent office grants or refuses inside the published
 * rules, with a reason and a right to sue. Public land is granted only through one of the three
 * closed methods and the price goes to the land fund (homestead allocation is the fourth: a
 * collective allocation for a local household's own home at a small published fee, not a market
 * sale). A use right and a building title are
 * registered once per property; a lien (a mortgage or pledge) blocks transfer through the lien slot.
 *
 * Wave 0 freezes the closed sets, the record shapes and structural validators only.
 */

export const DEVELOPMENT_PERMIT_VERSION = 'development-permit-v1' as const;
export type DevelopmentPermitVersion = typeof DEVELOPMENT_PERMIT_VERSION;

export const LAND_USE_CLASSES = [
  'mixed-use',
  'residential',
  'commercial',
  'industrial',
  'civic',
] as const;
export type LandUseClass = (typeof LAND_USE_CLASSES)[number];

export const DEVELOPMENT_WORK_KINDS = [
  'new-build',
  'extension',
  'change-of-use',
  'demolition',
] as const;
export type DevelopmentWorkKind = (typeof DEVELOPMENT_WORK_KINDS)[number];

export const DEVELOPMENT_PERMIT_STATUSES = ['applied', 'granted', 'refused', 'expired'] as const;
export type DevelopmentPermitStatus = (typeof DEVELOPMENT_PERMIT_STATUSES)[number];

export type DevelopmentPermit = {
  readonly version: typeof DEVELOPMENT_PERMIT_VERSION;
  readonly permitId: string;
  readonly parcelId: string;
  readonly applicantId: string;
  readonly workKind: DevelopmentWorkKind;
  readonly use: LandUseClass;
  readonly floorAreaSqm: number;
  readonly heightM: number;
  readonly status: DevelopmentPermitStatus;
  readonly authorityId?: string;
  readonly reason?: string;
  readonly decidedAt?: number;
};

export type DevelopmentPermitTerms = {
  readonly version: typeof DEVELOPMENT_PERMIT_VERSION;
  readonly defaultUse: LandUseClass;
  /** The only district an industrial use may be permitted in. */
  readonly industrialDistrictId: string;
  readonly maximumFloorAreaRatio: number;
  readonly maximumHeightM: number;
  readonly changeOfUseFee: number;
  /**
   * The public offices whose holder decides an application (block Ⅱ, additive). Absent: no office
   * is competent and an application lapses undecided.
   */
  readonly authorityOfficeIds?: readonly string[];
  /** How long a granted permit may wait for its construction to complete (additive). */
  readonly permitValidityMs?: number;
  /** The floor area the "apply for a build permit" menu defaults to when no area is written. */
  readonly defaultFloorAreaSqm?: number;
};

export const LAND_GRANT_VERSION = 'land-grant-v1' as const;
export type LandGrantVersion = typeof LAND_GRANT_VERSION;

/** The four closed grant methods; the price always goes to the land fund. */
export const LAND_GRANT_METHODS = [
  'judicial-auction',
  'listed-floor-price',
  'negotiated-lease',
  'homestead-allocation',
] as const;
export type LandGrantMethod = (typeof LAND_GRANT_METHODS)[number];

export type LandGrant = {
  readonly version: typeof LAND_GRANT_VERSION;
  readonly grantId: string;
  readonly parcelId: string;
  readonly method: LandGrantMethod;
  readonly granteeId: string;
  readonly price: number;
  readonly toLandFund: true;
  readonly grantedAt: number;
};

export const PROPERTY_TRANSFER_VERSION = 'property-transfer-v1' as const;
export type PropertyTransferVersion = typeof PROPERTY_TRANSFER_VERSION;

export const PROPERTY_RIGHT_KINDS = ['use-right', 'building-title'] as const;
export type PropertyRightKind = (typeof PROPERTY_RIGHT_KINDS)[number];

export const PROPERTY_LIEN_KINDS = ['mortgage', 'pledge'] as const;
export type PropertyLienKind = (typeof PROPERTY_LIEN_KINDS)[number];

export type PropertyLien = {
  readonly lienId: string;
  readonly kind: PropertyLienKind;
  readonly holderId: string;
  readonly amount: number;
  /** On a property held in shares: the co-owner whose share is pledged (only that share). */
  readonly shareOf?: string;
};

/** One co-owner's share of a property held in shares (按份共有), in basis points. */
export type PropertyShare = { readonly holderId: string; readonly bps: number };

/** A co-owner's consent to sell the whole property to this buyer at this price. */
export type PropertySaleConsent = {
  readonly holderId: string;
  readonly buyerId: string;
  readonly price: number;
  readonly at: number;
};

/**
 * One right holder per property, or co-owners in shares; a lien blocks a transfer of what it
 * covers until it is released. A property held in shares names its co-owners in `shares` (two or
 * more, by holder ID, summing to 10 000 basis points) and `holderId` is the first of them.
 */
export type PropertyRecord = {
  readonly version: typeof PROPERTY_TRANSFER_VERSION;
  readonly propertyId: string;
  readonly parcelId: string;
  readonly rightKind: PropertyRightKind;
  readonly holderId: string;
  readonly shares?: readonly PropertyShare[];
  /** Co-owners' standing consents to a sale of the whole (cleared when the holders change). */
  readonly saleConsents?: readonly PropertySaleConsent[];
  readonly remainingTermMs?: number;
  readonly liens: readonly PropertyLien[];
  readonly registeredAt: number;
};

export type PropertyTransfer = {
  readonly version: typeof PROPERTY_TRANSFER_VERSION;
  readonly transferId: string;
  readonly propertyId: string;
  readonly sellerId: string;
  readonly buyerId: string;
  readonly price: number;
  readonly custodyId: string;
  readonly at: number;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const isArrayOf = <T>(value: unknown): value is readonly T[] => Array.isArray(value);

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** Throws `invalid-development-permit:<detail>`. */
export function assertDevelopmentPermit(
  permit: DevelopmentPermit,
  terms?: DevelopmentPermitTerms,
): void {
  if (!isRecord(permit)) throw new Error('invalid-development-permit:shape');
  if (permit.version !== DEVELOPMENT_PERMIT_VERSION)
    throw new Error('invalid-development-permit:version');
  if (!isName(permit.permitId) || !isName(permit.parcelId) || !isName(permit.applicantId))
    throw new Error('invalid-development-permit:identity');
  if (!(DEVELOPMENT_WORK_KINDS as readonly string[]).includes(permit.workKind))
    throw new Error('invalid-development-permit:work-kind');
  if (!(LAND_USE_CLASSES as readonly string[]).includes(permit.use))
    throw new Error('invalid-development-permit:use');
  if (!isAmount(permit.floorAreaSqm) || permit.floorAreaSqm < 0)
    throw new Error('invalid-development-permit:floor-area');
  if (!isAmount(permit.heightM) || permit.heightM < 0)
    throw new Error('invalid-development-permit:height');
  if (!(DEVELOPMENT_PERMIT_STATUSES as readonly string[]).includes(permit.status))
    throw new Error('invalid-development-permit:status');
  if (permit.authorityId !== undefined && !isName(permit.authorityId))
    throw new Error('invalid-development-permit:authority');
  if (permit.reason !== undefined && !isName(permit.reason))
    throw new Error('invalid-development-permit:reason');
  if (permit.decidedAt !== undefined && !isTime(permit.decidedAt))
    throw new Error('invalid-development-permit:decided-at');
  if (terms !== undefined) {
    // The floor-area ceiling is a ratio of the parcel area, which only the decision knows
    // (`permits/decisions.ts`); the contract checks the ceilings it can see on its own.
    if (permit.heightM > terms.maximumHeightM)
      throw new Error('invalid-development-permit:height-above-cap');
  }
}

/** Throws `invalid-land-grant:<detail>`. */
export function assertLandGrant(grant: LandGrant): void {
  if (!isRecord(grant)) throw new Error('invalid-land-grant:shape');
  if (grant.version !== LAND_GRANT_VERSION) throw new Error('invalid-land-grant:version');
  if (!isName(grant.grantId) || !isName(grant.parcelId) || !isName(grant.granteeId))
    throw new Error('invalid-land-grant:identity');
  if (!(LAND_GRANT_METHODS as readonly string[]).includes(grant.method))
    throw new Error('invalid-land-grant:method');
  if (!isAmount(grant.price)) throw new Error('invalid-land-grant:price');
  if (grant.toLandFund !== true) throw new Error('invalid-land-grant:fund');
  if (!isTime(grant.grantedAt)) throw new Error('invalid-land-grant:granted-at');
}

/** Throws `invalid-property-record:<detail>`; a lien blocks transfer. */
export function assertPropertyRecord(record: PropertyRecord): void {
  if (!isRecord(record)) throw new Error('invalid-property-record:shape');
  if (record.version !== PROPERTY_TRANSFER_VERSION)
    throw new Error('invalid-property-record:version');
  if (!isName(record.propertyId) || !isName(record.parcelId) || !isName(record.holderId))
    throw new Error('invalid-property-record:identity');
  if (!(PROPERTY_RIGHT_KINDS as readonly string[]).includes(record.rightKind))
    throw new Error('invalid-property-record:right-kind');
  if (
    record.remainingTermMs !== undefined &&
    (!Number.isSafeInteger(record.remainingTermMs) || record.remainingTermMs < 0)
  )
    throw new Error('invalid-property-record:remaining-term');
  if (!isArrayOf<PropertyLien>(record.liens)) throw new Error('invalid-property-record:liens');
  for (const lien of record.liens) {
    if (!isName(lien.lienId) || !isName(lien.holderId))
      throw new Error('invalid-property-record:lien');
    if (!(PROPERTY_LIEN_KINDS as readonly string[]).includes(lien.kind))
      throw new Error('invalid-property-record:lien-kind');
    if (!isAmount(lien.amount)) throw new Error('invalid-property-record:lien-amount');
  }
  if (!isTime(record.registeredAt)) throw new Error('invalid-property-record:registered-at');
  if (record.shares !== undefined) {
    const shares: unknown = record.shares;
    if (!Array.isArray(shares) || shares.length < 2)
      throw new Error('invalid-property-record:shares');
    let total = 0;
    let previous = '';
    for (const share of shares as readonly PropertyShare[]) {
      if (!isName(share.holderId) || !Number.isSafeInteger(share.bps) || share.bps <= 0)
        throw new Error('invalid-property-record:share');
      if (share.holderId <= previous) throw new Error('invalid-property-record:share-order');
      previous = share.holderId;
      total += share.bps;
    }
    if (total !== 10_000) throw new Error('invalid-property-record:share-total');
    if (record.holderId !== (shares as readonly PropertyShare[])[0]!.holderId)
      throw new Error('invalid-property-record:share-lead');
  }
}

/** Throws `invalid-property-transfer:<detail>`; a property with a lien cannot be transferred. */
export function assertPropertyTransfer(transfer: PropertyTransfer, record?: PropertyRecord): void {
  if (!isRecord(transfer)) throw new Error('invalid-property-transfer:shape');
  if (transfer.version !== PROPERTY_TRANSFER_VERSION)
    throw new Error('invalid-property-transfer:version');
  if (!isName(transfer.transferId) || !isName(transfer.propertyId))
    throw new Error('invalid-property-transfer:identity');
  if (!isName(transfer.sellerId) || !isName(transfer.buyerId))
    throw new Error('invalid-property-transfer:parties');
  if (transfer.sellerId === transfer.buyerId) throw new Error('invalid-property-transfer:self');
  if (!isAmount(transfer.price)) throw new Error('invalid-property-transfer:price');
  if (!isName(transfer.custodyId)) throw new Error('invalid-property-transfer:custody');
  if (!isTime(transfer.at)) throw new Error('invalid-property-transfer:at');
  if (record !== undefined) {
    if (record.propertyId !== transfer.propertyId)
      throw new Error('invalid-property-transfer:property-mismatch');
    if (record.holderId !== transfer.sellerId)
      throw new Error('invalid-property-transfer:not-holder');
    if (record.liens.length > 0) throw new Error('invalid-property-transfer:lien-blocks');
  }
}
