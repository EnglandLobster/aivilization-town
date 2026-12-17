import type { TownAtlas, TownScene } from '@aivilization/observability';
import type { Plot, Point } from './layout';
import { Miniatures } from './geometry';
import { awning, cream, fir, gold, red, slate, wood } from './buildings/architecture';
import { parcel } from './buildings/social';

type Decor = {
  id: string;
  x: number;
  z: number;
  unit: number;
  station: boolean;
  stalls: number;
  fair: boolean;
  visitors: number;
  activity?: TownScene;
  count: number;
  label: string;
};
export function decorations(data: TownAtlas, plots: Plot[]) {
  const result: Decor[] = [];
  const market = data.marketDay;
  for (const p of plots) {
    const id = p.site.locationId;
    if (!id || p.site.id.startsWith('firm:')) continue;
    const activity = data.scenes?.find((s) => s.location === id);
    const fair = !!market?.isMarketDay && market.marketPlaces.includes(id);
    const stalls = market?.stallPlaces?.filter((place) => place === id).length ?? 0;
    const visitors = fair && market ? market.crowd.today.marketDayExpected : 0;
    const station = data.onlineTrade?.stations.find((s) => s.placeId === id);
    if (!activity && !fair && !station && !stalls) continue;
    const present = data.people.filter((person) => person.locationId === id && !person.journey);
    const count = present.length;
    const label = [
      station
        ? `驿站 · 快递员在场 ${present.filter((person) => station.courierIds.includes(person.residentId)).length}`
        : '',
      fair || stalls ? `集市 · ${stalls} 摊` + (visitors ? ` · 外客预计 ${visitors} 人` : '') : '',

      activity?.title,
      activity && ['cards', 'gathering', 'dance'].includes(activity.kind)
        ? '已加入 ' + activity.people.length
        : '',
      count ? count + ' 人在场' : '',
    ]
      .filter(Boolean)
      .join(' · ');
    result.push({
      id: p.site.id,
      x: p.x,
      z: p.z,
      unit: Math.min(p.width ?? 8, p.depth ?? 8) / 8,
      station: !!station,
      stalls,
      fair,
      visitors,
      ...(activity ? { activity } : {}),
      count: Math.min(count, 9),
      label,
    });
  }
  return result;
}

// A separate batch for temporary marquees, changing attendance and stalls. Never rebuild the town
// for a change in attendance. Figures indicate presence, never inferred participation or intent.
export function streetLife(items: Decor[]) {
  const m = new Miniatures();
  for (const item of items) {
    m.at(item.x, item.z, item.id, 0, item.unit, 0.16);
    if (item.station) {
      m.box('#1c5779', -1.94, 1.02, 2.96, 1.84, 2.04, 0.69);
      m.sign('驿 站', -1.94, 2, 3.35, 1.94, 0.62, '#124869');
      for (let i = 0; i < 6; i++)
        parcel(m, -2.43 + (i % 3) * 0.48, 0.42 + Math.floor(i / 3) * 0.6, 3.34, 0.45);
      m.bulb(-1.94, 2.45, 2.99, 0.29);
    }
    for (let i = 0; i < Math.min(3, item.stalls); i++) {
      const x = (i - 1) * 2.12;
      m.box(wood, x, 0.54, 2.82, 1.88, 1.06, 0.91);
      for (const side of [-1, 1]) m.box(wood, x + 0.86 * side, 1.63, 2.56, 0.09, 1.3, 0.09);
      awning(m, x, 2.29, 2.37, 2.04, [red, fir, gold][i]!, 7);
      for (let k = -2; k < 3; k++)
        m.part('ball', k % 2 ? red : gold, x + k * 0.32, 1.18, 2.86, 0.37, 0.34, 0.36);
    }
    if (item.fair) {
      m.pool(0, 3, 8, 4, 0.84, 0.23, '#ff9d43');
      // Flags visualize the market forecast, never inject invented visitors.
      for (const side of [-1, 1]) {
        m.part('post', wood, side * 3.34, 1.98, 2.54, 0.1, 3.96, 0.1);
        for (let i = 0; i < Math.min(6, Math.ceil(Math.log2(item.visitors + 1))); i++) {
          m.box(i % 2 ? gold : red, side * 3.06, 3.8 - i * 0.36, 2.54, 0.62, 0.24, 0.1);
        }
      }
    }
    if (item.activity) {
      const kind = item.activity.kind;
      const trim =
        kind === 'mourning' ? slate : kind === 'banquet' ? red : kind === 'cards' ? fir : '#763b81';
      for (const side of [-1, 1]) {
        m.part('post', trim, side * 2, 1.72, 3.05, 0.2, 3.42, 0.2);
        m.part('ball', kind === 'mourning' ? cream : trim, side * 2, 3.59, 3.05, 0.84, 0.91, 0.84);
        m.bulb(side * 2, 3.13, 3.05, 0.16);
      }
      m.box(trim, 0, 3.28, 3.05, 4.28, 0.24, 0.28);
      m.sign(item.activity.title, 0, 3.39, 3.19, 3, 0.7, trim);
      for (let i = -3; i < 4; i++)
        m.bulb(i * 0.43, 2.55 + 0.04 * i * i, 3.11, 0.17, kind === 'mourning' ? cream : '#ffb653');
      if (kind === 'cards') {
        m.box(fir, 0, 0.85, 3, 1.53, 0.14, 0.94);
        for (let i = 0; i < 5; i++) m.box(cream, 0.18 * i - 0.36, 1, 3, 0.15, 0.19, 0.11);
      }
      m.pool(0, 3, 6, 4, 0.54, 0.2, trim);
    }
    for (let i = 0; i < item.count; i++) {
      const x = ((i % 5) - 2) * 1.01 + 0.27 * Math.floor(i / 5),
        z = 3.76 - Math.floor(i / 5) * 0.52;
      const color = [red, fir, gold, '#4383bd'][i % 4]!;
      m.part('taper', color, x, 0.47, z, 0.43, 0.8, 0.44);
      m.part('ball', cream, x, 1, z, 0.36, 0.36, 0.36);
      m.part('ball', color, x, 1.17, z, 0.42, 0.22, 0.42);
      if (item.activity?.kind === 'dance' && i < item.activity.people.length)
        for (const side of [-1, 1])
          m.box(color, x + side * 0.32, 0.84, z, 0.48, 0.12, 0.12, side * 0.5);
    }
  }
  m.build();
  m.lights.mount(m.group);
  return m;
}

export function parcelRoutes(
  ctx: CanvasRenderingContext2D,
  project: (p: Point, h: number) => Point2,
  plots: Plot[],
  frame: TownAtlas,
  at: number,
) {
  for (const route of frame.onlineTrade?.dispatches ?? []) {
    const from = plots.find((p) => p.site.locationId === route.from),
      to = plots.find((p) => p.site.locationId === route.to);
    if (!from || !to) continue;
    const a = project(from, 1),
      b = project(to, 1);
    const t = Math.max(
      0,
      Math.min(1, (at - route.startedAt) / Math.max(1, route.arrivesAt - route.startedAt)),
    );
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.strokeStyle = '#e47626';
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.fillStyle = '#864016';
    ctx.font = 'bold 12px system-ui';
    ctx.fillText('派件 · 示意', a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - 6);
    ctx.restore();
  }
}
type Point2 = { x: number; y: number };
