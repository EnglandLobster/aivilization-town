import { Color } from 'three';
import type { Herd, Troupe } from './figures';
import { isMain, liveliness, profile, type Lot, type Street, type TownPlan } from './plan';
import { themes } from './theme';
import { smooth, stream, within, type P } from './shape';
import type { View } from './stock';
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
  readonly pace: number;
  readonly place: 'square' | 'rink' | 'shop';
  /** Comes out once its place is this busy, 0 to 1. */
  readonly from: number;
  out: boolean;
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

export const figure = (scale: number) => 1 + 0.5 * (1 - smooth(8, 16, scale));

export class Crowd {
  private readonly walkers: Walker[] = [];
  private readonly loiterers: Loiterer[] = [];
  private readonly rand = stream('crowd');
  private readonly doors = new Map<Street, { s: number; side: 1 | -1; lot: Lot }[]>();
  private readonly streets: { street: Street; weight: number }[] = [];
  count = 0;
  constructor(private readonly plan: TownPlan) {
    const centre = plan.square;
    for (const street of plan.streets) {
      if (!profile[street.kind].walk) continue;
      const mid = street.line.sample(street.line.length / 2);
      const near = Math.exp(-(((mid.x - centre.x) ** 2 + (mid.z - centre.z) ** 2) / 190 ** 2));
      this.streets.push({
        street,
        weight: street.line.length * (0.18 + near) * (isMain(street.kind) ? 1.9 : 1),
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
    for (let i = 0; i < 1000; i++) this.walkers.push(this.born());
    const { square, park } = plan;
    const linger = (n: number, place: Loiterer['place'], pace: number, spot: () => [P, P]) => {
      for (let i = 0; i < n; i++) {
        const [home, to] = spot();
        this.loiterers.push({
          ...home,
          angle: this.rand() * 6,
          kind: Math.floor(this.rand() * 1000),
          dye: dyes[i % dyes.length]!,
          phase: 0,
          home,
          to,
          wait: this.rand() * 9,
          pace,
          place,
          from: i / n,
          out: false,
        });
      }
    };
    // Nobody stands in the fountain or walks through the tree.
    const shows = themes[plan.character.style].square.filter((show) => show.room);
    const clear = (x: number, z: number) =>
      shows.every((show) => Math.hypot(show.x - x, show.z - z) > show.room!);
    const spot = (): [number, number] => {
      for (;;) {
        const [x, z] = [
          (this.rand() - 0.5) * (square.w - 7),
          (this.rand() - 0.5) * (square.d - 12),
        ];
        if (clear(x, z)) return [x, z];
      }
    };
    linger(330, 'square', 0.9, () => {
      const [x, z] = spot();
      for (;;) {
        const [u, v] = spot();
        const free = [0.2, 0.4, 0.6, 0.8].every((t) => clear(x + (u - x) * t, z + (v - z) * t));
        if (free) return [within(square, x, z), within(square, u, v)];
      }
    });
    if (park) {
      const onIce = () => within(park, (this.rand() - 0.5) * 14.5, (this.rand() - 0.5) * 10);
      linger(38, 'rink', 2.6, () => [onIce(), onIce()]);
    }
    // Before the shops people look at the windows, wait for one another and talk.
    const shops = plan.lots.filter(
      (lot) => lot.centre > 0.2 && !['house', 'yard', 'works'].includes(lot.building.role ?? ''),
    );
    if (shops.length)
      linger(300, 'shop', 0.8, () => {
        const lot = shops[Math.floor(this.rand() ** 1.4 * shops.length)]!;
        const before = () =>
          within(lot, (this.rand() - 0.5) * lot.w, lot.d / 2 + 0.5 + this.rand() * 1.5);
        return [before(), before()];
      });
  }
  private pickStreet() {
    let roll = this.rand() * this.streets.reduce((sum, s) => sum + s.weight, 0);
    for (const s of this.streets) if ((roll -= s.weight) <= 0) return s.street;
    return this.streets[0]!.street;
  }
  private born(): Walker {
    const street = this.pickStreet();
    const w: Walker = {
      kind: Math.floor(this.rand() * 1000),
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
      phase: this.rand(),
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
      (w.street.kind === 'canal' ? 1 : w.side) * (road / 2 + 0.7 + w.lane * (walk - 1.5)),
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
  /** `fair`: the record says today is a market day. */
  step(dt: number, hour: number, fair: boolean) {
    const busy = bustle(hour);
    this.count = Math.round(
      1000 * Math.min(1, liveliness(this.plan.streets) * (0.06 + 0.94 * Math.min(1, busy * 1.15))),
    );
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
          if (
            door.side === (w.street.kind === 'canal' ? 1 : w.side) &&
            (door.s - before) * (door.s - w.s) < 0
          ) {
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
      w.phase += step;
    }
    const level = {
      square: Math.min(1, (0.05 + busy * 0.55) * (fair ? 1.9 : 1)),
      rink: 0.1 + busy * 0.9,
      shop: 0.04 + busy * 0.96,
    };
    for (const l of this.loiterers) {
      l.out = l.from < level[l.place];
      if (!l.out) continue;
      if (l.wait > 0) {
        l.wait -= dt;
        l.phase = 0;
        continue;
      }
      const dx = l.to.x - l.x,
        dz = l.to.z - l.z,
        d = Math.hypot(dx, dz);
      if (d < 0.3) {
        l.wait = 3 + this.rand() * 12;
        [l.home, l.to] = [l.to, l.home];
        continue;
      }
      const v = Math.min(d, dt * l.pace);
      l.x += (dx / d) * v;
      l.z += (dz / d) * v;
      l.angle = Math.atan2(dx, dz);
      l.phase += v;
    }
  }
  private face(w: Walker, angle: number, dt: number) {
    const turn = Math.atan2(Math.sin(angle - w.angle), Math.cos(angle - w.angle));
    w.angle += turn * Math.min(1, dt * 8);
  }
  draw(troupe: Troupe, view: View) {
    const seen = (p: P) => Math.hypot(p.x - view.x, p.z - view.z) < view.r + 6;
    const close = view.scale > 13;
    // From high up people are drawn a little larger, or a crowd is only specks.
    const size = figure(view.scale);
    for (let i = 0; i < this.count; i++) {
      const w = this.walkers[i]!;
      if ((w.inside && w.rest > 0) || !seen(w)) continue;
      troupe.add(w.kind, close, {
        ...w,
        size: w.size * size,
        walked: w.phase,
        walks: w.stride > 0,
      });
    }
    for (const l of this.loiterers)
      if (l.out && seen(l))
        troupe.add(l.kind, close, { ...l, size, walked: l.phase, walks: l.wait <= 0 });
  }
  /** Animals keep to a few metres of their own and mostly stand about. */
  private readonly beasts: {
    x: number;
    z: number;
    name: string;
    angle: number;
    home: P;
    r: number;
    walked: number;
    rest: number;
  }[] = [];
  settle({
    square,
    streets,
    farms,
  }: {
    square: readonly string[];
    streets: readonly string[];
    farms: readonly string[];
  }) {
    const { plan } = this;
    const add = (name: string, home: P, r: number) =>
      this.beasts.push({
        ...home,
        name,
        home,
        r,
        angle: this.rand() * 6,
        walked: 0,
        rest: this.rand() * 8,
      });
    if (square.length)
      for (let i = 0; i < 46; i++)
        add(
          square[i % square.length]!,
          within(
            plan.square,
            (this.rand() - 0.5) * (plan.square.w - 14),
            (this.rand() - 0.5) * (plan.square.d - 16),
          ),
          4,
        );
    const homes = plan.lots.filter((lot) => lot.id.startsWith('decor:'));
    for (let i = 0; streets.length && i < 70; i++) {
      const lot = homes[Math.floor(this.rand() * homes.length)]!;
      add(
        streets[i % streets.length]!,
        within(lot, (this.rand() - 0.5) * lot.w, lot.d / 2 + 1),
        2.2,
      );
    }
    const country = plan.streets.filter((street) => street.kind === 'rural');
    for (let i = 0; farms.length && country.length && i < 22; i++) {
      const { line } = country[Math.floor(this.rand() * country.length)]!;
      const at = line.sample(
        this.rand() * line.length,
        (this.rand() < 0.5 ? 1 : -1) * (26 + this.rand() * 8),
      );
      if (!plan.ground.free({ ...at, w: 16, d: 16, angle: 0 })) continue;
      const name = farms[i % farms.length]!;
      for (let k = 0; k < 6; k++)
        add(name, { x: at.x + (this.rand() - 0.5) * 12, z: at.z + (this.rand() - 0.5) * 12 }, 6);
    }
  }
  drawBeasts(herd: Herd, view: View, dt: number) {
    for (const b of this.beasts) {
      if (b.rest > 0) {
        b.rest -= dt;
        if (b.rest <= 0)
          b.angle =
            Math.hypot(b.x - b.home.x, b.z - b.home.z) > b.r
              ? Math.atan2(b.home.x - b.x, b.home.z - b.z)
              : this.rand() * 6.28;
      } else {
        const v = 0.55 * dt;
        b.x += Math.sin(b.angle) * v;
        b.z += Math.cos(b.angle) * v;
        b.walked += v;
        if (this.rand() < dt * 0.6) b.rest = 1 + this.rand() * 9;
      }
      if (Math.hypot(b.x - view.x, b.z - view.z) < view.r + 4)
        herd.put(b.name, view.scale > 16, {
          x: b.x,
          z: b.z,
          angle: b.angle,
          size: figure(view.scale),
          dye: [0.4, 0.3, 0.2],
          walked: b.walked,
          walks: b.rest <= 0,
        });
    }
  }
  /** Whoever is off the pavement, crossing. */
  crossing(): P[] {
    return this.walkers.slice(0, this.count).filter((w) => w.way.length > 0 && !w.inside);
  }
  /** Whether a passer-by stands at a point of the ground. */
  near(p: P): boolean {
    const close = (q: P) => Math.hypot(q.x - p.x, q.z - p.z) < 1.1;
    return (
      this.walkers.slice(0, this.count).some(close) || this.loiterers.some((l) => l.out && close(l))
    );
  }
}
