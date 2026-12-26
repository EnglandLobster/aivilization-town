/** The town's land, parcel by parcel, and the shops on it that it lets. */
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

/** A shop of the town's that is to let when nobody is in it: what its ground is for, and its floor. */
export type ShopfrontTerms = {
  readonly placeId: string;
  readonly parcelId: string;
  readonly use: 'shop' | 'work';
  readonly areaSqm: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.trim() === value && value.length > 0;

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
