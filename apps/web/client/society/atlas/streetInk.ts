import type { AtlasParty, TownAtlas } from '@aivilization/observability';
import type { Plot, Point } from './layout';
import { rectangle } from './roads';
import { movedToday, type StreetLayer } from './street';

type Project = (p: Point, y: number) => { x: number; y: number };
const colors = { town: '#0f8a7e', neighbour: '#d9771b', outside: '#7b4bc4' };

/** The map spot of a party: a home or shop address; offstage parties sit on the town's edge. */
export function anchorOf(
  party: AtlasParty,
  data: TownAtlas,
  plotAt: (location: string) => Plot | undefined,
): Point | undefined {
  const named = (pattern: RegExp) =>
    data.sites.find((s) => s.locationId && pattern.test(s.locationId))?.locationId;
  switch (party.kind) {
    case 'resident':
    case 'firm':
    case 'migrant':
      return party.location ? plotAt(party.location) : undefined;
    case 'public': {
      const office = named(/county-office|town-hall|office/);
      return office ? plotAt(office) : undefined;
    }
    case 'bank': {
      const bank = named(/bank/);
      return bank ? plotAt(bank) : undefined;
    }
    case 'neighbour': {
      const station = named(/passenger-station|freight-station|station/);
      if (station) return plotAt(station);
      break;
    }
    case 'outside':
      break;
    default:
      return undefined;
  }
  // The county gate or the map's west edge stands for everything outside the town.
  const gate = named(/county-gate|gate/);
  if (gate) return plotAt(gate);
  const bounds = data.map?.bounds;
  return bounds ? rectangle({ x: 0, y: bounds.heightM / 2, widthM: 1, heightM: 1 }) : undefined;
}

function badge(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  fill: string,
  used: { x: number; y: number; w: number }[],
) {
  ctx.font = '700 12px system-ui, sans-serif';
  const w = ctx.measureText(text).width + 16;
  if (used.some((u) => Math.abs(u.y - y) < 22 && Math.abs(u.x - x) < (w + u.w) / 2 + 2)) return;
  used.push({ x, y, w });
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - 10, w, 20, 6);
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.stroke();
  ctx.fillStyle = 'white';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}

/** Draws only the open street layer. Every number is a count or a sum of committed records. */
export function streetInk(
  ctx: CanvasRenderingContext2D,
  project: Project,
  data: TownAtlas,
  plots: readonly Plot[],
  layer: StreetLayer,
  scale: number,
  height: (id: string) => number,
) {
  const street = data.street?.layer === layer ? data.street : undefined;
  if (!street) return;
  const plotAt = (location: string) =>
    plots.find((p) => p.site.locationId === location && !p.site.id.startsWith('firm:'));
  const used: { x: number; y: number; w: number }[] = [];
  const top = (p: Plot) => project(p, height(p.site.id) + 1.2);
  ctx.save();
  if (layer === 'homes') {
    const homes = new Set<string>();
    for (const home of street.homes ?? []) {
      const plot = plotAt(home.location);
      if (!plot) continue;
      homes.add(home.location);
      const fresh = home.occupants.filter((o) => movedToday(o, street.day)).length;
      const movedIn = home.occupants.some((o) => o.since);
      const { x, y } = top(plot);
      badge(
        ctx,
        x,
        y,
        home.occupants.length + ' 人' + (fresh ? ' · 今搬入 ' + fresh : ''),
        fresh ? '#c46a12' : movedIn ? '#1d7f74' : '#35546aee',
        used,
      );
    }
    for (const plot of plots) {
      const s = plot.site;
      if (
        !s.locationId ||
        homes.has(s.locationId) ||
        !s.building?.parcel ||
        s.building.status !== 'completed' ||
        !(s.kind === 'residence' || s.building.uses?.includes('residential'))
      )
        continue;
      const { x, y } = top(plot);
      badge(ctx, x, y, '未见搬入', '#7b8794', used);
    }
  } else if (layer === 'shops') {
    const trades = new Map((street.trades ?? []).map((t) => [t.location, t]));
    for (const plot of plots) {
      const s = plot.site;
      if (!s.locationId) continue;
      const shop =
        s.firms.length > 0 ||
        data.sites.some((f) => f.id.startsWith('firm:') && f.locationId === s.locationId) ||
        trades.has(s.locationId);
      if (!shop) continue;
      const f = s.footfall?.today;
      const t = trades.get(s.locationId);
      if (!f && !t) continue;
      const { x, y } = top(plot);
      badge(
        ctx,
        x,
        y,
        '过 ' + (f?.passers ?? '—') + ' · 进 ' + (f?.visitors ?? '—') + ' · 成 ' + (t?.orders ?? 0),
        t?.orders ? '#a1432a' : f?.visitors ? '#6d5a2b' : '#4c5a66',
        used,
      );
    }
  } else {
    // Sum party flows onto address pairs; a household's members share one front door.
    const lanes = new Map<
      string,
      { a: Point; b: Point; amount: number; scope: keyof typeof colors }
    >();
    const offstage = new Map<string, Point>();
    for (const f of street.flows ?? []) {
      const a = anchorOf(f.from, data, plotAt),
        b = anchorOf(f.to, data, plotAt);
      for (const [party, spot] of [
        [f.from, a],
        [f.to, b],
      ] as const)
        if (spot && (party.kind === 'outside' || party.kind === 'neighbour'))
          offstage.set(party.kind === 'outside' ? '县外' : '邻镇 · 车站', spot);
      if (!a || !b || (a.x === b.x && a.z === b.z)) continue;
      const key = [a.x, a.z, b.x, b.z, f.scope].join();
      const lane = lanes.get(key) ?? { a, b, amount: 0, scope: f.scope };
      lane.amount += f.amount;
      lanes.set(key, lane);
    }
    const ranked = [...lanes.values()].sort((p, q) => q.amount - p.amount).slice(0, 28);
    const max = Math.max(1, ...ranked.map((l) => l.amount));
    for (const lane of ranked.reverse()) {
      const a = project(lane.a, 0.4),
        b = project(lane.b, 0.4);
      const mx = (a.x + b.x) / 2,
        my = (a.y + b.y) / 2 - Math.min(140, Math.hypot(b.x - a.x, b.y - a.y) * 0.28);
      const w = 1.5 + 9 * Math.sqrt(lane.amount / max);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(12,30,44,.45)';
      ctx.lineWidth = w + 3;
      ctx.stroke();
      ctx.strokeStyle = colors[lane.scope];
      ctx.lineWidth = w;
      ctx.stroke();
      // An arrowhead at the receiving end shows the direction of the money.
      const angle = Math.atan2(b.y - my, b.x - mx);
      const size = 6 + w;
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - size * Math.cos(angle - 0.45), b.y - size * Math.sin(angle - 0.45));
      ctx.lineTo(b.x - size * Math.cos(angle + 0.45), b.y - size * Math.sin(angle + 0.45));
      ctx.closePath();
      ctx.fillStyle = colors[lane.scope];
      ctx.fill();
    }
    for (const [name, spot] of offstage) {
      const { x, y } = project(spot, 3);
      badge(ctx, x, y - 16, name, name === '县外' ? colors.outside : colors.neighbour, used);
    }
    if (scale > 1.4)
      for (const lane of ranked.slice(-4)) {
        const a = project(lane.a, 0.4),
          b = project(lane.b, 0.4);
        badge(
          ctx,
          (a.x + b.x) / 2,
          (a.y + b.y) / 2 - Math.min(70, Math.hypot(b.x - a.x, b.y - a.y) * 0.14),
          (lane.amount / 100).toFixed(0) + ' 元',
          colors[lane.scope],
          used,
        );
      }
  }
  ctx.restore();
}
