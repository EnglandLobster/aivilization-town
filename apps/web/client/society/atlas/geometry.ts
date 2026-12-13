import {
  BoxGeometry,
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

// All static details (including windows, snow and tree ornaments) share a handful of draws.
// Models author in local metres. Retain the owner of each instance for precise picking.
export class Miniatures {
  private readonly shapes = {
    block: new BoxGeometry(),
    cone: new ConeGeometry(0.5, 1, 8),
    post: new CylinderGeometry(0.5, 0.5, 1, 12),
    gable: new ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4),
  };
  private readonly batches = new Map<
    BufferGeometry,
    { matrix: Matrix4; color: Color; owner: string }[]
  >();
  private readonly owners = new Map<object, string[]>();
  private readonly material = new MeshLambertMaterial();
  readonly group = new Group();
  private origin = new Matrix4();
  private owner = '';

  at(x: number, z: number, owner = '', angle = 0) {
    this.owner = owner;
    this.origin.makeRotationY(angle).setPosition(x, 0, z);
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
      const mesh = new InstancedMesh(geometry, this.material, parts.length);
      parts.forEach(({ matrix, color }, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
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
    return undefined;
  }
  dispose() {
    for (const mesh of this.group.children) if (mesh instanceof InstancedMesh) mesh.dispose();
    for (const geometry of Object.values(this.shapes)) geometry.dispose();
    this.material.dispose();
    this.group.removeFromParent();
  }
}
