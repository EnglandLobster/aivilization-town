import type { LotSize } from '@aivilization/premises';
import type { TownDefinition } from '@aivilization/world';

/** A parcel as the town publishes it: a grantable parcel's clause data, else the W1 land parcel. */
export type PublishedParcel = {
  readonly parcelId: string;
  readonly areaSqm: number;
  readonly districtId?: string;
  /** The most floor it may carry: its area times the published floor area ratio. */
  readonly floorAreaCeilingSqm: number;
} & LotSize;
export function publishedParcel(
  definition: TownDefinition,
  parcelId: string,
): PublishedParcel | undefined {
  const granted = definition.w3?.landGrant?.parcels?.find((parcel) => parcel.parcelId === parcelId);
  const parcel =
    granted ?? definition.w1?.land.parcels.find((entry) => entry.parcelId === parcelId);
  if (parcel === undefined) return undefined;
  // As it lies on the town's map; land the map does not show is taken for a square.
  const { spatial } = definition;
  const drawn =
    'parcels' in spatial ? spatial.parcels.find((one) => one.parcelId === parcelId) : undefined;
  const side = Math.sqrt(parcel.areaSqm);
  return {
    parcelId,
    widthM: drawn?.widthM ?? side,
    depthM: drawn?.heightM ?? side,
    areaSqm: parcel.areaSqm,
    ...(granted?.districtId === undefined ? {} : { districtId: granted.districtId }),
    floorAreaCeilingSqm: parcel.areaSqm * (definition.w3?.permits?.maximumFloorAreaRatio ?? 1),
  };
}
