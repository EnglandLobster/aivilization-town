/**
 * How one gets about in the town and what ordinary people go out for. Data only; the rules are
 * `packages/traffic`.
 *
 * Streets, lots and houses are one to one, and the few hundred people of the town stand for a town
 * some six times as wide: crossing it takes as long as there, a quarter of an hour from one part to
 * another. So everybody goes at a sixth of their pace, all in the same proportion.
 */
import type { TrafficTerms } from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { townEndowment } from './endowments';
import { geographyOf, type TownId } from './townMap';
import type { Landform } from './townMap/landforms';

const SCALE = 6;
const pace = (kmPerHour: number) => Math.round((kmPerHour / 3.6 / SCALE) * 1000) / 1000;
/** The larger the town, the more often a bus runs when it opens. */
const HEADWAY_MINUTES: Readonly<Record<Landform, number>> = { plain: 20, bend: 30, valley: 60 };
export const busHeadwayOf = ({ endowment }: Pick<TownId, 'endowment'>): number =>
  HEADWAY_MINUTES[townEndowment(endowment).land.form];

/** Who goes out when: a county town goes home at noon, and is up early. Reasoned, not measured. */
const OUTINGS: TrafficTerms['outings'] = [
  // Away all day, or home between a morning and an afternoon; 1.3 of a household have work.
  {
    purpose: 'work',
    to: 'work',
    perHousehold: 0.55,
    byHour: { 6: 0.2, 7: 0.5, 8: 0.3 },
    staysHours: 10,
  },
  { purpose: 'work', to: 'work', perHousehold: 0.65, byHour: { 7: 0.6, 8: 0.4 }, staysHours: 4 },
  { purpose: 'work', to: 'work', perHousehold: 0.65, byHour: { 13: 0.6, 14: 0.4 }, staysHours: 4 },
  { purpose: 'work', to: 'work', perHousehold: 0.1, byHour: { 16: 0.5, 17: 0.5 }, staysHours: 5 },
  { purpose: 'school', to: 'school', perHousehold: 0.35, byHour: { 7: 1 }, staysHours: 4 },
  { purpose: 'school', to: 'school', perHousehold: 0.35, byHour: { 13: 1 }, staysHours: 3 },
  {
    purpose: 'market',
    to: 'market',
    perHousehold: 0.45,
    onMarketDay: 1.1,
    byHour: { 6: 0.2, 7: 0.25, 8: 0.25, 9: 0.2, 10: 0.1 },
    staysHours: 1,
  },
  {
    purpose: 'shopping',
    to: 'shops',
    perHousehold: 0.7,
    byHour: { 8: 0.15, 9: 0.2, 10: 0.2, 15: 0.15, 16: 0.15, 17: 0.15 },
    staysHours: 1,
  },
  {
    purpose: 'meal',
    to: 'shops',
    perHousehold: 0.17,
    byHour: { 11: 0.4, 17: 0.3, 18: 0.3 },
    staysHours: 1,
  },
  {
    purpose: 'visit',
    to: 'homes',
    perHousehold: 0.25,
    byHour: { 14: 0.3, 18: 0.3, 19: 0.4 },
    staysHours: 2,
  },
];

export function townTraffic(town: TownId): TrafficTerms {
  const { sites } = geographyOf(town);
  const by = (place: string) => sites.get(place)!.street;
  const timetable = {
    headwayMinutes: busHeadwayOf(town),
    firstMinute: 6 * 60,
    lastMinute: 21 * 60,
  };
  return deepFreeze({
    version: 'traffic-v1',
    pace: { walk: pace(4.3), ebike: pace(16), car: pace(20), bus: pace(12.6), lorry: pace(13) },
    setOff: { ebike: 60, car: 240 },
    carCentsPerKm: 60,
    // Some 18 元 an hour is what work of no particular trade pays here.
    secondsPerYuan: 200,
    clear: { street: 0.6, bridge: 0.45, stalls: 0.3 },
    room: { walk: 1, ebike: 2.5, car: 12, bus: 20, lorry: 20 },
    lines: [
      {
        lineId: 'line-centre-west',
        name: `1路 集市—${by('county-school')}—学校`,
        stops: ['county-market', 'county-school'],
        seats: 18,
        fareCents: 100,
        ...timetable,
      },
      {
        lineId: 'line-centre-east',
        name: `2路 集市—${by('county-gate')}—镇口`,
        stops: ['county-market', 'county-gate'],
        seats: 24,
        fareCents: 200,
        ...timetable,
      },
    ],
    // Power, wear and the driver's few minutes of a small electric bus on a kilometre or two.
    runCents: 300,
    outings: OUTINGS,
    bikes: 0.42,
    cars: 0.14,
    // A town's market day brings in several people for each household of the town: here, fewer.
    fair: {
      comersPerHousehold: 1.5,
      byHour: { 6: 0.12, 7: 0.26, 8: 0.28, 9: 0.2, 10: 0.14 },
      staysHours: 2,
      stallsWithinM: 70,
    },
    restock: { everyDays: 2, hours: [5, 6, 9, 14] },
    otherWork: {
      'county-gate': 0.5,
      'county-farm': 0.25,
      'county-office': 0.12,
      'county-school': 0.08,
      'county-clinic': 0.05,
    },
    siteHands: 4,
    gate: 'county-gate',
    market: 'county-market',
    school: 'county-school',
    clinic: 'county-clinic',
  } satisfies TrafficTerms);
}
