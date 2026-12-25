import { Color } from 'three';
import { lengths, type Garage, type Vehicle } from './figures';
import { driving, isMain, liveliness, type Junction, type Street, type TownPlan } from './plan';
import { Line, smooth, stream, type P } from './shape';
import type { View } from './stock';
import { themes, type Theme } from './theme';

/**
 * Background traffic, all of it scenery. Everyone keeps to the right-hand lane of the planned
 * streets, follows the one ahead at a safe distance, and passes a junction one stream at a time.
 */
type Lane = {
  readonly street: Street;
  readonly dir: 1 | -1;
  /** Metres of lane between the two stop lines. */
  readonly start: number;
  readonly length: number;
  readonly exit: Junction;
  readonly speed: number;
  readonly cars: Car[];
  next: Turn[];
};
type Turn = {
  readonly to: Lane;
  readonly path: Line;
  readonly angle: number;
  readonly bend: number;
};
type Car = {
  readonly kind: Vehicle;
  readonly model: number;
  readonly length: number;
  readonly dye: readonly number[];
  readonly pace: number;
  lane: Lane;
  s: number;
  v: number;
  /** Where it goes after this lane, chosen on entering it. */
  turn: Turn | undefined;
  /** On the junction itself: metres along the turn. */
  crossing: boolean;
  waited: number;
  /** Steps it will still stand for somebody in front of it. */
  patience: number;
  x: number;
  z: number;
  angle: number;
};
const paints = [
  '#b3262e',
  '#e6e2da',
  '#24507e',
  '#2b2f36',
  '#8d949c',
  '#1f6b4a',
  '#c98a1b',
  '#5b7f95',
  '#7a2d55',
  '#d8d3c8',
];
const linear = (hex: string) => {
  const c = new Color(hex);
  return [c.r, c.g, c.b] as const;
};
const colors = paints.map(linear),
  fleet = linear('#a5273d');

/** How busy the streets are, hour by hour: two rushes, a quiet night. */
export function bustle(hour: number): number {
  const peak = (at: number, wide: number) => Math.exp(-(((hour - at) / wide) ** 2));
  return Math.min(
    1,
    0.08 +
      0.55 * smooth(5.5, 8, hour) * (1 - smooth(20.8, 24, hour)) +
      0.5 * peak(7.9, 1) +
      0.55 * peak(17.8, 1.5) +
      0.12 * peak(12.2, 0.9),
  );
}

export class Traffic {
  readonly cars: Car[] = [];
  private readonly lanes: Lane[] = [];
  private readonly rand = stream('traffic');
  /** Which approach holds each junction, and until when. */
  private readonly holds = new Map<string, { cars: Set<Car>; phase: number }>();
  private clock = 0;
  private readonly lively: number;
  private readonly look: Theme;
  constructor(
    plan: TownPlan,
    private readonly garage: Garage,
  ) {
    this.lively = liveliness(plan.streets);
    this.look = themes[plan.character.style];
    const at = new Map<string, Lane[]>();
    for (const street of plan.streets) {
      if (street.kind === 'canal') continue;
      const [c0, c1] = street.clear;
      for (const dir of [1, -1] as const) {
        const [near, far] = dir > 0 ? [c0, c1] : [c1, c0];
        const stop = (c: number) =>
          c > 1 && street.kind !== 'rural' && street.kind !== 'alley' ? c + 5.2 : c + 0.5;
        const start = near + 0.5,
          length = street.line.length - start - stop(far);
        if (length < 6) continue;
        const enter = plan.junctions.get(dir > 0 ? street.from : street.to)!;
        const lane: Lane = {
          street,
          dir,
          start,
          length,
          exit: plan.junctions.get(dir > 0 ? street.to : street.from)!,
          speed: {
            canal: 0,
            old: 7,
            avenue: 12,
            street: 11,
            lane: 8,
            path: 6.5,
            alley: 5,
            rural: 12.5,
          }[street.kind],
          cars: [],
          next: [],
        };
        this.lanes.push(lane);
        at.set(enter.id, [...(at.get(enter.id) ?? []), lane]);
      }
    }
    for (const lane of this.lanes) {
      const from = this.spot(lane, lane.length);
      const options = (at.get(lane.exit.id) ?? []).filter((to) => to.street !== lane.street);
      const back = (at.get(lane.exit.id) ?? []).filter((to) => to.street === lane.street);
      lane.next = (options.length ? options : back).map((to) => {
        const out = this.spot(to, 0);
        const reach = Math.hypot(out.x - from.x, out.z - from.z) * (options.length ? 0.42 : 0.9);
        const a = {
            x: from.x + Math.sin(from.angle) * reach,
            z: from.z + Math.cos(from.angle) * reach,
          },
          b = { x: out.x - Math.sin(out.angle) * reach, z: out.z - Math.cos(out.angle) * reach };
        const points: P[] = Array.from({ length: 13 }, (_, i) => {
          const t = i / 12,
            u = 1 - t;
          return {
            x: u ** 3 * from.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t ** 3 * out.x,
            z: u ** 3 * from.z + 3 * u * u * t * a.z + 3 * u * t * t * b.z + t ** 3 * out.z,
          };
        });
        const bend = Math.abs(
          Math.atan2(Math.sin(out.angle - from.angle), Math.cos(out.angle - from.angle)),
        );
        return { to, path: new Line(points), angle: from.angle, bend };
      });
    }
  }
  private spot(lane: Lane, s: number): P & { angle: number } {
    const { street, dir } = lane;
    const off = dir * driving(street.kind);
    const along = dir > 0 ? lane.start + s : street.line.length - lane.start - s;
    const p = street.line.sample(Math.max(0, Math.min(street.line.length, along)), off);
    return { x: p.x, z: p.z, angle: Math.atan2(p.tx * dir, p.tz * dir) };
  }
  private choose(car: Car) {
    const { next } = car.lane;
    if (!next.length) return undefined;
    // Straight on is likelier than turning, a street likelier than an alley.
    const weights = next.map(({ to, bend }) => {
      const kind = {
        canal: 0,
        old: 2.4,
        avenue: 4,
        street: 3,
        lane: 1.8,
        path: 0.9,
        alley: 0.35,
        rural: 0.7,
      }[to.street.kind];
      const big = car.kind === 'bus' || car.kind === 'truck';
      return (
        (big && to.street.kind === 'alley' ? 0.01 : kind) *
        (bend < 0.6 ? 2 : 1) *
        (to.cars.length > to.length / 11 ? 0.1 : 1)
      );
    });
    let roll = this.rand() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < next.length; i++) if ((roll -= weights[i]!) <= 0) return next[i];
    return next[0];
  }
  private spawn(anywhere: boolean) {
    let roll = this.rand();
    let kind: Vehicle = 'car';
    for (const [one, share] of Object.entries(this.look.mix) as [Vehicle, number][]) {
      kind = one;
      if ((roll -= share) <= 0) break;
    }
    const big = kind === 'bus' || kind === 'truck';
    for (let k = 0; k < 30; k++) {
      const lane = this.lanes[Math.floor(this.rand() * this.lanes.length)]!;
      if (big && (lane.street.kind === 'alley' || lane.street.kind === 'path')) continue;
      if (
        this.rand() >
        { canal: 0, old: 1, avenue: 1, street: 1, lane: 0.6, path: 0.4, alley: 0.2, rural: 0.25 }[
          lane.street.kind
        ]
      )
        continue;
      const s = anywhere ? 4 + this.rand() * Math.max(0, lane.length - 8) : 4;
      if (lane.cars.some((c) => Math.abs(c.s - s) < 12)) continue;
      const car: Car = {
        kind,
        model: this.garage.pick(kind, this.rand()),
        length: lengths[kind],
        dye: kind === 'bus' ? fleet : colors[Math.floor(this.rand() * colors.length)]!,
        pace: kind === 'bike' ? 0.42 : 0.82 + this.rand() * 0.3,
        lane,
        s,
        v: 3,
        turn: undefined,
        crossing: false,
        waited: 0,
        patience: 260,
        x: 0,
        z: 0,
        angle: 0,
      };
      car.turn = this.choose(car);
      lane.cars.push(car);
      lane.cars.sort((a, b) => b.s - a.s);
      this.cars.push(car);
      return;
    }
  }
  /** Signals change by the clock on streets; elsewhere whoever waited goes when the way is clear. */
  private may(car: Car, turn: Turn): boolean {
    const j = car.lane.exit;
    let hold = this.holds.get(j.id);
    if (!hold) this.holds.set(j.id, (hold = { cars: new Set(), phase: (j.x * 7 + j.z * 13) % 24 }));
    const last = turn.to.cars.at(-1);
    if (last && last.s < car.length + 4.5) return false;
    if (
      j.arms.filter((a) => a.street.kind !== 'canal').length >= 4 &&
      j.arms.some((a) => isMain(a.street.kind))
    ) {
      const across = Math.abs(Math.sin(turn.angle - j.arms[0]!.angle)) > 0.7;
      const t = (this.clock + Math.abs(hold.phase)) % 24;
      const green = across ? t < 10 : t >= 12 && t < 22;
      if (!green) return false;
    }
    for (const other of hold.cars) {
      const o = other.turn!;
      if (o.to === turn.to || Math.abs(Math.sin(o.angle - turn.angle)) > 0.5) return false;
      // Coming towards each other, whoever turns across the other's way gives way.
      if (Math.cos(o.angle - turn.angle) < 0 && (o.bend > 0.6 || turn.bend > 0.6)) return false;
    }
    hold.cars.add(car);
    return true;
  }
  /** Somebody on foot right in front of a car. After a while it edges past whoever stays there. */
  private someoneAhead(car: Car, feet: readonly P[]): boolean {
    const sin = Math.sin(car.angle),
      cos = Math.cos(car.angle);
    const blocked = feet.some((p) => {
      const dx = p.x - car.x,
        dz = p.z - car.z,
        ahead = dx * sin + dz * cos - car.length / 2;
      return ahead > -0.5 && ahead < 2.4 + car.v * 0.9 && Math.abs(dx * cos - dz * sin) < 1.6;
    });
    car.patience = blocked ? Math.max(0, car.patience - 1) : Math.min(260, car.patience + 1);
    return blocked && car.patience > 0;
  }
  /** `feet` are those who are on the carriageway just now. */
  step(dt: number, hour: number, feet: readonly P[]) {
    this.clock += dt;
    const want = Math.round(350 * this.look.traffic * this.lively * bustle(hour));
    if (this.cars.length < want)
      for (let i = 0; i < (this.cars.length < want / 3 ? want : 1); i++) this.spawn(true);
    for (const lane of this.lanes) {
      for (let i = 0; i < lane.cars.length; i++) {
        const car = lane.cars[i]!;
        if (car.crossing) continue;
        const ahead = i > 0 ? lane.cars[i - 1] : undefined;
        let gap =
          ahead && !ahead.crossing ? ahead.s - car.s - (ahead.length + car.length) / 2 : Infinity;
        let limit = lane.speed * car.pace;
        const left = lane.length - car.s - car.length / 2;
        const { turn } = car;
        let hold = Infinity;
        if (turn && left < 16) {
          if (turn.bend > 0.6) limit = Math.min(limit, 4.2);
          if (left < 7 + car.v * 0.6) {
            const held = this.holds.get(lane.exit.id)?.cars.has(car);
            if (!held && (gap < Infinity || !this.may(car, turn))) hold = left;
            car.waited += dt;
          }
        }
        if (!turn) hold = left;
        if (this.someoneAhead(car, feet)) hold = Math.min(hold, 0);
        gap = Math.min(gap, hold + 1.6);
        // Intelligent-driver model: ease off for the gap in front, pull away when it opens.
        const safe = 1.7 + Math.max(0, car.v * 1.1);
        const pull =
          2.1 *
          (1 - (car.v / limit) ** 4 - (gap === Infinity ? 0 : (safe / Math.max(0.35, gap)) ** 2));
        car.v = Math.max(0, car.v + Math.max(-7, pull) * dt);
        car.s += car.v * dt;
        if (turn && car.s >= lane.length) {
          if (!this.holds.get(lane.exit.id)?.cars.has(car)) {
            car.s = lane.length;
            car.v = 0;
          } else {
            car.crossing = true;
            car.s -= lane.length;
          }
        }
        const p = this.spot(lane, car.crossing ? lane.length : car.s);
        this.move(car, p, p.angle, dt);
      }
    }
    for (const car of this.cars) {
      if (!car.crossing) continue;
      const turn = car.turn!;
      const limit = turn.bend > 0.6 ? 4.6 : car.lane.speed * car.pace;
      const stop = this.someoneAhead(car, feet);
      car.v = stop
        ? Math.max(0, car.v - 9 * dt)
        : car.v + Math.max(-3, Math.min(2, limit - car.v)) * dt;
      car.s += (stop ? car.v : Math.max(1.2, car.v)) * dt;
      if (car.s >= turn.path.length) {
        const from = car.lane;
        from.cars.splice(from.cars.indexOf(car), 1);
        this.holds.get(from.exit.id)?.cars.delete(car);
        car.lane = turn.to;
        car.s -= turn.path.length;
        car.crossing = false;
        car.waited = 0;
        turn.to.cars.push(car);
        car.turn = this.choose(car);
        const p = this.spot(car.lane, car.s);
        this.move(car, p, p.angle, dt);
      } else {
        const p = turn.path.sample(car.s);
        this.move(car, p, Math.atan2(p.tx, p.tz), dt);
      }
    }
    if (this.cars.length > want + 4) {
      // Whoever is least in the way goes home first.
      const i = this.cars.findIndex(
        (c) => !c.crossing && !this.holds.get(c.lane.exit.id)?.cars.has(c),
      );
      if (i >= 0) {
        const [car] = this.cars.splice(i, 1);
        car!.lane.cars.splice(car!.lane.cars.indexOf(car!), 1);
      }
    }
  }
  private move(car: Car, p: P, angle: number, dt: number) {
    car.x = p.x;
    car.z = p.z;
    const turn = Math.atan2(Math.sin(angle - car.angle), Math.cos(angle - car.angle));
    car.angle = Math.abs(turn) > 2 ? angle : car.angle + turn * Math.min(1, dt * 9);
  }
  draw(view: View, lamps: number) {
    const on = lamps > 0.05 ? 1 : 0.25;
    for (const car of this.cars)
      if (Math.hypot(car.x - view.x, car.z - view.z) < view.r + 12)
        this.garage.add(car.model, view.scale > 10, {
          x: car.x,
          z: car.z,
          angle: car.angle,
          dye: car.dye,
          on,
        });
  }
}
