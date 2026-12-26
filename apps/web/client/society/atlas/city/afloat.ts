import { Fleet } from './figures';
import { openWater, profile, waterline, type TownPlan } from './plan';
import { stream, type Line, type P } from './shape';
import type { View } from './stock';

type Boat = { s: number; way: 1 | -1; angle: number; readonly v: number; readonly kind: number };
type Reach = {
  readonly line: Line;
  readonly from: number;
  readonly to: number;
  readonly off: number;
  readonly boats: Boat[];
};
/** Boats on the river, scenery. Each keeps to its water between two bridges. */
export class Afloat {
  readonly pools: Fleet;
  private readonly reaches: Reach[] = [];
  constructor(
    plan: TownPlan,
    pieces: readonly string[],
    /** Metres of water to a boat. */
    every: number,
    alive: () => boolean,
  ) {
    this.pools = new Fleet(pieces, alive);
    if (!plan.river || !pieces.length) return;
    const { line, width } = plan.river;
    const rand = stream('afloat');
    const over = plan.streets
      .filter((street) => street.kind !== 'canal')
      .flatMap((street) => {
        const p = street.line.points.find((q) => line.nearest(q).distance < 5);
        return p ? [{ s: line.nearest(p).s, half: profile[street.kind].road / 2 + 16 }] : [];
      })
      .sort((a, b) => a.s - b.s);
    // As far as the town and a little beyond.
    const by = line.points.flatMap((p, i) => (plan.outside(p) < 90 ? [line.at[i]!] : [])),
      ends = [Math.min(...by), Math.max(...by)];
    if (!by.length) return;
    const marks = [
      { s: ends[0]!, half: 0 },
      ...over.filter((o) => o.s > ends[0]! && o.s < ends[1]!),
      { s: ends[1]!, half: 0 },
    ];
    for (let i = 1; i < marks.length; i++) {
      const from = marks[i - 1]!.s + marks[i - 1]!.half,
        to = marks[i]!.s - marks[i]!.half;
      if (to - from < 50) continue;
      const boats = Array.from(
        { length: Math.min(12, Math.ceil((to - from) / every)) },
        (_, k): Boat => ({
          s: from + (to - from) * rand(),
          way: k % 2 ? 1 : -1,
          angle: 0,
          v: 1 + rand() * 0.9,
          kind: Math.floor(rand() * pieces.length),
        }),
      );
      this.reaches.push({ line, from, to, off: Math.min(4.5, width * 0.18), boats });
    }
    if (!plan.character.climb)
      for (const { street, from, to } of openWater(plan))
        if (to - from > 30)
          this.reaches.push({
            line: street.line,
            from: from + 5,
            to: to - 5,
            off: 1,
            boats: Array.from({ length: Math.ceil((to - from) / 60) }, () => ({
              s: from + 5 + (to - from - 10) * rand(),
              way: rand() < 0.5 ? 1 : -1,
              angle: 0,
              v: 0.6 + rand() * 0.4,
              kind: Math.floor(rand() * pieces.length),
            })),
          });
  }
  boats(): P[] {
    return this.reaches.flatMap(({ line, off, boats }) =>
      boats.map(({ s, way }) => line.sample(s, way * off)),
    );
  }
  draw(view: View, dt: number, time: number) {
    this.pools.begin();
    for (const { line, from, to, off, boats } of this.reaches)
      for (const boat of boats) {
        boat.s += boat.v * boat.way * dt;
        if (boat.s > to || boat.s < from) boat.way = boat.s > to ? -1 : 1;
        // It swings round slowly where it turns back.
        const near = Math.min(1, Math.min(boat.s - from, to - boat.s) / 14);
        const p = line.sample(
          Math.max(from, Math.min(to, boat.s)),
          boat.way * off * Math.max(0, near),
        );
        const goal = Math.atan2(p.tx * boat.way, p.tz * boat.way);
        const turn = Math.atan2(Math.sin(goal - boat.angle), Math.cos(goal - boat.angle));
        boat.angle += turn * Math.min(1, dt * 0.35);
        if (Math.hypot(p.x - view.x, p.z - view.z) > view.r + 15) continue;
        this.pools.add(boat.kind, view.scale > 7, {
          x: p.x,
          y: waterline + 0.05 * Math.sin(time * 1.3 + boat.v * 9),
          z: p.z,
          angle: boat.angle,
          dye: [0.35, 0.05, 0.05],
        });
      }
    this.pools.end();
  }
}
