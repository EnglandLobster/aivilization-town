import type { AtlasMap, TownAtlas } from '@aivilization/observability';
import type { TownPlan } from './plan';
import type { Plot, Traveller } from './residents';
import type { BusLine, SlowStreet } from '../roads';
import type { P } from './shape';

export type Project = (p: P, y: number) => { x: number; y: number };
export type Layer = 'streets' | 'heat' | 'roads' | 'bus' | 'homes' | 'shops' | 'money';

/** Lettering that never covers other lettering. */
export class Labels {
  private readonly used: { x: number; y: number; w: number; h: number }[] = [];
  constructor(
    private readonly ctx: CanvasRenderingContext2D,
    private readonly bounds: { width: number; height: number },
  ) {}
  /** Keeps a place free for something, where it lies wholly in view and nothing else is. */
  take(x: number, y: number, w: number, h: number): boolean {
    if (
      x < w / 2 ||
      x > this.bounds.width - w / 2 ||
      y < h / 2 + 12 ||
      y > this.bounds.height - h / 2 ||
      this.used.some(
        (u) => Math.abs(u.y - y) < (u.h + h) / 2 + 3 && Math.abs(u.x - x) < (u.w + w) / 2 + 4,
      )
    )
      return false;
    this.used.push({ x, y, w, h });
    return true;
  }
  put(
    text: string,
    x: number,
    y: number,
    fill: string,
    { size = 12, ink = '#fff', tail = false } = {},
  ) {
    const { ctx } = this;
    ctx.font = `600 ${size}px system-ui, 'Noto Sans CJK SC', sans-serif`;
    const w = ctx.measureText(text).width + size * 1.6,
      h = size * 2;
    if (!this.take(x, y, w, h)) return undefined;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
    ctx.fill();
    if (tail) {
      ctx.beginPath();
      ctx.moveTo(x - 4, y + h / 2 - 0.5);
      ctx.lineTo(x + 4, y + h / 2 - 0.5);
      ctx.lineTo(x, y + h / 2 + 5);
      ctx.fill();
    }
    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    return { x, y, w, h };
  }
}

const trace = (ctx: CanvasRenderingContext2D, project: Project, points: readonly P[]) => {
  ctx.beginPath();
  for (const p of points) {
    const v = project(p, 0.2);
    ctx.lineTo(v.x, v.y);
  }
};
export function pathInk(
  ctx: CanvasRenderingContext2D,
  project: Project,
  points: readonly P[],
  color: string,
  dashed = false,
) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  trace(ctx, project, points);
  ctx.strokeStyle = 'rgba(8,16,36,.55)';
  ctx.lineWidth = 6;
  ctx.stroke();
  if (dashed) ctx.setLineDash([2, 9]);
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.5;
  ctx.stroke();
  ctx.restore();
}

/** Names of streets and land, bus lines and the day's footfall. */
export function mapInk(
  ctx: CanvasRenderingContext2D,
  project: Project,
  labels: Labels,
  plan: TownPlan,
  map: AtlasMap,
  buses: readonly BusLine[],
  slow: readonly SlowStreet[],
  plots: readonly Plot[],
  layer: Layer,
  scale: number,
  named: boolean,
) {
  if (layer === 'bus')
    buses.forEach((line, i) => {
      if (!line.path) return;
      const color = i % 2 ? '#ff7d92' : '#62c6ff';
      pathInk(ctx, project, line.path.points, color);
      for (const p of [line.path.points[0]!, line.path.points.at(-1)!]) {
        const v = project(p, 0.2);
        ctx.beginPath();
        ctx.arc(v.x, v.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      const end = project(line.path.points.at(-1)!, 0);
      labels.put(line.name, end.x, end.y - 24, i % 2 ? '#a83a52' : '#1c6ea8', { size: 13 });
    });
  if (layer === 'roads') {
    for (const { points, wheels, people, vehicles } of slow) {
      const color =
        wheels > 950 ? '#5fd38a' : wheels > 800 ? '#e8d24a' : wheels > 600 ? '#f0923a' : '#e5484d';
      ctx.save();
      ctx.lineCap = 'round';
      trace(ctx, project, points);
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.min(11, 2 + Math.sqrt(people + 3 * vehicles) / 4);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (layer === 'heat') {
    // Daily unique passers, never passers and visitors together: they overlap.
    const max = Math.max(1, ...plots.map((p) => p.site.footfall?.today.passers ?? 0));
    for (const p of plots) {
      const n = p.site.footfall?.today.passers;
      if (!n) continue;
      const { x, y } = project(p.lot.door, 0.2),
        r = (10 + 40 * Math.sqrt(n / max)) * Math.min(1.6, Math.max(0.8, scale / 3));
      const gradient = ctx.createRadialGradient(x, y, 0, x, y, r);
      gradient.addColorStop(0, 'rgba(255,84,36,.9)');
      gradient.addColorStop(0.45, 'rgba(255,140,50,.55)');
      gradient.addColorStop(1, 'rgba(255,190,70,0)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x - r, y - r, 2 * r, 2 * r);
      if (scale > 1.6) labels.put(String(n), x, y, 'rgba(120,34,16,.92)');
    }
  }
  if (!named || layer !== 'streets') return;
  for (const block of map.blocks) {
    const here = plots.filter(
      (p) => map.places.find((q) => q.locationId === p.site.locationId)?.block === block.blockId,
    );
    if (!here.length || block.kind === 'outer') continue;
    const x = here.reduce((sum, p) => sum + p.lot.door.x, 0) / here.length,
      z = here.reduce((sum, p) => sum + p.lot.door.z, 0) / here.length;
    const v = project({ x, z }, 0);
    labels.put(block.name, v.x, v.y, 'rgba(15,26,54,.72)', { size: 13, ink: '#dfeaff' });
  }
  for (const land of plan.lands) {
    const v = project(land.box, 0);
    labels.put(land.name, v.x, v.y, 'rgba(15,26,54,.6)', { size: 12, ink: '#c9d8f2' });
  }
}

/** Parcels on their way: the record knows both ends and the times, not the streets between. */
export function parcelInk(
  ctx: CanvasRenderingContext2D,
  project: Project,
  labels: Labels,
  plots: readonly Plot[],
  data: TownAtlas,
  at: number,
) {
  for (const sent of data.onlineTrade?.dispatches ?? []) {
    const from = plots.find((p) => p.site.locationId === sent.from),
      to = plots.find((p) => p.site.locationId === sent.to);
    if (!from || !to) continue;
    const a = project(from, 6),
      b = project(to, 6),
      t = Math.max(
        0,
        Math.min(1, (at - sent.startedAt) / Math.max(1, sent.arrivesAt - sent.startedAt)),
      );
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = 'rgba(255,170,90,.75)';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 6]);
    ctx.stroke();
    ctx.restore();
    labels.put('派件 · 示意', a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, '#8a4a1c');
  }
}
export type { Traveller };
