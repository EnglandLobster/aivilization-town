/**
 * Where the next house can stand. A lot is always taken at the end of what is free along a street:
 * beside a house, beside somebody's lot, or on the corner. So a street closes from its corners
 * and from what stands there, wall to wall, and no hole is left that a house would have fitted.
 */
import { besideRoad, CoveredGround, type Frontage, type TownLand } from './land';
import type { House, HouseModel } from './model';
import type { RoadNetworkGround } from './roads';

export type Spot = {
  readonly frontage: Frontage;
  readonly ground: RoadNetworkGround;
  readonly corner: boolean;
  /** Metres left between it and the next thing, beside which nothing else would fit. */
  readonly lost: number;
  readonly behind: boolean;
};
type Run = { readonly from: number; readonly to: number };
/** A piece of a street side somebody has built on, and how deep. */
type Taken = Run & { readonly depthM: number };

/** Houses in a row stand wall to wall, give or take their eaves. */
const GAP_M = 0.15;
/** The way in to the houses behind. */
const PASSAGE_M = 2.6;
/** A corner lot begins this near to the middle of the crossing street, half a main street off. */
const CORNER_M = 20;

export class Lots {
  private readonly covered = new CoveredGround();
  /** By side of street: what is built on the street, and behind that. */
  private readonly taken: readonly (readonly [Taken[], Taken[]])[];
  constructor(
    private readonly land: TownLand,
    houses: readonly House[],
    /** The narrowest house there is. */
    private readonly narrowestM: number,
  ) {
    this.taken = land.frontages.map(() => [[], []] as const);
    houses.forEach((house) => this.take(house));
  }

  take({ ground, street }: Pick<House, 'ground' | 'street'>): void {
    this.covered.cover(ground);
    let best: { i: number; s: number; off: number } | undefined;
    this.land.frontages.forEach((one, i) => {
      if (one.street !== street) return;
      const { s, distance } = one.track.nearest(ground);
      const p = one.track.sample(s);
      const right = (ground.y - p.y) * p.tx - (ground.x - p.x) * p.ty;
      if (Math.sign(right) !== one.side) return;
      const off = distance - one.roadM / 2 - ground.depthM / 2;
      if (best === undefined || off < best.off) best = { i, s, off };
    });
    if (best === undefined) return;
    const { i, s, off } = best;
    const row = this.taken[i]![off > 7 ? 1 : 0];
    row.push({ from: s - ground.widthM / 2, to: s + ground.widthM / 2, depthM: ground.depthM });
    row.sort((a, b) => a.from - b.from);
  }

  /** The stretches along a side where a house so deep would stand on free ground. */
  private runs(i: number, depthM: number, behind: boolean): Run[] {
    const { depth } = this.land.frontages[i]!;
    const [front, back] = this.taken[i]!;
    const own = behind ? back : front;
    const out: Run[] = [];
    let from: number | undefined;
    const close = (to: number) => {
      if (from !== undefined && to - from >= this.narrowestM) out.push({ from, to });
      from = undefined;
    };
    let k = 0;
    for (let s = 0; s < depth.length; s += 1) {
      while (k < own.length && own[k]!.to <= s) k += 1;
      const here = own[k];
      // Behind a front of houses only, never in the open.
      const wall = behind
        ? front.find((one) => one.from <= s + 0.5 && one.to > s + 0.5)
        : undefined;
      const wanted = behind
        ? wall === undefined
          ? Infinity
          : wall.depthM + PASSAGE_M + depthM
        : depthM;
      if (here !== undefined && here.from < s + 1) {
        close(Math.max(s, here.from));
        from = undefined;
        if (here.to < s + 1) from = here.to;
      } else if (depth[s]! + 0.5 < wanted) close(s);
      else from ??= s;
    }
    close(depth.length);
    return out;
  }

  /** How much of the frontage in use is free, of streets for one thing or of all. */
  freeShare(zone?: Frontage['zone']): number {
    let all = 0;
    let free = 0;
    this.land.frontages.forEach((one, i) => {
      if (zone !== undefined && one.zone !== zone) return;
      const open = this.runs(i, 8, false).reduce((sum, run) => sum + run.to - run.from, 0);
      free += open;
      all += open + this.taken[i]![0].reduce((sum, run) => sum + run.to - run.from, 0);
    });
    return all === 0 ? 0 : free / all;
  }

  /** Every place a house of this model could stand next, whatever its merits. */
  spots(model: HouseModel): Spot[] {
    const { widthM, depthM } = model;
    const wide = widthM + GAP_M;
    const out: Spot[] = [];
    this.land.frontages.forEach((frontage, i) => {
      for (const behind of model.behind === true ? [false, true] : [false]) {
        for (const run of this.runs(i, depthM, behind)) {
          const spare = run.to - run.from - wide;
          if (spare < 0) continue;
          const { track, side, roadM, corner, depth } = frontage;
          // From where something stands or a street crosses; the open end of a road is no beginning.
          const begins = [
            run.from > 0 || corner[0] ? [run.from] : [],
            spare >= 0.5 && (run.to < depth.length || corner[1]) ? [run.to - wide] : [],
          ].flat();
          const ends = begins.length === 0 ? [run.from] : begins;
          for (const from of ends) {
            const s = from + wide / 2;
            const wall = behind
              ? Math.max(
                  ...this.taken[i]![0].filter((one) => one.to > from && one.from < from + wide).map(
                    (one) => one.depthM,
                  ),
                )
              : 0;
            const back = behind ? wall + PASSAGE_M : 0.1;
            const near = (end: 0 | 1) =>
              corner[end] &&
              (end === 0 ? from : track.length - from - wide) < CORNER_M &&
              !this.taken[i]![0].some((one) =>
                end === 0 ? one.from < from : one.to > from + wide,
              );
            out.push({
              frontage,
              ground: besideRoad(track, s, side, roadM, { widthM, depthM, back }),
              corner: !behind && (near(0) || near(1)),
              lost: spare < this.narrowestM ? spare : 0,
              behind,
            });
          }
        }
      }
    });
    return out;
  }

  /** Whether a lot can go so much further back. */
  freeBehind(ground: RoadNetworkGround, moreM: number): boolean {
    const off = (ground.depthM + moreM) / 2 + 0.1;
    const strip = {
      ...ground,
      x: ground.x - Math.sin(ground.facing) * off,
      y: ground.y - Math.cos(ground.facing) * off,
      widthM: ground.widthM - 0.3,
      depthM: moreM,
    };
    return this.land.covered.free(strip) && this.covered.free(strip);
  }

  /** The ground of a spot, drawn back from the street as far as a bend asks for, if it is free. */
  fitted({ ground, frontage }: Spot): RoadNetworkGround | undefined {
    const { track, side, roadM } = frontage;
    const { s } = track.nearest(ground);
    const p = track.sample(s);
    for (const more of [0, 0.5, 1.2, 2.2]) {
      const moved = {
        ...ground,
        x: ground.x - p.ty * side * more,
        y: ground.y + p.tx * side * more,
      };
      const inner = { ...moved, widthM: moved.widthM - 0.3, depthM: moved.depthM - 0.1 };
      if (this.land.covered.free(inner) && this.covered.free(inner))
        return {
          x: cm(moved.x),
          y: cm(moved.y),
          widthM: moved.widthM,
          depthM: moved.depthM,
          facing: Math.round(moved.facing * 1e4) / 1e4,
        };
      if (roadM <= 0) break;
    }
    return undefined;
  }
}
const cm = (value: number) => Math.round(value * 100) / 100;
