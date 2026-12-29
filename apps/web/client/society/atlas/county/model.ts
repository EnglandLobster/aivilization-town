import type {
  CountyAtlas,
  CountyTown,
  CountyVisit,
  TownAtlas,
  TownReading,
  AtlasFrames,
} from '@aivilization/observability';
import { formatAmount } from '../../logic/format';

export type Arrival = CountyAtlas['arrivals'][number];
export type Member = {
  county: CountyAtlas;
  town: CountyTown;
  /** The timelines read, by town. */
  cache: Map<string, AtlasFrames>;
  /** How far the town's records are read. */
  reading: TownReading | undefined;
  focus?: Focus;
  /** To another town's page, at a moment of it and with somebody in view. */
  travel: (to: string, focus: Focus) => void;
};
/** What a town is opened at. */
export type Focus = {
  readonly commit: number;
  readonly resident?: string;
  /** The story it was come by, and where from. */
  readonly thread?: string;
  readonly from?: { readonly town: string; readonly focus: Focus };
};
export const towns = new Map([
  ['lingkou', { name: '岭口', role: '资源镇', x: 194, y: 254 }],
  ['hewan', { name: '河湾', role: '加工镇', x: 744, y: 185 }],
  ['chengguan', { name: '城关', role: '县城', x: 592, y: 555 }],
]);
export const nameOf = (id: string) => towns.get(id)?.name ?? id;

export function parseCounty(document: unknown): CountyAtlas {
  const data = document as CountyAtlas;
  const invalid = (e: { from: string; to: string }) =>
    !towns.has(e?.from) || !towns.has(e?.to) || e.from === e.to;
  if (
    data?.schema !== 'county-atlas-v1' ||
    !Array.isArray(data.towns) ||
    data.towns.length !== towns.size ||
    ![...towns.keys()].every((id) =>
      data.towns.some(
        (t: CountyTown) =>
          t?.id === id &&
          Number.isSafeInteger(t.commit) &&
          Number.isSafeInteger(t.present) &&
          Array.isArray(t.issues) &&
          Array.isArray(t.gazettes),
      ),
    ) ||
    !Array.isArray(data.roads) ||
    !Array.isArray(data.arrivals) ||
    data.roads.some(invalid) ||
    data.arrivals.some(invalid)
  )
    throw Error('没有找到完整的三镇地图。');
  return data;
}

// A county mean is descriptive, not a new price basket. Never silently drop a missing town.
export function comparison(data: CountyAtlas) {
  const first = data.towns[0]!;
  const gazette = [...first.gazettes]
    .reverse()
    .find((g) => data.towns.every((t) => t.gazettes.some((v) => v.at === g.at)));
  const period = [...first.issues]
    .reverse()
    .find((i) =>
      data.towns.every((t) =>
        t.issues.some(
          (v) => v.periodEndAt === i.periodEndAt && v.periodStartAt === i.periodStartAt,
        ),
      ),
    );
  const rows = data.towns.map((t) => {
    const issue = t.issues.find(
      (i) => i.periodEndAt === period?.periodEndAt && i.periodStartAt === period?.periodStartAt,
    );
    return {
      id: t.id,
      population: t.present,
      guests: t.guests,
      settled: t.settled,
      money: issue?.monetary.m2Cents,
      cpi: issue?.activity.cpiIndex,
      ppi: issue?.activity.ppiIndex,
      unemployed: issue?.livelihood.unemployedCount,
      workers: issue?.livelihood.workingAgeCount,
    };
  });
  function sum(key: Exclude<keyof (typeof rows)[number], 'id'>) {
    return rows.reduce((s, row) => s + (row[key] ?? NaN), 0);
  }
  return {
    gazette,
    period,
    rows: [
      ...rows,
      {
        id: '合计',
        population: sum('population'),
        guests: sum('guests'),
        settled: sum('settled'),
        money: sum('money'),
        cpi: sum('cpi') / rows.length,
        ppi: sum('ppi') / rows.length,
        unemployed: sum('unemployed'),
        workers: sum('workers'),
      },
    ],
  };
}

/** A stay and its return keep the home town; a settlement changes it. Never merged. */
export function flowTotals(events: readonly Arrival[]) {
  const totals = new Map<
    string,
    { from: string; to: string; cents: number; people: number; settlers: number }
  >();
  for (const e of events) {
    const key = e.from + '>' + e.to;
    const row = totals.get(key) ?? { from: e.from, to: e.to, cents: 0, people: 0, settlers: 0 };
    if (e.kind === 'goods') row.cents += e.cents;
    else if (e.kind === 'settle') row.settlers++;
    else row.people++;
    totals.set(key, row);
  }
  return [...totals.values()];
}

export function story(e: Arrival) {
  const a = nameOf(e.from),
    b = nameOf(e.to);
  if (e.kind === 'goods') {
    const firm = (town: string, who: string) => (who.startsWith(town) ? who : town + '的' + who);
    return (
      firm(b, e.buyer) +
      '从' +
      firm(a, e.seller) +
      '买入' +
      e.commodity +
      ' × ' +
      e.quantity +
      '，货款 ' +
      formatAmount(e.cents) +
      ' 元，运费 ' +
      formatAmount(e.freight) +
      ' 元。'
    );
  }
  if (e.kind === 'return')
    return e.name + '从' + a + (e.worked ? '打工回来，已抵达' : '返回') + b + '。';
  return (
    e.name +
    (e.kind === 'settle' ? '从' + a + '搬到了' + b : '离开' + a + '，到' + b + '暂住') +
    '。'
  );
}

export function through(member: Member, frame: Pick<TownAtlas, 'at' | 'commit'>) {
  return member.county.arrivals.filter((e) =>
    e.to === member.town.id ? e.commit <= frame.commit : e.at < frame.at,
  );
}
export function itinerary(
  member: Member,
  frame: Pick<TownAtlas, 'at' | 'commit'>,
  resident: string,
) {
  const visits = through(member, frame).filter(
    (e): e is CountyVisit => e.kind !== 'goods' && e.resident === resident,
  );
  return visits.length ? [visits[0]!.from, ...visits.map((v) => v.to)] : [member.town.id];
}

/** 「读到第 3 天，43%」 */
export function readingText({ at, read, total }: TownReading): string {
  return `读到第 ${Math.floor(at / 86_400_000) + 1} 天，${total === 0 ? 0 : Math.floor((100 * read) / total)}%`;
}
