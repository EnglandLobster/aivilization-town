import type { AtlasMap } from './townAtlas';

/**
 * How people in town would name a lot: the block it is in, the end or side of the block it lies
 * on, and what the land is for (「老巷东头的宅基地」). A parcel id is a key, never text.
 */
export type ParcelLabel = {
  /** Block and position: 「老巷东头」. */
  readonly where: string;
  /** Only when the same block side holds several lots of one use: 「第二块」. */
  readonly nth: string;
  readonly use: string;
};

const parcelUse: Readonly<Record<string, string>> = {
  residential: '宅基地',
  residence: '宅基地',
  commercial: '商业用地',
  industrial: '工业用地',
  'mixed-use': '商住用地',
  mixed: '商住用地',
  production: '生产用地',
  commons: '公共用地',
  public: '公共用地',
  storage: '仓储用地',
};
const ordinals = ['第一块', '第二块', '第三块', '第四块', '第五块', '第六块', '第七块', '第八块'];

type Parcel = AtlasMap['parcels'][number];
const cache = new WeakMap<AtlasMap, ReadonlyMap<string, ParcelLabel>>();

function labelsOf(map: AtlasMap): ReadonlyMap<string, ParcelLabel> {
  const known = cache.get(map);
  if (known) return known;
  const blocks = new Map(map.blocks.map((b) => [b.blockId, b]));
  const byBlock = new Map<string, Parcel[]>();
  for (const p of map.parcels)
    byBlock.set(p.block ?? '', [...(byBlock.get(p.block ?? '') ?? []), p]);
  const labels = new Map<string, ParcelLabel>();
  const centre = (p: Parcel) => ({ x: p.x + p.widthM / 2, y: p.y + p.heightM / 2 });
  for (const [key, lots] of byBlock) {
    const block = blocks.get(key);
    const xs = lots.map((p) => centre(p).x),
      ys = lots.map((p) => centre(p).y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const end = block?.kind === 'street' || block?.kind === 'lane' ? '头' : '侧';
    // Map y grows southward. Name the axis along which the block's lots spread.
    const side = (p: Parcel) => {
      if (lots.length < 2) return '';
      const c = centre(p);
      const dx = x1 > x0 ? (c.x - (x0 + x1) / 2) / (x1 - x0) : 0;
      const dy = y1 > y0 ? (c.y - (y0 + y1) / 2) / (y1 - y0) : 0;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 0.2) return end === '头' ? '中段' : '中间';
      return Math.abs(dx) * (x1 - x0) >= Math.abs(dy) * (y1 - y0)
        ? (dx > 0 ? '东' : '西') + end
        : (dy > 0 ? '南' : '北') + end;
    };
    const drafts = lots.map((p) => ({
      p,
      where: (block?.name ?? (key || '镇上')) + side(p),
      use: parcelUse[p.use] ?? '地块',
    }));
    for (const d of drafts) {
      const peers = drafts
        .filter((o) => o.where === d.where && o.use === d.use)
        .sort((a, b) => a.p.x - b.p.x || a.p.y - b.p.y);
      const rank = peers.indexOf(d);
      const nth = peers.length < 2 ? '' : (ordinals[rank] ?? `第 ${rank + 1} 块`);
      labels.set(d.p.parcelId, { where: d.where, nth, use: d.use });
    }
  }
  cache.set(map, labels);
  return labels;
}

export function parcelLabel(map: AtlasMap | undefined, parcelId: string): ParcelLabel | undefined {
  return map ? labelsOf(map).get(parcelId.replace(/^parcel:/u, '')) : undefined;
}

/** 「老巷东头的宅基地」, or 「镇上的一块地」 when the map does not hold the lot. */
export function parcelName(map: AtlasMap | undefined, parcelId: string): string {
  const l = parcelLabel(map, parcelId);
  return l ? l.where + '的' + l.nth + l.use : '镇上的一块地';
}

/** What stands on a lot: 「老巷东头宅基地上的工地」. */
export function onParcel(map: AtlasMap | undefined, parcelId: string, what: string): string {
  const l = parcelLabel(map, parcelId);
  return l ? l.where + l.nth + l.use + '上的' + what : what;
}
