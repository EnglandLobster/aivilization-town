import type { AtlasTrip, TownAtlas } from '@aivilization/observability';
import type { Ways } from './city/residents';
import type { Line, P } from './city/shape';
import { placeName } from './labels';

export type BusLine = { readonly name: string; readonly path: Line | undefined };
/** A piece of street in the hour of the frame, and the pace on wheels in thousandths. */
export type SlowStreet = {
  readonly points: readonly P[];
  readonly people: number;
  readonly vehicles: number;
  readonly wheels: number;
};

/** The way each bus line takes, from a run on the list; at night from the stops it has. */
export function busLines(data: TownAtlas, ways: Ways): BusLine[] {
  return ways.lines.map(({ lineId, name }) => {
    const run = data.traffic?.trips.find(({ who, of }) => who === 'bus' && of === lineId);
    const legs = run === undefined ? [] : ways.way(run.legs);
    return { name, path: legs[0]?.line };
  });
}
export const slowStreets = (data: TownAtlas, ways: Ways): SlowStreet[] =>
  (data.traffic?.roads ?? []).flatMap(([a, b, people, vehicles, , wheels]) => {
    const [p, q] = [ways.nodeAt(a), ways.nodeAt(b)];
    return p && q ? [{ points: [p, q], people, vehicles, wheels }] : [];
  });

const WHO = {
  household: '普通住户',
  villager: '四乡来的人',
  visitor: '外来的客人',
  builder: '工地上的工人',
  shop: '普通店的货车',
  firm: '居民店里的货车',
  courier: '送货的居民',
  bus: '班车',
} as const;
const WHY = {
  work: '去上班',
  school: '去上学',
  shopping: '去买东西',
  market: '去赶集',
  meal: '去吃饭',
  visit: '去串门',
  care: '去看病',
  errand: '去办事',
  home: '回去',
  away: '出镇',
  delivery: '送货',
  empty: '送完货空车回去',
  service: '按时刻表跑线路',
} as const;
export const purposeText = (purpose: AtlasTrip['purpose']): string => WHY[purpose];
const HOW = { walk: '走路', ebike: '骑电动车', car: '开车', bus: '坐班车', lorry: '货车' } as const;

/** Whoever is on the list of the hour, in words: who, from where, to where, and why. */
export function tripStory(
  data: TownAtlas,
  { who, purpose, n, from, to, legs, of, goods, aboard }: AtlasTrip,
  name: (id: string) => string,
): { readonly title: string; readonly text: string } {
  const end = ({ place, street }: AtlasTrip['from']) =>
    place !== undefined ? placeName(data, place) : (street ?? '路口');
  const main = legs.find(({ mode }) => mode !== 'walk' && mode !== 'wait')?.mode ?? 'walk';
  const firm = data.sites.flatMap(({ firms }) => firms).find(({ id }) => id === of)?.name;
  const line = data.map?.transitLines.find(({ lineId }) => lineId === of)?.name;
  const title =
    who === 'bus'
      ? (line ?? WHO.bus)
      : who === 'courier'
        ? name(of ?? '')
        : who === 'firm'
          ? firm === undefined
            ? WHO.firm
            : `${firm}的货车`
          : who === 'builder' && main === 'lorry'
            ? '工地的料车'
            : who === 'household' && n > 1
              ? `${WHO.household}（前后 ${n} 人）`
              : WHO[who];
  const minutes = Math.max(1, Math.round(legs.reduce((sum, leg) => sum + leg.seconds, 0) / 60));
  const what = goods === undefined ? '' : `，车上是${goods}`;
  const riders = who !== 'bus' ? '' : aboard ? `，车上 ${aboard} 人` : '，车上没人';
  return {
    title,
    text: `从${end(from)}来，到${end(to)}去，${purpose === 'market' && !data.marketDay?.isMarketDay ? '去买菜' : WHY[purpose]}${what}${riders}。${
      main === 'wait' ? '走路' : HOW[main]
    }，路上约 ${minutes} 分钟。`,
  };
}
