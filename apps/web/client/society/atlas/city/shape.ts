export type P = { readonly x: number; readonly z: number };
/** A footprint: `angle` turns its front, local +Z, to (sin, cos). */
export type Box = P & { readonly w: number; readonly d: number; readonly angle: number };

export function seed(id: string): number {
  let hash = 5381;
  for (const letter of id) hash = Math.imul(hash, 33) ^ letter.charCodeAt(0);
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 12), 0x297a2d39);
  return (hash ^ (hash >>> 15)) >>> 0;
}
/** A stream of numbers in [0, 1) that is the same for the same name. */
export function stream(id: string): () => number {
  let s = seed(id);
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const smooth = (a: number, b: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A point given in the box's own metres. */
export const within = (box: Box, x: number, z: number): P => ({
  x: box.x + x * Math.cos(box.angle) + z * Math.sin(box.angle),
  z: box.z - x * Math.sin(box.angle) + z * Math.cos(box.angle),
});
/** The same point seen from the box. */
export function local(box: Box, p: P): P {
  const dx = p.x - box.x,
    dz = p.z - box.z,
    c = Math.cos(box.angle),
    s = Math.sin(box.angle);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

function apart(a: Box, b: Box): boolean {
  const c = Math.cos(a.angle),
    s = Math.sin(a.angle),
    dx = b.x - a.x,
    dz = b.z - a.z,
    turn = b.angle - a.angle,
    tc = Math.abs(Math.cos(turn)),
    ts = Math.abs(Math.sin(turn));
  return (
    Math.abs(dx * c - dz * s) >= (a.w + b.w * tc + b.d * ts) / 2 ||
    Math.abs(dx * s + dz * c) >= (a.d + b.d * tc + b.w * ts) / 2
  );
}
export const overlap = (a: Box, b: Box) => !apart(a, b) && !apart(b, a);

/** Everything that already stands somewhere. Nothing is added where something is. */
export class Ground {
  private readonly cells = new Map<string, Box[]>();
  private *keys(box: Box) {
    const r = Math.hypot(box.w, box.d) / 2,
      size = 24;
    for (let x = Math.floor((box.x - r) / size); x <= Math.floor((box.x + r) / size); x++)
      for (let z = Math.floor((box.z - r) / size); z <= Math.floor((box.z + r) / size); z++)
        yield x + '/' + z;
  }
  free(box: Box): boolean {
    for (const key of this.keys(box))
      if (this.cells.get(key)?.some((other) => overlap(box, other))) return false;
    return true;
  }
  take(box: Box): void {
    for (const key of this.keys(box)) {
      const cell = this.cells.get(key);
      if (cell) cell.push(box);
      else this.cells.set(key, [box]);
    }
  }
}

/** A line walked by its length. */
export class Line {
  readonly at: number[] = [0];
  constructor(readonly points: readonly P[]) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!,
        b = points[i]!;
      this.at.push(this.at[i - 1]! + Math.hypot(b.x - a.x, b.z - a.z));
    }
  }
  get length() {
    return this.at.at(-1)!;
  }
  /** The place `s` metres along, `off` metres to the right of the way it runs. */
  sample(s: number, off = 0): P & { tx: number; tz: number } {
    const at = this.at;
    let low = 1,
      high = at.length - 1;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (at[mid]! < s) low = mid + 1;
      else high = mid;
    }
    const a = this.points[low - 1]!,
      b = this.points[low]!,
      l = at[low]! - at[low - 1]! || 1,
      t = (s - at[low - 1]!) / l,
      tx = (b.x - a.x) / l,
      tz = (b.z - a.z) / l;
    return { x: a.x + (b.x - a.x) * t - tz * off, z: a.z + (b.z - a.z) * t + tx * off, tx, tz };
  }
  nearest(p: P): { s: number; distance: number } {
    let best = { s: 0, distance: Infinity };
    for (let i = 1; i < this.points.length; i++) {
      const a = this.points[i - 1]!,
        b = this.points[i]!,
        dx = b.x - a.x,
        dz = b.z - a.z,
        l = dx * dx + dz * dz || 1,
        t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l)),
        distance = Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
      if (distance < best.distance) best = { s: this.at[i - 1]! + t * Math.sqrt(l), distance };
    }
    return best;
  }
}
