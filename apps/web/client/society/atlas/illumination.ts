import { Color, InstancedMesh, Matrix4, PlaneGeometry, ShaderMaterial, type Group } from 'three';

// Soft light on the snow and bloom around bright filaments. Instance the two effects
// in one transparent pass, independent of the number of windows. The depth buffer
// hides lamps behind buildings, and the billboards don't intercept pointer events.
export class Illumination {
  private points: { transform: Matrix4; tint: Color }[] = [];
  private mesh?: InstancedMesh<PlaneGeometry, ShaderMaterial>;
  add(
    origin: Matrix4,
    x: number,
    y: number,
    z: number,
    width: number,
    depth: number,
    color: string,
    power: number,
    ground: boolean,
  ) {
    const transform = new Matrix4()
      .makeScale(width, ground ? 0 : 1, depth)
      .setPosition(x, y, z)
      .premultiply(origin);
    const tint = new Color(color).convertLinearToSRGB().multiplyScalar(power);
    this.points.push({ transform, tint });
  }
  private readonly brightness = { value: 1 };
  setBrightness(value: number) {
    this.brightness.value = value;
    if (this.mesh) this.mesh.visible = value > 0;
  }
  mount(group: Group) {
    if (!this.points.length) return;
    const material = new ShaderMaterial({
      uniforms: { brightness: this.brightness },
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      vertexShader: `
        varying vec2 offset;
        varying vec3 tint;
        varying float ground;
        void main(){
          tint=instanceColor;
          offset=uv*2.0-1.0;
          vec4 view;
          ground=1.0-step(0.001,instanceMatrix[1][1]);
          if(ground > 0.5){
            view=modelViewMatrix*instanceMatrix*vec4(position.x,0.0,-position.y,1.0);
          }else{
            view=modelViewMatrix*instanceMatrix[3];
            view.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[2].xyz));
            view.z+=0.24;
          }
          gl_Position=projectionMatrix*view;
        }
      `,
      fragmentShader: `
        uniform float brightness;
        varying vec2 offset;
        varying vec3 tint;
        varying float ground;
        void main(){
          float radius=dot(offset,offset);
          float halo=max(0.0,1.0-radius);
          // A snow reflection replaces some moonlight. Airborne glow is additive.
          vec3 rgb=tint*(halo*halo/(1.0+5.0*radius));
          gl_FragColor=vec4(rgb,ground*rgb.r*0.88)*brightness;
        }
      `,
    });
    const mesh = new InstancedMesh(new PlaneGeometry(), material, this.points.length);
    this.points.forEach(({ transform, tint }, i) => {
      mesh.setMatrixAt(i, transform);
      mesh.setColorAt(i, tint);
    });
    mesh.raycast = () => {};
    mesh.frustumCulled = false;
    this.points = [];
    this.mesh = mesh;
    group.add(mesh);
  }
  dispose() {
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
  }
}
