import type { CompositeInventionSpec } from '@aivilization/knowledge';
import type { PropertyRecord } from '@aivilization/premises';

export type DistrictOfPlaceRequest = {
  readonly placeId: string;
};

export type DistrictDistanceRequest = {
  readonly fromLocationId: string;
  readonly toLocationId: string;
};

export type DistrictMapPort = {
  districtOfPlace(request: DistrictOfPlaceRequest): string | undefined;
  /** The committed distance in metres, or undefined when no route is known. */
  distanceM(request: DistrictDistanceRequest): number | undefined;
};
