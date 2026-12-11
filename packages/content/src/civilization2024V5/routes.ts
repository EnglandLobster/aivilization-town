/**
 * The civ-v5 trunk lines (W5 Wave 0, RFC W5 §9): three symmetric lines run by an outside carrier.
 * Data only. Freight costs the county v2 port rate per kg·km; the shortest latency of any envelope
 * (Qingshui–Dongdu passenger, 45 km at 40 km/h = 1.125 h) clears the 1 h epoch (CF1).
 */
import type { InterTownRouteTerms } from '@aivilization/world';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const line = (
  routeId: string,
  towns: readonly [string, string],
  distanceKm: number,
): InterTownRouteTerms => ({
  routeId,
  towns,
  distanceKm,
  freight: {
    departures: [8 * 60, 14 * 60],
    speedKmPerHour: 40,
    dailyCapacityKg: 20_000,
    feePerKgKm: 0.0012,
  },
  passenger: {
    departures: [7 * 60 + 30, 12 * 60 + 30, 17 * 60 + 30],
    speedKmPerHour: 40,
    farePerKm: 0.4,
  },
  messageLatencyMs: HOUR_MS,
  gazetteLatencyMs: DAY_MS,
});

/** Town ids in each line ascending: `beiling` < `dongdu` < `qingshui`. */
export const CIV_V5_ROUTES: readonly InterTownRouteTerms[] = [
  line('qingshui-dongdu', ['dongdu', 'qingshui'], 45),
  line('dongdu-beiling', ['beiling', 'dongdu'], 60),
  line('qingshui-beiling', ['beiling', 'qingshui'], 90),
];

/** The lines that touch one town, in table order (what its definition embeds, CF5). */
export function civV5RoutesOf(townId: string): readonly InterTownRouteTerms[] {
  return CIV_V5_ROUTES.filter((route) => route.towns.includes(townId));
}
