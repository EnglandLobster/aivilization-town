import { Color, Group } from 'three';
import { Movers, person } from './figures';
import { profile, type Lot, type Street, type TownPlan } from './plan';
import { stream, within, type P } from './shape';
import { bustle } from './traffic';

/** Passers-by, all of them scenery: along the pavements, over the crossings, in and out of doors. */
type Walker = {
  readonly kind: number;
  readonly dye: readonly number[];
  readonly pace: number;
  readonly size: number;
  street: Street;
  dir: 1 | -1;
  side: 1 | -1;
  s: number;
  lane: number;
  /** Seconds left standing; behind a door while `inside`. */
  rest: number;
  inside: boolean;
  /** A short way off the pavement: round a corner, across the road, to a door and back. */
  way: P[];
  after: (() => void) | undefined;
  x: number;
  z: number;
  angle: number;
  phase: number;
  stride: number;
};
type Loiterer = {
  x: number;
  z: number;
  angle: number;
  kind: number;
  dye: readonly number[];
  phase: number;
  home: P;
  to: P;
  wait: number;
};
const coats = [
  '#a83236',
  '#2d4f7c',
  '#2f6d58',
  '#c57a26',
  '#6b3f73',
  '#38404d',
  '#8c6a4a',
  '#b9b1a4',
  '#41707f',
  '#7d2f49',
];
const dyes = coats.map((c) => {
  const v = new Color(c);
  return [v.r, v.g, v.b] as const;
});

export class Crowd {
  readonly group = new Group();
  private readonly pools: Movers[] = [];
  private readonly walkers: Walker[] = [];
  private readonly loiterers: Loiterer[] = [];
  private readonly rand = stream('crowd');
  private readonly doors = new Map<Street, { s: number; side: 1 | -1; lot: Lot }[]>();
  private readonly streets: { street: Street; weight: number }[] = [];
  count = 0;
  constructor(private readonly plan: TownPlan) {
    for (let kind = 0; kind < 3; kind++) {
      const pool = new Movers(person(kind), 420, 'walker');
      this.pools.push(pool);
      this.group.add(pool.mesh);
    }
    const centre = plan.square;
    for (const street of plan.streets) {
      if (!profile[street.kind].walk) continue;
      const mid = street.line.sample(street.line.length / 2);
      const near = Math.exp(-(((mid.x - centre.x) ** 2 + (mid.z - centre.z) ** 2) / 190 ** 2));
      this.streets.push({
        street,
        weight: street.line.length * (0.18 + near) * (street.kind === 'street' ? 1.7 : 1),
      });
    }
    for (const lot of plan.lots) {
      let best: { street: Street; s: number; distance: number } | undefined;
      for (const { street } of this.streets) {
        const hit = street.line.nearest(lot.door);
        if (hit.distance < 11 && (!best || hit.distance < best.distance)) best = { street, ...hit };
      }
      if (!best) continue;
      const p = best.street.line.sample(best.s);
      const side = (lot.door.x - p.x) * -p.tz + (lot.door.z - p.z) * p.tx > 0 ? 1 : -1;
      this.doors.set(best.street, [
        ...(this.doors.get(best.street) ?? []),
        { s: best.s, side, lot },
      ]);
    }
    for (let i = 0; i < 640; i++) this.walkers.push(this.born());
    const { square, park } = plan;
    for (let i = 0; i < 130; i++) {
      const spot = () => {
        if (i < 95 || !park)
          return within(
            square,
            (this.rand() - 0.5) * (square.w - 8),
            (this.rand() - 0.5) * (square.d - 13),
          );
        const a = this.rand() * Math.PI * 2,
          r = Math.sqrt(this.rand()) * 0.24;
        return within(park, Math.sin(a) * park.w * r, Math.cos(a) * park.d * r);
      };
      const home = spot();
      this.loiterers.push({
        ...home,
        angle: this.rand() * 6,
        kind: i % 3,
        dye: dyes[i % dyes.length]!,
        phase: 0,
        home,
        to: spot(),
        wait: this.rand() * 9,
      });
    }
  }
  private pickStreet() {
    let roll = this.rand() * this.streets.reduce((sum, s) => sum + s.weight, 0);
    for (const s of this.streets) if ((roll -= s.weight) <= 0) return s.street;
    return this.streets[0]!.street;
  }
  private born(): Walker {
    const street = this.pickStreet();
    const w: Walker = {
      kind: Math.floor(this.rand() * 3),
      dye: dyes[Math.floor(this.rand() * dyes.length)]!,
      pace: 1.05 + this.rand() * 0.7,
      size: 0.94 + this.rand() * 0.2,
      street,
      dir: this.rand() < 0.5 ? 1 : -1,
      side: this.rand() < 0.5 ? 1 : -1,
      s: this.rand() * street.line.length,
      lane: this.rand(),
      rest: 0,
      inside: false,
      way: [],
      after: undefined,
      x: 0,
      z: 0,
      angle: 0,
      phase: this.rand() * 6,
      stride: 1,
    };
    const p = this.pavement(w);
    w.x = p.x;
    w.z = p.z;
    return w;
  }
  private pavement(w: Walker, s = w.s): P & { tx: number; tz: number } {
    const { road, walk } = profile[w.street.kind];
    return w.street.line.sample(
      Math.max(0, Math.min(w.street.line.length, s)),
      w.side * (road / 2 + 0.7 + w.lane * (walk - 1.5)),
    );
  }
  private corner(w: Walker) {
    const j = this.plan.junctions.get(w.dir > 0 ? w.street.to : w.street.from)!;
    const arms = j.arms.filter((a) => a.street !== w.street && profile[a.street.kind].walk);
    const turnBack = () => {
      w.dir = -w.dir as 1 | -1;
      w.s = Math.max(2, Math.min(w.street.line.length - 2, w.s));
    };
    if (!arms.length) {
      // The street ends: over to the other pavement and back.
      w.side = -w.side as 1 | -1;
      turnBack();
      w.way = [this.pavement(w)];
      return;
    }
    const arm = arms[Math.floor(this.rand() * arms.length)]!;
    const length = arm.street.line.length;
    const reach = (arm.street.clear[arm.end] || 4) + 2.4;
    // Of the new street's two pavements, usually the one on this side of the crossing.
    const here = { x: w.x, z: w.z };
    const trial = ([1, -1] as const).map((side) => {
      const probe = { ...w, street: arm.street, side, s: arm.end ? length - reach : reach };
      const p = this.pavement(probe);
      return { side, p, far: Math.hypot(p.x - here.x, p.z - here.z) };
    });
    trial.sort((a, b) => a.far - b.far);
    const chosen = trial[this.rand() < 0.72 ? 0 : 1]!;
    w.street = arm.street;
    w.side = chosen.side;
    w.dir = arm.end ? -1 : 1;
    w.s = arm.end ? length - reach : reach;
    if (w.s < 0 || w.s > length) w.s = length / 2;
    w.way = [this.pavement(w)];
  }
  step(dt: number, hour: number) {
    const busy = bustle(hour);
    this.count = Math.round(40 + 600 * Math.min(1, busy * 1.15));
    for (let i = 0; i < this.count; i++) {
      const w = this.walkers[i]!;
      if (w.rest > 0) {
        w.rest -= dt;
        w.stride = 0;
        if (w.rest > 0) continue;
        w.inside = false;
        const after = w.after;
        w.after = undefined;
        after?.();
      }
      w.stride = 1;
      const step = w.pace * dt;
      const goal = w.way[0];
      if (goal) {
        const dx = goal.x - w.x,
          dz = goal.z - w.z,
          d = Math.hypot(dx, dz);
        if (d <= step) {
          w.x = goal.x;
          w.z = goal.z;
          w.way.shift();
          if (!w.way.length && w.inside) w.rest = 4 + this.rand() * 14;
        } else {
          w.x += (dx / d) * step;
          w.z += (dz / d) * step;
          this.face(w, Math.atan2(dx, dz), dt);
        }
      } else {
        const before = w.s;
        w.s += w.dir * step;
        const p = this.pavement(w);
        this.face(w, Math.atan2(p.tx * w.dir, p.tz * w.dir), dt);
        w.x = p.x;
        w.z = p.z;
        for (const door of this.doors.get(w.street) ?? [])
          if (door.side === w.side && (door.s - before) * (door.s - w.s) < 0) {
            const roll = this.rand();
            if (roll < 0.045) {
              // In through the door, and out again after a while.
              const back = { x: w.x, z: w.z };
              const { lot } = door;
              w.way = [
                lot.door,
                {
                  x: lot.door.x - Math.sin(lot.angle) * 1.6,
                  z: lot.door.z - Math.cos(lot.angle) * 1.6,
                },
              ];
              w.inside = true;
              w.after = () => {
                w.way = [lot.door, back];
              };
            } else if (roll < 0.075) {
              w.rest = 2 + this.rand() * 7;
              w.angle = Math.atan2(door.lot.x - w.x, door.lot.z - w.z);
            }
            break;
          }
        const ends = w.dir > 0 ? w.street.clear[1] : w.street.clear[0];
        const left = w.dir > 0 ? w.street.line.length - w.s : w.s;
        if (left < ends + 2.4) this.corner(w);
      }
      w.phase += step * 4.6;
    }
    const out = Math.round(this.loiterers.length * Math.min(1, 0.12 + busy));
    this.loiterers.forEach((l, i) => {
      if (i >= out) return;
      if (l.wait > 0) {
        l.wait -= dt;
        l.phase = 0;
        return;
      }
      const dx = l.to.x - l.x,
        dz = l.to.z - l.z,
        d = Math.hypot(dx, dz);
      if (d < 0.3) {
        l.wait = 3 + this.rand() * 12;
        [l.home, l.to] = [l.to, l.home];
        return;
      }
      const v = Math.min(d, dt * (i < 95 ? 0.9 : 2.6));
      l.x += (dx / d) * v;
      l.z += (dz / d) * v;
      l.angle = Math.atan2(dx, dz);
      l.phase += v * 4.6;
    });
    this.out = out;
  }
  private out = 0;
  private face(w: Walker, angle: number, dt: number) {
    const turn = Math.atan2(Math.sin(angle - w.angle), Math.cos(angle - w.angle));
    w.angle += turn * Math.min(1, dt * 8);
  }
  draw() {
    for (const pool of this.pools) pool.begin();
    for (let i = 0; i < this.count; i++) {
      const w = this.walkers[i]!;
      if (w.inside && w.rest > 0) continue;
      this.pools[w.kind]!.add(w.x, 0.02, w.z, w.angle, w.size, w.dye, 1, w.phase, w.stride);
    }
    for (let i = 0; i < this.out; i++) {
      const l = this.loiterers[i]!;
      this.pools[l.kind]!.add(l.x, 0.02, l.z, l.angle, 1, l.dye, 1, l.phase, l.wait > 0 ? 0 : 1);
    }
    for (const pool of this.pools) pool.end();
  }
  /** Whether a passer-by stands at a point of the ground. */
  near(p: P): boolean {
    const close = (q: P) => Math.hypot(q.x - p.x, q.z - p.z) < 1.1;
    return (
      this.walkers.slice(0, this.count).some(close) || this.loiterers.slice(0, this.out).some(close)
    );
  }
  dispose() {
    for (const pool of this.pools) pool.dispose();
  }
}
