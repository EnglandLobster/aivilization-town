/** Roads, water and ground as a town's map draws them, metres from its top left. */
/** A piece of ground: its middle, and the way its front looks, to (sin, cos) of `facing`. */
export type RoadNetworkGround = {
  readonly x: number;
  readonly y: number;
  readonly widthM: number;
  readonly depthM: number;
  readonly facing: number;
};

export type RoadNetworkNode = {
  readonly nodeId: string;
  readonly x: number;
  readonly y: number;
  readonly kind: 'intersection' | 'frontage' | 'end' | 'stop';
  /** Above the lowest ground of the town, where it is not level. */
  readonly elevationM?: number;
};

export type RoadNetworkSegment = {
  readonly segmentId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly lengthM: number;
  readonly name?: string;
  readonly kind: 'main' | 'street' | 'lane' | 'rural' | 'path';
  /** From the houses on one side to those on the other. */
  readonly widthM?: number;
  /** What may be built along it; absent: nothing. */
  readonly zone?: 'home' | 'shop' | 'work';
};

export type RoadNetworkWater = {
  readonly waterId: string;
  readonly name: string;
  readonly kind: 'river' | 'canal';
  readonly widthM: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
};

/** Roads the land has room for and nobody has laid yet, in stretches that open one at a time. */
export type RoadNetworkGrowth = {
  readonly roadNodes: readonly RoadNetworkNode[];
  readonly roadSegments: readonly (RoadNetworkSegment & { readonly stretchId: string })[];
};
