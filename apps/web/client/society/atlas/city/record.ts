import type { AtlasGround, AtlasMap } from '@aivilization/observability';

/**
 * The map as the plan draws it: metres of the ground, each address and each lot with ground of its
 * own, the water as it runs. The record says all of it, and `townPlan` draws it as it is.
 *
 * A town founded before each had its own map (up to 2026-12) kept its streets on a grid four times too wide
 * and its addresses in the middle of them. It can still be looked at: the grid is drawn smaller, by
 * one number, and each address is given the nearest free ground beside its street.
 */
export type RecordedMap = AtlasMap & {
  readonly square: AtlasGround;
  readonly waters: NonNullable<AtlasMap['waters']>;
  readonly oldTown: NonNullable<AtlasMap['oldTown']>;
};
export const hasGround = (map: AtlasMap): map is RecordedMap =>
  map.square !== undefined && map.waters !== undefined && map.oldTown !== undefined;

export const SMALLER = 0.27;
/** The old grid at the size its houses need. Its lots are found by the plan (`townPlan`). */
export function shrunk(map: AtlasMap): RecordedMap {
  const small = <T extends { readonly x: number; readonly y: number }>(p: T): T => ({
    ...p,
    x: p.x * SMALLER,
    y: p.y * SMALLER,
  });
  const nodes = map.roadNodes.map(small);
  const widths: Readonly<Record<string, number>> = { street: 18.2, lane: 12.8, path: 14.6 };
  const squares = new Set(map.blocks.filter((b) => b.kind === 'square').map((b) => b.blockId));
  const shops = map.places.flatMap((p) =>
    p.block !== undefined && squares.has(p.block) && p.x !== undefined && p.y !== undefined
      ? [small({ x: p.x, y: p.y })]
      : [],
  );
  const about = shops.length ? shops : nodes;
  const mean = (of: (p: { x: number; y: number }) => number) =>
    about.reduce((sum, p) => sum + of(p), 0) / about.length;
  const middle = { x: mean((p) => p.x), y: Math.max(...about.map((p) => p.y)) };
  return {
    ...map,
    roadNodes: nodes,
    roadSegments: map.roadSegments.map((s) => ({
      ...s,
      lengthM: s.lengthM * SMALLER,
      widthM: widths[s.kind] ?? 11.2,
    })),
    places: map.places.map((p) =>
      p.x === undefined || p.y === undefined ? p : { ...p, ...small({ x: p.x, y: p.y }) },
    ),
    parcels: map.parcels.map((p) => ({
      ...p,
      ...small({ x: p.x + p.widthM / 2, y: p.y + p.heightM / 2 }),
      widthM: 14,
      heightM: 12,
    })),
    landUses: map.landUses
      .filter((l) => l.kind !== 'water')
      .map((l) => ({
        ...small(l),
        widthM: l.widthM * SMALLER,
        heightM: l.heightM * SMALLER,
      })),
    waters: map.landUses
      .filter((l) => l.kind === 'water')
      .map((l, i) => {
        const y = (l.y + l.heightM / 2) * SMALLER;
        return {
          waterId: `water-${i}`,
          name: l.name,
          kind: 'river',
          widthM: l.heightM * SMALLER,
          points: [-1, 1].map((end) => ({ x: middle.x + end * 1400, y })),
        };
      }),
    square: { x: middle.x, y: middle.y - 27, widthM: 58, depthM: 35, facing: 0 },
    oldTown: { ...middle, radiusM: 200 },
  };
}
