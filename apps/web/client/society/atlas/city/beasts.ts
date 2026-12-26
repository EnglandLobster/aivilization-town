import type { Herd } from './figures';
import type { TownPlan } from './plan';
import { smooth, stream, within, type P } from './shape';
import type { View } from './stock';

/** From high up people and animals are drawn a little larger, or a crowd is only specks. */
export const figure = (scale: number) => 1 + 0.5 * (1 - smooth(8, 16, scale));

/** Animals about the town, all of them scenery. */
export class Beasts {
  private readonly rand = stream('crowd');
  constructor(private readonly plan: TownPlan) {}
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
    const homes = plan.lots.filter((lot) => lot.id.startsWith('house:'));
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
  draw(herd: Herd, view: View, dt: number) {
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
  /** Whether one of them stands at a point of the ground. */
  near(p: P): boolean {
    return this.beasts.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < 1.2);
  }
}
