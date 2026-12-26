import { Mesh, MeshLambertMaterial, type BufferGeometry, type Scene } from 'three';
import { share } from './assets';
import { shared } from './light';
import type { Scatter, View } from './stock';

/** How much of a house in the way is still drawn, and for how long it stays so after it was in the way. */
const thin = 0.25,
  after = 0.7;
type Ghost = {
  readonly scatter: Scatter;
  readonly copy: Scatter;
  readonly i: number;
  seen: number;
};

/**
 * Only some samples of every pixel are drawn, so that what is behind shows through: that needs no
 * order as blending does. Of a house so thin nobody sees tiles and plaster, so it has its plain
 * colours and lit windows and costs little.
 */
const glass = new MeshLambertMaterial({ alphaToCoverage: true });
glass.onBeforeCompile = (shader) => {
  shader.uniforms.lamps = shared.lamps;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec4 paint; varying vec4 vPaint;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPaint = paint;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec4 vPaint; uniform float lamps;')
    .replace(
      '#include <color_fragment>',
      'diffuseColor.rgb *= vPaint.rgb; totalEmissiveRadiance += vPaint.rgb * vPaint.a * 0.5 * lamps;',
    );
};
glass.customProgramCacheKey = () => 'glass';

/** Houses that stand between the eye and whom it follows turn thin and come back once they are past. */
export class Ghosts {
  private readonly ghosts = new Map<string, Ghost>();
  private opacity = 1;
  constructor(private readonly scene: Scene) {}
  /** `way`: the houses in the way now, each by its place in the row it is drawn with. */
  step(way: ReadonlyMap<string, readonly [Scatter, number]>, dt: number, view: View) {
    for (const [id, [scatter, i]] of way) {
      const had = this.ghosts.get(id);
      if (had) had.seen = 0;
      else {
        const copy = scatter.apart(i, (part) => ({
          geometry: share(part.geometry),
          material: glass,
        }));
        // Whoever is behind it matters, not the shadows upon it.
        copy.group.traverse((o) => (o.receiveShadow = false));
        this.scene.add(copy.group);
        scatter.hide(i, true);
        this.ghosts.set(id, { scatter, copy, i, seen: 0 });
      }
    }
    for (const [id, ghost] of this.ghosts) {
      ghost.seen += dt;
      if (ghost.seen > after) this.drop(id, ghost);
      else ghost.copy.show(view);
    }
    this.opacity = this.ghosts.size ? Math.max(thin, this.opacity - dt * 3) : 1;
    glass.opacity = this.opacity;
  }
  has(id: string) {
    return this.ghosts.has(id);
  }
  private drop(id: string, { scatter, copy, i }: Ghost) {
    scatter.hide(i, false);
    // The shape itself goes on being drawn elsewhere and stays on the graphics card.
    copy.group.traverse((o) => {
      if (!(o instanceof Mesh)) return;
      const geometry = o.geometry as BufferGeometry;
      for (const name of Object.keys(geometry.attributes))
        if (name !== 'dye') geometry.deleteAttribute(name);
    });
    copy.dispose();
    this.ghosts.delete(id);
  }
  dispose() {
    for (const [id, ghost] of this.ghosts) this.drop(id, ghost);
  }
}
