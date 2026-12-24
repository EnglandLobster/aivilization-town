/**
 * The block Ⅰ clauses of a town's `civ` part (W5 Wave 0, RFC W5 §6 S2): federation membership, the
 * trunk lines that touch this town, and inter-town trade. Block Ⅰ owns this file after Wave 0 and
 * only appends optional fields.
 *
 * Every number is data (D12): distance, speed, departures, daily capacity, freight per kg·km, fares
 * and the message and gazette latencies. Division of labour grows from them; code presets nothing.
 */

export const CIVILIZATION_FEDERATION_VERSION = 'civilization-federation-v1' as const;
export const INTER_TOWN_TRADE_TERMS_VERSION = 'inter-town-trade-v1' as const;
export const INTER_TOWN_TRADE_TERMS_VERSION_V2 = 'inter-town-trade-v2' as const;

/** One symmetric trunk line between two member towns (an outside carrier runs it). */
export type InterTownRouteTerms = {
  readonly routeId: string;
  /** The two towns, in ascending order. */
  readonly towns: readonly [string, string];
  readonly distanceKm: number;
  readonly freight: {
    /** Minutes after midnight, ascending. */
    readonly departures: readonly number[];
    readonly speedKmPerHour: number;
    readonly dailyCapacityKg: number;
    /** Cents per kg·km (the county v2 port rate). */
    readonly feePerKgKm: number;
  };
  readonly passenger: {
    readonly departures: readonly number[];
    readonly speedKmPerHour: number;
    /** Cents per km. */
    readonly farePerKm: number;
  };
  readonly messageLatencyMs: number;
  readonly gazetteLatencyMs: number;
};

/** `civ.trade.federation`: this town's membership. */
export type CivFederationTerms = {
  readonly version: typeof CIVILIZATION_FEDERATION_VERSION;
  readonly civilizationId: string;
  readonly townId: string;
  /** What people call each town there is, by its id. */
  readonly townNames: Readonly<Record<string, string>>;
  /** The id prefix of everything this town founds (`qs:`), disjoint across members (CF3). */
  readonly namespacePrefix: string;
  readonly epochMs: number;
  readonly dayLengthMs: number;
  readonly startsAt: number;
  readonly passengerStationId: string;
  readonly freightStationId: string;
  /** Exactly the civilization's lines that touch this town (CF5). */
  readonly routes: readonly InterTownRouteTerms[];
  /** Total active member towns in the civilization (optional; defaults to single-town/legacy). */
  readonly townCount?: number;
  /** Optional spatial position (km) of the town in the regional highway corridor network. */
  readonly coordinatesKm?: { readonly xKm: number; readonly yKm: number };
  /** Optional physical highway distance (km) to the outside port. */
  readonly borderDistanceKm?: number;
};

/** `civ.trade.trade`: inter-town trade is open in this town. */
export type InterTownTradeClause = {
  readonly version:
    | typeof INTER_TOWN_TRADE_TERMS_VERSION
    | typeof INTER_TOWN_TRADE_TERMS_VERSION_V2;
  /**
   * Block Ⅰ (optional): unit weights for goods the town's port table does not list, so they can be
   * freighted. A good the port lists always weighs what the port says (CF4).
   */
  readonly unitWeightsKg?: Readonly<Record<string, number>>;
};

export type InterTownTradeTerms = {
  readonly federation?: CivFederationTerms;
  readonly trade?: InterTownTradeClause;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.trim() === value;
const isPositive = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;
const isDepartures = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (minute, index) =>
      Number.isSafeInteger(minute) &&
      (minute as number) >= 0 &&
      (minute as number) < 1440 &&
      (index === 0 || (minute as number) > (value[index - 1] as number)),
  );

/** Throws `invalid-inter-town-route:<detail>`. */
export function assertInterTownRoute(route: InterTownRouteTerms): void {
  if (!isRecord(route) || !isName(route.routeId)) throw new Error('invalid-inter-town-route:id');
  const [left, right] = Array.isArray(route.towns) ? route.towns : [];
  if (route.towns.length !== 2 || !isName(left) || !isName(right) || !(left < right))
    throw new Error(`invalid-inter-town-route:towns:${route.routeId}`);
  if (!isPositive(route.distanceKm))
    throw new Error(`invalid-inter-town-route:distance:${route.routeId}`);
  const { freight, passenger } = route;
  if (
    !isRecord(freight) ||
    !isDepartures(freight.departures) ||
    !isPositive(freight.speedKmPerHour) ||
    !isPositive(freight.dailyCapacityKg) ||
    !isPositive(freight.feePerKgKm)
  )
    throw new Error(`invalid-inter-town-route:freight:${route.routeId}`);
  if (
    !isRecord(passenger) ||
    !isDepartures(passenger.departures) ||
    !isPositive(passenger.speedKmPerHour) ||
    !isPositive(passenger.farePerKm)
  )
    throw new Error(`invalid-inter-town-route:passenger:${route.routeId}`);
  for (const field of ['messageLatencyMs', 'gazetteLatencyMs'] as const)
    if (!Number.isSafeInteger(route[field]) || route[field] <= 0)
      throw new Error(`invalid-inter-town-route:${field}:${route.routeId}`);
}

/** Throws `invalid-inter-town-trade-terms:<detail>`. */
export function assertInterTownTradeTerms(terms: InterTownTradeTerms): void {
  if (!isRecord(terms)) throw new Error('invalid-inter-town-trade-terms:shape');
  const federation = terms.federation;
  if (federation !== undefined) {
    if (
      typeof federation !== 'object' ||
      federation === null ||
      federation.version !== CIVILIZATION_FEDERATION_VERSION
    )
      throw new Error('invalid-inter-town-trade-terms:federation:version');
    for (const field of [
      'civilizationId',
      'townId',
      'namespacePrefix',
      'passengerStationId',
      'freightStationId',
    ] as const)
      if (!isName(federation[field]))
        throw new Error(`invalid-inter-town-trade-terms:federation:${field}`);
    for (const field of ['epochMs', 'dayLengthMs'] as const)
      if (!Number.isSafeInteger(federation[field]) || federation[field] <= 0)
        throw new Error(`invalid-inter-town-trade-terms:federation:${field}`);
    if (!Number.isSafeInteger(federation.startsAt) || federation.startsAt < 0)
      throw new Error('invalid-inter-town-trade-terms:federation:startsAt');
    if (!isRecord(federation.townNames) || !isName(federation.townNames[federation.townId]))
      throw new Error('invalid-inter-town-trade-terms:federation:townNames');
    const routes: readonly InterTownRouteTerms[] = federation.routes;
    if (!Array.isArray(routes)) throw new Error('invalid-inter-town-trade-terms:federation:routes');
    for (const route of federation.routes) {
      assertInterTownRoute(route);
      if (!route.towns.includes(federation.townId))
        throw new Error(`invalid-inter-town-trade-terms:federation:foreign-route:${route.routeId}`);
      for (const townId of route.towns)
        if (!isName(federation.townNames[townId]))
          throw new Error(`invalid-inter-town-trade-terms:federation:townNames:${townId}`);
    }
  }
  if (terms.trade !== undefined) {
    if (
      !isRecord(terms.trade) ||
      (terms.trade.version !== INTER_TOWN_TRADE_TERMS_VERSION &&
        terms.trade.version !== INTER_TOWN_TRADE_TERMS_VERSION_V2)
    )
      throw new Error('invalid-inter-town-trade-terms:trade:version');
    const weights: unknown = terms.trade.unitWeightsKg;
    if (
      weights !== undefined &&
      (!isRecord(weights) ||
        Object.entries(weights).some(([good, kg]) => !isName(good) || !isPositive(kg)))
    )
      throw new Error('invalid-inter-town-trade-terms:trade:unitWeightsKg');
    if (federation === undefined)
      throw new Error('invalid-inter-town-trade-terms:trade:federation-required');
  }
}
