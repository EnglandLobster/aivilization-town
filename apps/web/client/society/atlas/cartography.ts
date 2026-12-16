import type { AtlasMap } from '@aivilization/observability';
import type { Point, Plot } from './layout';
import type { Traveller } from './travel';
import { point, rectangle, type Roads } from './roads';

type Project = (p: Point, y: number) => { x: number; y: number };
export type Layer = 'streets' | 'heat' | 'bus' | 'homes' | 'shops' | 'money';

export function mapInk(
  ctx: CanvasRenderingContext2D,
  project: Project,
  map: AtlasMap,
  roads: Roads,
  plots: readonly Plot[],
  markers: ReadonlyMap<string, Traveller>,
  scale: number,
  layer: Layer,
  showBlocks: boolean,
) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const used: { x: number; y: number; w: number }[] = [];
  function label(text: string, p: Point, offset: number, fill: string) {
    const { x, y: base } = project(p, 0);
    let y = base + offset;
    ctx.font = '600 13px system-ui, sans-serif';
    const w = ctx.measureText(text).width + 18;

    const clashes = (pos: number) =>
      used.some((v) => Math.abs(pos - v.y) < 25 && Math.abs(x - v.x) < (w + v.w) / 2 + 2);
    if (clashes(y)) y = base - offset;
    if (clashes(y)) return;
    used.push({ x, y, w });
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 11, w, 22, 7);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x, y);
  }
  if (layer === 'bus') {
    for (const [i, l] of roads.lines.entries()) {
      if (!l.path) continue;
      const color = i % 2 ? '#bc3d55' : '#1169a3';
      ctx.beginPath();
      for (const p of l.path.points) {
        const v = project(p, 0.15);
        ctx.lineTo(v.x, v.y);
      }
      ctx.strokeStyle = 'white';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      for (const p of [l.path.points[0]!, l.path.points.at(-1)!]) {
        const v = project(p, 0.15);
        ctx.beginPath();
        ctx.arc(v.x, v.y, 5, 0, 2 * Math.PI);
        ctx.fillStyle = 'white';
        ctx.fill();
        ctx.stroke();
      }
      label(l.name, l.path.points.at(-1)!, -24, color);
    }
  }
  if (showBlocks && layer === 'streets') {
    for (const land of map.landUses) {
      const box = rectangle(land);
      label(
        land.name,
        box,
        land.kind === 'water' ? 0 : Math.min(55, box.depth * 0.42 * scale + 9),
        '#24475cd9',
      );
    }
    for (const block of map.blocks) {
      const places = map.places.filter(
        (p) => p.block === block.blockId && p.x !== undefined && p.y !== undefined,
      );
      if (!places.length || (block.kind === 'outer' && scale < 2.6)) continue;
      const x = places.reduce((sum, p) => sum + p.x!, 0) / places.length;
      const y = places.reduce((sum, p) => sum + p.y!, 0) / places.length;
      label(block.name, point({ x, y }), -Math.min(58, 12 + scale * 4), '#1a3646ce');
    }
  }
  if (layer === 'heat') {
    // The rings show daily unique passers, never passers + visitors (they can overlap).
    const max = Math.max(1, ...plots.map((p) => p.site.footfall?.today.passers ?? 0));
    for (const p of plots) {
      const n = p.site.footfall?.today.passers;
      if (!n) continue;
      const { x, y } = project(p, 0.15);
      const ratio = Math.sqrt(n / max);
      const r = (12 + 32 * ratio) * Math.min(1, scale / 3.7);
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, '#bc3114fc');
      gradient.addColorStop(0.44, '#ff652ad4');
      gradient.addColorStop(1, '#ffbe4500');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      if (scale > 2.3) {
        ctx.font = 'bold 13px system-ui';
        ctx.fillStyle = '#872e1b';
        ctx.beginPath();
        ctx.arc(x, y, 10, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillStyle = 'white';
        ctx.fillText(String(n), x, y);
      }
    }
  }
  // At street scale the articulated figures and coaches take over from the direction markers.
  const buses = new Map<string, number>();
  for (const v of markers.values()) if (v.bus) buses.set(v.bus, (buses.get(v.bus) ?? 0) + 1);
  for (const v of markers.values()) {
    if (v.bus && !buses.has(v.bus)) continue;
    const { x, y } = project(v, v.y + 1);
    if (v.bus) {
      label('公交 · ' + buses.get(v.bus) + ' 人', v, -Math.max(17, scale * 3), '#a5273d');
      buses.delete(v.bus);
    }
    if (
      scale > 10 &&
      !plots.some(
        (p) => Math.abs(p.x - v.x) < (p.width ?? 0) / 2 && Math.abs(p.z - v.z) < (p.depth ?? 0) / 2,
      )
    )
      continue;
    const tail = project(
      {
        x: v.x - Math.min(4, 20 / scale) * Math.sin(v.angle),
        z: v.z - Math.min(4, 20 / scale) * Math.cos(v.angle),
      },
      v.y + 1,
    );
    const color = v.bus ? '#b72540' : '#057666';
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.lineTo(x, y);
    ctx.strokeStyle = color + '99';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, v.bus ? 6 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'white';
    ctx.stroke();
  }
  ctx.restore();
}
