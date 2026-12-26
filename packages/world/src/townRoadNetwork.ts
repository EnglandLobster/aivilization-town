/**
 * `town-road-network-v1`: a county-seat map with real coordinates (metres): a connected street
 * network of nodes and pieces with lengths, where each place has its door on it, blocks and land
 * parcels. It is what a town is founded with; who moves on it is `packages/traffic`.
 *
 * Roads, lots and houses are drawn one to one. A town of some hundred people is a small part of the
 * one it stands for, so its streets are walked slowly (`TrafficTerms.pace`).
 */
import type {
  RoadNetworkGround,
  RoadNetworkGrowth,
  RoadNetworkNode,
  RoadNetworkSegment,
  RoadNetworkWater,
} from '@aivilization/settlement';
import type { ExplicitSpatialPlace } from './townSpatial';

export const TOWN_ROAD_NETWORK_VERSION = 'town-road-network-v1';

export type RoadNetworkBlock = {
  readonly blockId: string;
  readonly name: string;
  readonly kind: 'street' | 'square' | 'lane' | 'riverside' | 'outer';
};

export type RoadNetworkPlace = ExplicitSpatialPlace & {
  /** Where one steps from the street to its door, metres from the map's top-left. */
  readonly x?: number;
  readonly y?: number;
  readonly block?: string;
  /** What it stands on, beside the street. */
  readonly ground?: RoadNetworkGround;
};

export type RoadNetworkPlaceAccess = {
  readonly locationId: string;
  readonly roadNodeId: string;
  readonly accessM: number;
};

export type RoadNetworkParcel = {
  readonly parcelId: string;
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly areaSqm: number;
  readonly use: string;
  readonly block?: string;
  readonly locationId?: string;
  /** The way its front looks, about its middle; absent: south. */
  readonly facing?: number;
  readonly rentBand?: 'prime' | 'main' | 'side' | 'back' | 'outer';
};

export type RoadNetworkLandUse = {
  readonly useId: string;
  readonly name: string;
  readonly kind: 'farmland' | 'kiln' | 'sand-pit' | 'earth-pit' | 'woodland' | 'water';
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly heightM: number;
  readonly areaSqm: number;
};

export type RoadNetworkMap = {
  readonly mapId: string;
  readonly mapBounds: { readonly widthM: number; readonly heightM: number };
  readonly blocks: readonly RoadNetworkBlock[];
  readonly places: readonly RoadNetworkPlace[];
  readonly roadNodes: readonly RoadNetworkNode[];
  readonly roadSegments: readonly RoadNetworkSegment[];
  readonly placeAccess: readonly RoadNetworkPlaceAccess[];
  readonly parcels: readonly RoadNetworkParcel[];
  readonly landUses: readonly RoadNetworkLandUse[];
  readonly waters?: readonly RoadNetworkWater[];
  readonly square?: RoadNetworkGround;
  /** The middle of the streets the town opened with. */
  readonly middle?: { readonly x: number; readonly y: number };
  /** Ground kept for the bank on the square, and for a railway with its station. */
  readonly bank?: RoadNetworkGround;
  readonly rail?: {
    readonly points: readonly { readonly x: number; readonly y: number }[];
    readonly station: RoadNetworkGround;
  };
  readonly growth?: RoadNetworkGrowth;
};
