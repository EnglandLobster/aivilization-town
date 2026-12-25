import type { BufferGeometry } from 'three';
import { Rolling } from './figures';
import { lies } from './light';
import type { TownPlan } from './plan';
import { snowy } from './theme';
import { Sculpt } from './sculpt';
import type { Line, P } from './shape';
import type { View } from './stock';

const couplings = [0, 12.4, 26, 39.6, 53.2];
/** Ballast, sleepers, rails and the platform behind the station. */
export function railworks(
  plan: TownPlan,
  height: (x: number, z: number) => number,
): BufferGeometry | undefined {
  if (!plan.rail) return undefined;
  const { line, stop } = plan.rail;
  const s = new Sculpt(),
    beside = snowy(plan.character.style) ? '#e6edf7' : '#8d8468';
  const lay = (from: number, to: number, step: number, put: (l: number) => void) => {
    for (let t = from; t < to; t += step) {
      const p = line.sample(t + step / 2);
      s.at(p.x, height(p.x, p.z) + lies(p.x, p.z), p.z, Math.atan2(p.tx, p.tz));
      put(step + 0.05);
    }
  };
  lay(0, line.length, 8, (l) => {
    s.box('#77726f', 0, 0, 0, 3.8, 0.2, l);
    for (const side of [-1, 1]) {
      s.box(beside, side * 2.2, 0, 0, 0.9, 0.14, l);
      s.box('#5c6470', side * 0.75, 0.3, 0, 0.12, 0.16, l);
    }
  });
  const town = plan.core.w / 2 + 160;
  lay(Math.max(0, line.length / 2 - town), Math.min(line.length, line.length / 2 + town), 1.3, () =>
    s.box('#4a372d', 0, 0.18, 0, 2.6, 0.12, 0.34),
  );
  lay(stop - 34, stop + 34, 4, (l) => {
    s.box('#a7a5a3', -3.4, 0, 0, 3, 0.95, l);
    s.box('#e6c667', -2.1, 0.95, 0, 0.25, 0.02, l);
    s.box(beside, -4.4, 0.95, 0, 0.9, 0.06, l);
  });
  lay(stop - 32, stop + 32, 16, () => {
    s.box('#232b33', -4.2, 0.95, 0, 0.12, 3.4, 0.12);
    s.lathe('#ffd894', -4.2, 4.3, 0, 0.22, 0.28, 0.4, 6, { glow: 1 });
  });
  return s.build();
}

/** One train to and fro, scenery like the cars: it calls at the station and is gone again. */
export class Train {
  readonly pools = new Rolling(() => this.alive);
  private alive = true;
  private s = 0;
  private v = 14;
  private dir: 1 | -1 = 1;
  private rest = 0;
  private called = false;
  private readonly line: Line;
  constructor(
    private readonly rail: NonNullable<TownPlan['rail']>,
    private readonly height: (x: number, z: number) => number,
  ) {
    this.line = rail.line;
    this.s = rail.stop - 330;
  }
  step(dt: number) {
    if (this.rest > 0) {
      this.rest -= dt;
      return;
    }
    // The middle of the train comes to stand at the middle of the platform.
    const left = (this.rail.stop - this.s) * this.dir + 27;
    const limit = !this.called && left > 0 ? Math.min(21, Math.sqrt(1.8 * left) + 0.25) : 21;
    this.v = Math.min(limit, this.v + 0.9 * dt);
    this.s += this.v * this.dir * dt;
    if (!this.called && left < 0.3) {
      this.called = true;
      this.v = 0;
      this.rest = 14;
    }
    if (this.dir > 0 ? this.s > this.line.length : this.s < 0) {
      this.dir = -this.dir as 1 | -1;
      this.called = false;
      this.rest = 25;
    }
  }
  private at(back: number) {
    const s = this.s - back * this.dir;
    return s < 2 || s > this.line.length - 2 ? undefined : this.line.sample(s);
  }
  /** Where nobody should drive just now. */
  body(): P[] {
    const out: P[] = [];
    for (let back = -8; back < 62; back += 2.5) {
      const p = this.at(back);
      if (p) out.push(p);
    }
    return out;
  }
  draw(view: View, lamps: number) {
    this.pools.begin();
    couplings.forEach((back, i) => {
      const p = this.at(back);
      if (!p || Math.hypot(p.x - view.x, p.z - view.z) > view.r + 20) return;
      this.pools.add(i ? 1 : 0, view.scale > 7, {
        x: p.x,
        y: this.height(p.x, p.z) + 0.42,
        z: p.z,
        angle: Math.atan2(p.tx * this.dir, p.tz * this.dir),
        dye: [0.35, 0.03, 0.04],
        on: lamps > 0.05 ? 1 : 0.2,
      });
    });
    this.pools.end();
  }
  dispose() {
    this.alive = false;
    this.pools.dispose();
  }
}
