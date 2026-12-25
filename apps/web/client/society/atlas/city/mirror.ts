import {
  HalfFloatType,
  Matrix4,
  PerspectiveCamera,
  Plane,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { shared } from './light';

/** What stands along the water, seen from below its surface: the picture its reflection is read from. */
export class Mirror {
  private readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType });
  private readonly eye = new PerspectiveCamera();
  constructor(
    /** Height of the water. */
    private readonly level: number,
    /** The ground and the air, which nobody looks for in the water. */
    private readonly left: readonly Object3D[],
  ) {}
  resize(w: number, h: number) {
    this.target.setSize(Math.max(4, Math.round(w * 0.45)), Math.max(4, Math.round(h * 0.45)));
  }
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera) {
    const { eye, level, target } = this;
    const turned = (v: Vector3) => v.set(v.x, 2 * level - v.y, v.z);
    const at = turned(new Vector3().setFromMatrixPosition(camera.matrixWorld)),
      way = camera.getWorldDirection(new Vector3());
    way.y = -way.y;
    const up = new Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    up.y = -up.y;
    eye.position.copy(at);
    eye.up.copy(up.negate());
    eye.lookAt(at.clone().add(way));
    eye.updateMatrixWorld();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    shared.mirrorMatrix.value
      .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
      .multiply(eye.projectionMatrix)
      .multiply(eye.matrixWorldInverse);
    // The near plane is laid into the water, so that what is under it stays out of the picture.
    const plane = new Plane(new Vector3(0, 1, 0), -level + 0.02).applyMatrix4(
        eye.matrixWorldInverse,
      ),
      clip = new Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant),
      e = eye.projectionMatrix.elements;
    const q = new Vector4(
      (Math.sign(clip.x) + e[8]) / e[0],
      (Math.sign(clip.y) + e[9]) / e[5],
      -1,
      (1 + e[10]) / e[14],
    );
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x;
    e[6] = clip.y;
    e[10] = clip.z + 1;
    e[14] = clip.w;
    eye.projectionMatrixInverse.copy(new Matrix4().copy(eye.projectionMatrix).invert());
    const seen = this.left.filter((o) => o.visible);
    for (const o of seen) o.visible = false;
    const before = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, eye);
    renderer.setRenderTarget(before);
    for (const o of seen) o.visible = true;
    shared.mirrorMap.value = target.texture;
  }
  dispose() {
    this.target.dispose();
  }
}
