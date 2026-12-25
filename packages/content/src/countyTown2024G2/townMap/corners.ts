/** Where the streets of a map meet: each crossing, and each end that comes out on another street. */
import { Track, type MapPoint } from '@aivilization/world';

export const distance = (a: MapPoint, b: MapPoint): number => Math.hypot(b.x - a.x, b.y - a.y);
export const between = (a: number, b: number, t: number): number => a + (b - a) * t;

function crossings(a: Track, b: Track): { readonly a: number; readonly b: number }[] {
  const out: { a: number; b: number }[] = [];
  for (let i = 1; i < a.points.length; i += 1)
    for (let j = 1; j < b.points.length; j += 1) {
      const [p, q, r, s] = [a.points[i - 1]!, a.points[i]!, b.points[j - 1]!, b.points[j]!];
      const [ux, uy, vx, vy] = [q.x - p.x, q.y - p.y, s.x - r.x, s.y - r.y];
      const cross = ux * vy - uy * vx;
      if (Math.abs(cross) < 1e-9) continue;
      const t = ((r.x - p.x) * vy - (r.y - p.y) * vx) / cross;
      const w = ((r.x - p.x) * uy - (r.y - p.y) * ux) / cross;
      if (t < 0 || t > 1 || w < 0 || w > 1) continue;
      out.push({
        a: a.at[i - 1]! + t * Math.hypot(ux, uy),
        b: b.at[j - 1]! + w * Math.hypot(vx, vy),
      });
    }
  return out;
}

/** A corner, and how far along each of its streets it lies. */
export type Corner = MapPoint & { readonly on: ReadonlyMap<string, number> };

/** Corners nearer to each other than this are one. */
const ONE_CORNER_M = 7;
/** A street that ends this close to another comes out on it. */
const JOINS_M = 2.5;

function cornersOf(
  ways: readonly { readonly key: string; readonly track: Track }[],
): readonly Corner[] {
  const found: { x: number; y: number; on: Map<string, number> }[] = [];
  const meet = (p: MapPoint, on: readonly (readonly [string, number])[]) => {
    const here = found.find((one) => distance(one, p) < ONE_CORNER_M);
    if (here === undefined) found.push({ x: p.x, y: p.y, on: new Map(on) });
    else for (const [key, s] of on) if (!here.on.has(key)) here.on.set(key, s);
  };
  ways.forEach((a, i) => {
    for (const b of ways.slice(i + 1)) {
      for (const hit of crossings(a.track, b.track))
        meet(a.track.sample(hit.a), [
          [a.key, hit.a],
          [b.key, hit.b],
        ]);
      for (const [one, other] of [
        [a, b],
        [b, a],
      ] as const)
        for (const end of [0, one.track.length]) {
          const p = one.track.sample(end);
          const near = other.track.nearest(p);
          if (near.distance < JOINS_M)
            meet(other.track.sample(near.s), [
              [one.key, end],
              [other.key, near.s],
            ]);
        }
    }
  });
  return found;
}

/**
 * The streets as they are laid once their corners are settled: each goes through the corners it has
 * with others, and what sticks out a little past its last corner is left off. `on` says how far
 * along the laid streets each corner is.
 */
export function laidThrough<T extends { readonly key: string; readonly track: Track }>(
  ways: readonly T[],
): { readonly ways: readonly T[]; readonly corners: readonly Corner[] } {
  const found = cornersOf(ways);
  const on = found.map(() => new Map<string, number>());
  const laid = ways.map((way) => {
    const corners = found.flatMap(({ x, y, on: at }, corner) => {
      const s = at.get(way.key);
      return s === undefined ? [] : [{ s, p: { x, y }, corner }];
    });
    const bends = way.track.points.flatMap((p, i) => {
      const s = way.track.at[i]!;
      return corners.every((one) => Math.abs(one.s - s) >= NEAR_CORNER_M)
        ? [{ s, p, corner: -1 }]
        : [];
    });
    const line = [...corners, ...bends].sort((a, b) => a.s - b.s);
    const sorted = corners.map((one) => one.s).sort((a, b) => a - b);
    const [first = 0, last = way.track.length] = [sorted[0], sorted.at(-1)];
    const from = first < NEAR_CORNER_M * 2 ? first : 0;
    const to = way.track.length - last < NEAR_CORNER_M * 2 ? last : way.track.length;
    const kept = line.filter(({ s }) => s >= from && s <= to);
    const track = new Track(kept.map(({ p }) => p));
    kept.forEach(({ corner }, i) => {
      if (corner >= 0) on[corner]!.set(way.key, track.at[i]!);
    });
    return { ...way, track };
  });
  return { ways: laid, corners: found.map(({ x, y }, i) => ({ x, y, on: on[i]! })) };
}
/** Bends of a street nearer than this to one of its corners are left out. */
const NEAR_CORNER_M = 4;
