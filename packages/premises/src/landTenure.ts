/**
 * `land-tenure-v1` contract (W1.1): a parcel belongs to the public body; a use right is a lease,
 * transferable and subleasable only within the parent's term and use. Contract only: signing,
 * renewal and default are later tracks.
 *
 * The invariant this file fixes is the one a validator can check without a clock: a sublease may
 * not outlast its parent, may not widen its use, and may not name a parcel its parent does not
 * hold. Money fields are magnitudes; the mechanism records signs.
 */
import { assertDueSchedule, type DueSchedule } from '@aivilization/authority';

export const LAND_TENURE_VERSION = 'land-tenure-v1' as const;
export type LandTenureVersion = typeof LAND_TENURE_VERSION;

/** A parcel of land: public ownership, an area, a use and an optional zone for a later wave. */
export type LandParcel = {
  readonly version: LandTenureVersion;
  readonly parcelId: string;
  readonly owner: 'public';
  readonly areaSqm: number;
  readonly use: string;
  /** Reserved for the multi-zone wave; absent means the town's single zone. */
  readonly zoneId?: string;
};

/** A use right held under a parcel: transferable and subleasable within its term and use. */
export type LeaseTerms = {
  readonly version: LandTenureVersion;
  readonly leaseId: string;
  readonly parcelId: string;
  readonly lessorId: string;
  readonly lesseeId: string;
  readonly use: string;
  readonly from: number;
  readonly to: number;
  readonly rentPerPeriod: number;
  readonly due: DueSchedule;
  readonly transferable: boolean;
  readonly subleaseAllowed: boolean;
  /** Present on a sublease: the lease it must stay inside. Absent on a root use right. */
  readonly parentLeaseId?: string;
};

/** A shop of the town's that is to let when nobody is in it, and its rent a month. */
export type ShopfrontTerms = {
  readonly placeId: string;
  readonly parcelId: string;
  readonly rentPerPeriod: number;
};

/** A parent lease and a proposed sublease against it. */
export type Sublease = {
  readonly parent: LeaseTerms;
  readonly child: LeaseTerms;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

const isTime = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

const isAmount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

/** Throws `invalid-land-parcel:<detail>`. */
export function assertLandParcel(parcel: LandParcel): void {
  if (!isRecord(parcel)) throw new Error('invalid-land-parcel:shape');
  if (parcel.version !== LAND_TENURE_VERSION)
    throw new Error(`invalid-land-parcel:version:${String(parcel.version)}`);
  if (!isName(parcel.parcelId)) throw new Error('invalid-land-parcel:id');
  if (parcel.owner !== 'public') throw new Error('invalid-land-parcel:owner');
  if (!isAmount(parcel.areaSqm)) throw new Error('invalid-land-parcel:area');
  if (!isName(parcel.use)) throw new Error('invalid-land-parcel:use');
  if (parcel.zoneId !== undefined && !isName(parcel.zoneId))
    throw new Error('invalid-land-parcel:zone');
}

/** Throws `invalid-lease:<detail>`. */
export function assertLeaseTerms(lease: LeaseTerms): void {
  if (!isRecord(lease)) throw new Error('invalid-lease:shape');
  if (lease.version !== LAND_TENURE_VERSION)
    throw new Error(`invalid-lease:version:${String(lease.version)}`);
  if (!isName(lease.leaseId)) throw new Error('invalid-lease:id');
  if (!isName(lease.parcelId)) throw new Error('invalid-lease:parcel');
  if (!isName(lease.lessorId)) throw new Error('invalid-lease:lessor');
  if (!isName(lease.lesseeId)) throw new Error('invalid-lease:lessee');
  if (lease.lessorId === lease.lesseeId) throw new Error('invalid-lease:self-lease');
  if (!isName(lease.use)) throw new Error('invalid-lease:use');
  if (!isTime(lease.from) || !isTime(lease.to) || lease.to <= lease.from)
    throw new Error('invalid-lease:term');
  if (!isAmount(lease.rentPerPeriod)) throw new Error('invalid-lease:rent');
  try {
    assertDueSchedule(lease.due);
  } catch (error) {
    throw new Error(`invalid-lease:${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof lease.transferable !== 'boolean') throw new Error('invalid-lease:transferable');
  if (typeof lease.subleaseAllowed !== 'boolean') throw new Error('invalid-lease:sublease');
  if (lease.parentLeaseId !== undefined && !isName(lease.parentLeaseId))
    throw new Error('invalid-lease:parent');
}

/**
 * Throws `invalid-sublease:<detail>` unless the child stays inside its parent: same parcel, its
 * term contained, its use no wider, and the parent allows subleasing.
 */
export function assertSubleaseWithinParent({ parent, child }: Sublease): void {
  assertLeaseTerms(parent);
  assertLeaseTerms(child);
  if (!parent.subleaseAllowed) throw new Error('invalid-sublease:not-allowed');
  if (child.parcelId !== parent.parcelId) throw new Error('invalid-sublease:parcel');
  if (child.from < parent.from || child.to > parent.to) throw new Error('invalid-sublease:term');
  if (child.use !== parent.use) throw new Error('invalid-sublease:use');
  if (child.lessorId !== parent.lesseeId) throw new Error('invalid-sublease:lessor');
}
