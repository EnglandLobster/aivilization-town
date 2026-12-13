import type { Vector3 } from 'three';

type SkyPoint = { x: number; y: number };

// The scene only re-renders when the camera or the observation changes. Small moving
// effects use their own transparent layer, projected again on camera updates only.
export function winterAir(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const vapour = document.createElement('canvas');
  vapour.width = vapour.height = 64;
  const brush = vapour.getContext('2d')!;
  const mist = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
  mist.addColorStop(0, '#f3f7ffdb');
  mist.addColorStop(0.6, '#d7e3ff8f');
  mist.addColorStop(1, '#bbcfff00');
  brush.fillStyle = mist;
  brush.fillRect(0, 0, 64, 64);
  let rid = 0;
  let last = 0;
  let scale = 1;
  let stacks: SkyPoint[] = [];
  let stars: SkyPoint[] = [];
  function paint(time: number) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const [i, point] of stacks.entries()) {
      for (let j = 0; j < 8; j++) {
        const t = (time / 5700 + i * 0.177 + j / 8) % 1;
        const x = point.x + scale * (2.14 * t * t + 0.22 * Math.sin(i + 9 * t));
        const y = point.y - scale * 3.93 * t;
        const r = scale * (0.31 + t * 0.86);
        ctx.globalAlpha = 0.38 * (1 - t) ** 1.35;
        ctx.drawImage(vapour, x - r, y - r, r * 2, r * 2);
      }
    }
    ctx.fillStyle = '#fff7cd';
    for (const [i, p] of stars.entries()) {
      const t = Math.max(0, Math.sin(time / 820 + i * 37)) ** 13;
      if (t < 0.07) continue;
      const d = Math.min(24, 4 + scale * 0.5) * t;
      ctx.globalAlpha = t * 0.87;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - d);
      ctx.lineTo(p.x + d * 0.12, p.y - d * 0.1);
      ctx.lineTo(p.x + d * 0.84, p.y);
      ctx.lineTo(p.x + d * 0.12, p.y + d * 0.1);
      ctx.lineTo(p.x, p.y + d);
      ctx.lineTo(p.x - d * 0.12, p.y + d * 0.1);
      ctx.lineTo(p.x - d * 0.84, p.y);
      ctx.lineTo(p.x - d * 0.12, p.y - d * 0.1);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function tick(time: number) {
    if (still.matches) return;
    if (time - last >= 50) {
      paint(time);
      last = time;
    }
    rid = requestAnimationFrame(tick);
  }
  function restart() {
    cancelAnimationFrame(rid);
    paint(performance.now());
    if (!still.matches && (stacks.length || stars.length)) rid = requestAnimationFrame(tick);
  }
  still.addEventListener('change', restart);
  return {
    project(
      smoke: Vector3[],
      glints: Vector3[],
      project: (p: Vector3, y: number) => SkyPoint,
      unit: number,
    ) {
      const visible = ({ x, y }: SkyPoint) =>
        x > -unit * 3 &&
        x < canvas.clientWidth + unit &&
        y > -unit &&
        y < canvas.clientHeight + unit * 5;
      stacks = smoke.map((p) => project(p, p.y)).filter(visible);
      stars = glints.map((p) => project(p, p.y)).filter(visible);
      scale = unit;
      restart();
    },
    resize(w: number, h: number, dpr: number) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    },
    dispose() {
      still.removeEventListener('change', restart);
      cancelAnimationFrame(rid);
    },
  };
}
