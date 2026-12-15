import {
  BoxGeometry,
  CanvasTexture,
  ExtrudeGeometry,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  TorusGeometry,
  ConeGeometry,
  CylinderGeometry,
  type BufferGeometry,
  Color,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  MeshLambertMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { Illumination } from './illumination';

// Unit cross-section, centred on all axes. Pitch and span are independent.
function section(profile: readonly [number, number][]) {
  const shape = new Shape();
  shape.moveTo(-0.5, -0.5);
  for (const [x, y] of profile) shape.lineTo(x, y);
  shape.lineTo(0.5, -0.5);
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}
function treeTopper() {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5,
      r = i % 2 === 0 ? 0.5 : 0.22;
    if (i === 0) shape.moveTo(0, r);
    else shape.lineTo(r * Math.sin(a), r * Math.cos(a));
  }
  shape.closePath();
  return new ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false }).translate(0, 0, -0.5);
}
// All static details (including windows, snow and tree ornaments) share a handful of draws.
// Models author in local metres. Retain the owner of each instance for precise picking.
export class Miniatures {
  private readonly shapes = {
    star: treeTopper(),
    block: new BoxGeometry(),
    pane: new BoxGeometry(),
    bulb: new SphereGeometry(0.5, 8, 6),
    litPost: new CylinderGeometry(0.5, 0.5, 1, 12),
    ridge: section([[0, 0.5]]),
    saw: section([[-0.5, 0.5]]),
    barrel: section(
      Array.from({ length: 13 }, (_, i): [number, number] => [
        -0.5 * Math.cos((i * Math.PI) / 12),
        Math.sin((i * Math.PI) / 12) - 0.5,
      ]),
    ),
    ball: new SphereGeometry(0.5, 12, 8),
    ring: new TorusGeometry(0.4375, 0.0625, 6, 20),
    taper: new CylinderGeometry(0.32, 0.5, 1, 12),
    bowl: new CylinderGeometry(0.5, 0.26, 1, 16),
    hip: new CylinderGeometry(0.32, Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4),
    cone: new ConeGeometry(0.5, 1, 8),
    post: new CylinderGeometry(0.5, 0.5, 1, 12),
    gable: new ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4),
  };
  private readonly batches = new Map<
    BufferGeometry,
    { matrix: Matrix4; color: Color; owner: string }[]
  >();
  private readonly owners = new Map<object, string[]>();
  private readonly signs = new Map<Mesh<PlaneGeometry, MeshBasicMaterial>, string>();
  private readonly material = new MeshLambertMaterial();
  private readonly lit = new MeshBasicMaterial();
  readonly lights = new Illumination();
  readonly group = new Group();
  private origin = new Matrix4();
  private owner = '';

  at(x: number, z: number, owner = '', angle = 0, scale = 1, base = 0) {
    this.owner = owner;
    this.origin
      .makeRotationY(angle)
      .scale(new Vector3(scale, scale, scale))
      .setPosition(x, base, z);
  }
  readonly flues: Vector3[] = [];
  readonly glints: Vector3[] = [];
  chimney(x: number, y: number, z: number) {
    this.flues.push(new Vector3(x, y, z).applyMatrix4(this.origin));
  }
  sparkle(x: number, y: number, z: number) {
    this.glints.push(new Vector3(x, y, z).applyMatrix4(this.origin));
  }
  glow(x: number, y: number, z: number, diameter: number, color = '#ff8e32', power = 0.45) {
    this.lights.add(this.origin, x, y, z, diameter, diameter, color, power, false);
  }
  pool(
    x: number,
    z: number,
    width: number,
    depth: number,
    power = 0.6,
    y = 0.12,
    color = '#ff9948',
  ) {
    this.lights.add(this.origin, x, y, z, width, depth, color, power, true);
  }
  bulb(x: number, y: number, z: number, d: number, color = '#ffea94', halo = '#ff922d') {
    this.part('bulb', color, x, y, z, d, d, d);
    this.glow(x, y, z, d * 8.6, halo, 0.57);
  }
  // The lettering is part of the facade and obeys occlusion, camera rotation and picking.
  sign(text: string, x: number, y: number, z: number, w: number, h: number, color: string) {
    this.box('#492d20', x, y, z, w + 0.12, h + 0.12, 0.16);
    if (typeof document === 'undefined') return;
    const canvas = document.createElement('canvas');
    canvas.height = 96;
    canvas.width = Math.ceil((96 * w) / h);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, 96);
    ctx.strokeStyle = '#ffc768';
    ctx.lineWidth = 4;
    ctx.strokeRect(5, 5, canvas.width - 10, 86);
    ctx.fillStyle = '#fff1c3';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 66px "Noto Serif CJK SC", serif';
    ctx.fillText(text, canvas.width / 2, 48, canvas.width - 28);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    const face = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ map }));
    face.position.set(x, y, z + 0.09);
    face.applyMatrix4(this.origin);
    this.signs.set(face, this.owner);
    this.group.add(face);
  }
  part(
    shape: keyof Miniatures['shapes'],
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    roll = 0,
    yaw = 0,
    pitch = 0,
  ) {
    const matrix = new Matrix4()
      .compose(
        new Vector3(x, y, z),
        new Quaternion().setFromEuler(new Euler(pitch, yaw, roll)),
        new Vector3(w, h, d),
      )
      .premultiply(this.origin);
    const geometry = this.shapes[shape];
    const batch = this.batches.get(geometry) ?? [];
    batch.push({ matrix, color: new Color(color), owner: this.owner });
    this.batches.set(geometry, batch);
  }
  box(
    color: string,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    roll = 0,
    yaw = 0,
    pitch = 0,
  ) {
    this.part('block', color, x, y, z, w, h, d, roll, yaw, pitch);
  }
  build() {
    for (const [geometry, parts] of this.batches) {
      const luminous =
        geometry === this.shapes.star ||
        geometry === this.shapes.pane ||
        geometry === this.shapes.bulb ||
        geometry === this.shapes.litPost;
      const mesh = new InstancedMesh(geometry, luminous ? this.lit : this.material, parts.length);
      parts.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = !luminous;
      mesh.receiveShadow = !luminous;
      this.group.add(mesh);
      this.owners.set(
        mesh,
        parts.map((p) => p.owner),
      );
    }
    this.batches.clear();
    return this.group;
  }
  pick(target: object, index?: number) {
    if (index !== undefined) return this.owners.get(target)?.[index];
    for (const [face, id] of this.signs) if (target === face) return id;
    return undefined;
  }
  // Capture only the newly visible addresses. Always derive each pose from the full
  // model, including its signs, so interruptions and rewind restore exact geometry.
  reveal(ids: ReadonlySet<string>) {
    const pieces = this.group.children.flatMap((mesh) => {
      if (!(mesh instanceof InstancedMesh)) return [];
      const positions = this.owners.get(mesh);
      return (
        positions?.flatMap((id, index) => {
          if (!ids.has(id)) return [];
          const rest = new Matrix4();
          mesh.getMatrixAt(index, rest);
          return [{ mesh, index, rest }];
        }) ?? []
      );
    });
    const signs = [...this.signs]
      .filter(([, id]) => ids.has(id))
      .map(([face]) => ({ face, y: face.position.y, scaleY: face.scale.y }));
    const scale = new Matrix4(),
      pose = new Matrix4();
    return (t: number) => {
      scale.makeScale(1, t, 1);
      for (const { mesh, index, rest } of pieces) {
        mesh.setMatrixAt(index, pose.multiplyMatrices(scale, rest));
        mesh.instanceMatrix.needsUpdate = true;
      }
      for (const { face, y, scaleY } of signs) {
        face.position.y = y * t;
        face.scale.y = t * scaleY;
      }
    };
  }

  setLamps(brightness: number) {
    this.lights.setBrightness(brightness);
    this.lit.color.setScalar(0.63 + 0.37 * brightness);
  }
  dispose() {
    for (const mesh of this.group.children) if (mesh instanceof InstancedMesh) mesh.dispose();
    for (const geometry of Object.values(this.shapes)) geometry.dispose();
    for (const sign of this.signs.keys()) {
      sign.geometry.dispose();
      sign.material.map?.dispose();
      sign.material.dispose();
    }
    this.material.dispose();
    this.lit.dispose();
    this.lights.dispose();
    this.group.removeFromParent();
  }
}
