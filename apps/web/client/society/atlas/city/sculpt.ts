import { BufferAttribute, BufferGeometry, Color, Euler, Matrix4, Quaternion, Vector3 } from 'three';

const linear = new Map<string, readonly [number, number, number]>();
function rgb(color: string) {
  let found = linear.get(color);
  if (!found) {
    const c = new Color(color);
    linear.set(color, (found = [c.r, c.g, c.b]));
  }
  return found;
}
type V = readonly [number, number, number];
export type Paint = {
  /** 0 is a plain surface, 1 the glass of a lit window. */
  readonly glow?: number;
  /** Which light it is: a building with half its lights on keeps the cells below one half. */
  readonly cell?: number;
  /** Takes the colour of the instance. */
  readonly tint?: boolean;
  /** 0.25 and 0.5 the legs, 0.75 and 1 the arms of someone walking. */
  readonly limb?: number;
};

/** Flat-shaded parts put together into one geometry: one draw for everything of a kind. */
export class Sculpt {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly color: number[] = [];
  private readonly part: number[] = [];
  private readonly frame = new Matrix4();
  private readonly spot = new Vector3();
  top = 0;

  /** Parts that follow are placed in this frame. */
  at(x = 0, y = 0, z = 0, yaw = 0, pitch = 0, roll = 0) {
    this.frame.compose(
      new Vector3(x, y, z),
      new Quaternion().setFromEuler(new Euler(pitch, yaw, roll, 'YXZ')),
      new Vector3(1, 1, 1),
    );
    return this;
  }
  face(corners: readonly V[], color: string, paint: Paint = {}) {
    const [r, g, b] = rgb(color);
    const points = corners.map((c) => {
      this.spot.set(...c).applyMatrix4(this.frame);
      this.top = Math.max(this.top, this.spot.y);
      return this.spot.clone();
    });
    const n = new Vector3()
      .subVectors(points[1]!, points[0]!)
      .cross(new Vector3().subVectors(points[2]!, points[0]!))
      .normalize();
    for (let i = 2; i < points.length; i++)
      for (const p of [points[0]!, points[i - 1]!, points[i]!]) {
        this.position.push(p.x, p.y, p.z);
        this.normal.push(n.x, n.y, n.z);
        this.color.push(r, g, b, paint.glow ?? 0);
        this.part.push(paint.tint ? 1 : 0, paint.cell ?? 0, paint.limb ?? 0);
      }
    return this;
  }
  /** Centred on x and z, standing on y. */
  box(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    paint?: Paint,
  ) {
    const [x0, x1, y0, y1, z0, z1] = [x - w / 2, x + w / 2, y, y + h, z - d / 2, z + d / 2];
    this.face(
      [
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
      ],
      color,
      paint,
    );
    this.face(
      [
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z0],
      ],
      color,
      paint,
    );
    this.face(
      [
        [x1, y0, z1],
        [x1, y0, z0],
        [x1, y1, z0],
        [x1, y1, z1],
      ],
      color,
      paint,
    );
    this.face(
      [
        [x0, y0, z0],
        [x0, y0, z1],
        [x0, y1, z1],
        [x0, y1, z0],
      ],
      color,
      paint,
    );
    this.face(
      [
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y1, z0],
        [x0, y1, z0],
      ],
      color,
      paint,
    );
    return this;
  }
  /** A round or many-sided body that may narrow to a point. */
  lathe(
    color: string,
    x: number,
    y: number,
    z: number,
    r0: number,
    r1: number,
    h: number,
    sides = 8,
    paint?: Paint,
    twist = 0,
  ) {
    const ring = (r: number, yy: number, i: number): V => {
      const a = twist + (i / sides) * Math.PI * 2;
      return [x + Math.sin(a) * r, yy, z + Math.cos(a) * r];
    };
    for (let i = 0; i < sides; i++) {
      const a = ring(r0, y, i),
        b = ring(r0, y, i + 1);
      if (r0 <= 0) this.face([a, ring(r1, y + h, i + 1), ring(r1, y + h, i)], color, paint);
      else if (r1 > 0) this.face([a, b, ring(r1, y + h, i + 1), ring(r1, y + h, i)], color, paint);
      else this.face([a, b, [x, y + h, z]], color, paint);
    }
    if (r1 > 0)
      this.face(
        Array.from({ length: sides }, (_, i) => ring(r1, y + h, i)),
        color,
        paint,
      );
    return this;
  }
  /** A pitched roof with its ridge along x, closed at the gables. */
  gable(
    color: string,
    wall: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    over = 0.45,
  ) {
    const [x0, x1, z0, z1] = [x - w / 2, x + w / 2, z - d / 2, z + d / 2],
      slope = h / (d / 2),
      e = over,
      t = 0.22,
      top = y + h;
    this.face(
      [
        [x1, y, z1],
        [x1, y, z0],
        [x1, top, z],
      ],
      wall,
    );
    this.face(
      [
        [x0, y, z0],
        [x0, y, z1],
        [x0, top, z],
      ],
      wall,
    );
    for (const side of [1, -1]) {
      const zz = z + side * (d / 2 + e),
        yy = y - slope * e;
      const a: V = [x0 - e * 0.5, yy + t, zz],
        b: V = [x1 + e * 0.5, yy + t, zz],
        c: V = [x1 + e * 0.5, top + t, z],
        f: V = [x0 - e * 0.5, top + t, z];
      this.face(side > 0 ? [a, b, c, f] : [b, a, f, c], color);
      const drop = (p: V): V => [p[0], p[1] - t, p[2]];
      this.face(side > 0 ? [drop(a), drop(b), b, a] : [drop(b), drop(a), a, b], color);
      this.face(side > 0 ? [drop(b), drop(c), c, b] : [drop(c), drop(b), b, c], color);
      this.face(side > 0 ? [drop(f), drop(a), a, f] : [drop(a), drop(f), f, a], color);
    }
    return this;
  }
  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    const n = this.position.length / 3;
    geometry.setAttribute('position', new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute(
      'normal',
      new BufferAttribute(new Int8Array(this.normal.map((v) => Math.round(v * 127))), 3, true),
    );
    geometry.setAttribute(
      'paint',
      new BufferAttribute(new Uint16Array(this.color.map((v) => Math.round(v * 65535))), 4, true),
    );
    geometry.setAttribute(
      'part',
      new BufferAttribute(new Uint8Array(this.part.map((v) => Math.round(v * 255))), 3, true),
    );
    geometry.setDrawRange(0, n);
    geometry.computeBoundingSphere();
    return geometry;
  }
}
