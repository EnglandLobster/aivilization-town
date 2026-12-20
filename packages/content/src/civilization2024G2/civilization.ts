/**
 * `civilization-2024-g2`: three 100-person generation-2 member towns linked by the same
 * federation and epoch machinery as W5, with trade v2 (landed price, freight and daily capacity
 * only) and the shared migration/gazette clauses. The preset is separate from the frozen
 * `civilization-2024-v5`; old towns and archives are untouched.
 */
import {
  CIVILIZATION_DEFINITION_VERSION,
  CIVILIZATION_FEDERATION_VERSION,
  compileRoadNetworkLinks,
  TOWN_ROAD_NETWORK_VERSION,
  townDefinitionDigest,
  type CivilizationDefinition,
  type CivFederationTerms,
  type InterTownRouteTerms,
  type TownDefinition,
} from '@aivilization/world';
import { deepFreeze } from '../deepFreeze';
import { countyTownG2DefinitionForOpening } from '../countyTown2024G2/definition';
import { buildG2OpeningTenancies } from '../countyTown2024G2/tenure';
import {
  CIV_G2_DAY_MS,
  CIV_G2_EPOCH_MS,
  CIV_G2_STARTS_AT,
  CIV_G2_TOWN_IDS,
  CIV_G2_TOWN_SIZE,
  CIV_G2_TOWNS,
  CIV_G2_X10_TOWNS,
  CIVILIZATION_2024_G2_ID,
  CIVILIZATION_2024_G2_V2_ID,
  CIVILIZATION_2024_G2_X10_ID,
  civG2Prefix,
  namespacedId,
  type CivG2CoreTownId,
  type CivG2TownId,
} from './namespace';
import { civG2TownOpening } from './opening';
import { applyCivG2PortEndowment } from './endowments';

export const CIV_G2_DEFAULT_SEED = 'civ-g2-default';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const route = (
  routeId: string,
  towns: readonly [string, string],
  distanceKm: number,
): InterTownRouteTerms => ({
  routeId,
  towns,
  distanceKm,
  freight: {
    // The v2 trade settles by landed price/freight/daily capacity without vehicle schedules;
    // the data keeps the schema's departure list for compatibility with the federation terms.
    departures: [0, 8 * 60, 14 * 60],
    speedKmPerHour: 40,
    dailyCapacityKg: 20_000,
    feePerKgKm: 0.12,
  },
  passenger: {
    departures: [7 * 60 + 30, 12 * 60 + 30, 17 * 60 + 30],
    speedKmPerHour: 40,
    farePerKm: 40,
  },
  messageLatencyMs: HOUR_MS,
  gazetteLatencyMs: DAY_MS,
});

/** Town ids ascending inside each route pair: chengguan < hewan < lingkou. */
export const CIV_G2_ROUTES: readonly InterTownRouteTerms[] = [
  route('lingkou-hewan', ['hewan', 'lingkou'], 45),
  route('hewan-chengguan', ['chengguan', 'hewan'], 50),
  route('lingkou-chengguan', ['chengguan', 'lingkou'], 90),
];

/**
 * The complete graph over the ten member towns: the three core lines keep their published terms,
 * and every added pair gets a unique route 45–134 km long (so CF1 latencies are at least an epoch).
 */
export const CIV_G2_X10_ROUTES: readonly InterTownRouteTerms[] = (() => {
  const existingRoute = (left: string, right: string): InterTownRouteTerms | undefined =>
    CIV_G2_ROUTES.find(
      (entry) =>
        (entry.towns[0] === left && entry.towns[1] === right) ||
        (entry.towns[0] === right && entry.towns[1] === left),
    );
  // The core lines come first, in their published order, so the shared prefix stays byte-stable.
  const routes: InterTownRouteTerms[] = [...CIV_G2_ROUTES];
  for (let leftIndex = 0; leftIndex < CIV_G2_X10_TOWNS.length; leftIndex += 1)
    for (let rightIndex = leftIndex + 1; rightIndex < CIV_G2_X10_TOWNS.length; rightIndex += 1) {
      const a = CIV_G2_X10_TOWNS[leftIndex]!.townId;
      const b = CIV_G2_X10_TOWNS[rightIndex]!.townId;
      if (existingRoute(a, b) !== undefined) continue;
      const [left, right] = a < b ? [a, b] : [b, a];
      const distanceKm = 45 + ((leftIndex * 7 + rightIndex * 13) % 90);
      routes.push(route(`${left}-${right}`, [left, right], distanceKm));
    }
  return routes;
})();

export function civG2RoutesOf(
  townId: string,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): readonly InterTownRouteTerms[] {
  const routes = civilizationId === CIVILIZATION_2024_G2_X10_ID ? CIV_G2_X10_ROUTES : CIV_G2_ROUTES;
  return routes.filter((entry) => entry.towns.includes(townId));
}

export function civG2FederationTerms(
  townId: CivG2TownId,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): CivFederationTerms {
  const prefix = civG2Prefix(townId);
  return {
    version: CIVILIZATION_FEDERATION_VERSION,
    civilizationId,
    townId,
    namespacePrefix: prefix,
    epochMs: CIV_G2_EPOCH_MS,
    dayLengthMs: CIV_G2_DAY_MS,
    startsAt: CIV_G2_STARTS_AT,
    passengerStationId: namespacedId(prefix, 'passenger-station'),
    freightStationId: namespacedId(prefix, 'freight-station'),
    routes: civG2RoutesOf(townId, civilizationId),
  };
}

export function civG2TownDefinitionId(
  townId: CivG2TownId,
  seed: string,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): string {
  const base = `${civilizationId}/${townId}`;
  return seed === CIV_G2_DEFAULT_SEED ? base : `${base}:n${CIV_G2_TOWN_SIZE}:${seed}`;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * Attach the two inter-town stations at the seat's gateway. The station IDs and coordinates come
 * from the town's own federation terms and its spatial map (the seat area's gateway, its road
 * access and walking speed), so a later per-town map can replace the map data without touching
 * the world rules or hard-coding another town's place IDs here.
 */
function withStations(
  definition: TownDefinition,
  townId: CivG2TownId,
  civilizationId: string,
): TownDefinition {
  const federation = civG2FederationTerms(townId, civilizationId);
  const spatial = definition.spatial;
  if (spatial.layout !== 'explicit-areas') throw new Error('civ-g2-county-layout');
  const settlement = spatial.areas.find(
    (area) => area.kind === 'settlement' && area.gatewayLocationId !== undefined,
  );
  const gatewayId = settlement?.gatewayLocationId ?? spatial.places[0]!.locationId;
  const stationSpecs = [
    { locationId: federation.passengerStationId, name: '客运站' },
    { locationId: federation.freightStationId, name: '货运站' },
  ];
  if (spatial.version === TOWN_ROAD_NETWORK_VERSION) {
    const gateway =
      spatial.places.find((place) => place.locationId === gatewayId) ?? spatial.places[0]!;
    const access =
      spatial.placeAccess.find((entry) => entry.locationId === gateway.locationId) ??
      spatial.placeAccess[0];
    if (access === undefined) throw new Error('civ-g2-map-no-place-access');
    const basePosition = gateway.mapPosition ?? { x: 0.5, y: 0.5, width: 0.02, height: 0.02 };
    const stationPlaces = stationSpecs.map((spec, index) => ({
      ...spec,
      type: '镇口',
      areaId: gateway.areaId,
      capacity: 200,
      x: (gateway.x ?? 0) + 60 * (index + 1),
      y: (gateway.y ?? 0) + 40 * (index + 1),
      ...(gateway.block === undefined ? {} : { block: gateway.block }),
      widthM: 36,
      heightM: 28,
      mapPosition: {
        x: clamp01(basePosition.x + 0.01 * (index + 1)),
        y: clamp01(basePosition.y + 0.01 * (index + 1)),
        width: basePosition.width,
        height: basePosition.height,
      },
    }));
    const stationAccess = stationSpecs.map((spec, index) => ({
      locationId: spec.locationId,
      roadNodeId: access.roadNodeId,
      accessM: access.accessM + 30 * (index + 1),
    }));
    const next = {
      ...spatial,
      places: [...spatial.places, ...stationPlaces],
      placeAccess: [...spatial.placeAccess, ...stationAccess],
    };
    return deepFreeze({
      ...definition,
      spatial: { ...next, links: compileRoadNetworkLinks(next) },
    });
  }
  const gateway =
    spatial.places.find((place) => place.locationId === gatewayId) ?? spatial.places[0]!;
  const stationPlaces = stationSpecs.map((spec) => ({
    ...spec,
    type: '镇口',
    areaId: gateway.areaId,
    capacity: 200,
  }));
  return deepFreeze({
    ...definition,
    spatial: {
      ...spatial,
      places: [...spatial.places, ...stationPlaces],
      links: [
        ...spatial.links,
        ...stationSpecs.map((spec) => ({
          from: gateway.locationId,
          to: spec.locationId,
          travelDurationSeconds: 240,
        })),
      ],
    },
  });
}

export function civG2TownDefinitionFor(
  townId: CivG2TownId,
  seed: string = CIV_G2_DEFAULT_SEED,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): TownDefinition {
  const opening = civG2TownOpening(townId, seed);
  const base = countyTownG2DefinitionForOpening(opening, {
    id: civG2TownDefinitionId(townId, seed, civilizationId),
    seed,
    generator: 'civ-g2-towns-v1',
    tenancies: buildG2OpeningTenancies(opening, seed),
  });
  const federation = civG2FederationTerms(townId, civilizationId);
  const stationDefinition = withStations(base, townId, civilizationId);
  const endowedDefinition = applyCivG2PortEndowment(stationDefinition, townId, civilizationId);
  return deepFreeze({
    ...endowedDefinition,
    id: civG2TownDefinitionId(townId, seed, civilizationId),
    civ: {
      trade: {
        federation,
        trade: { version: 'inter-town-trade-v2' },
      },
      migration: {
        migration: { version: 'inter-town-migration-v1' },
        gazette: { version: 'town-gazette-v1', publishMinute: 0 },
      },
    },
  });
}

export function civG2MemberDefinitions(
  seed: string = CIV_G2_DEFAULT_SEED,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): Readonly<Record<CivG2CoreTownId, TownDefinition>> {
  return {
    lingkou: civG2TownDefinitionFor('lingkou', seed, civilizationId),
    hewan: civG2TownDefinitionFor('hewan', seed, civilizationId),
    chengguan: civG2TownDefinitionFor('chengguan', seed, civilizationId),
  };
}

export function civG2X10MemberDefinitions(
  seed: string = CIV_G2_DEFAULT_SEED,
  civilizationId: string = CIVILIZATION_2024_G2_X10_ID,
): Readonly<Record<CivG2TownId, TownDefinition>> {
  return Object.fromEntries(
    CIV_G2_X10_TOWNS.map(({ townId }) => [
      townId,
      civG2TownDefinitionFor(townId, seed, civilizationId),
    ]),
  ) as Record<CivG2TownId, TownDefinition>;
}

function civilizationDefinitionOf(
  members: Readonly<Record<string, TownDefinition>>,
  towns: readonly { readonly townId: string; readonly namespacePrefix: string }[],
  routes: readonly InterTownRouteTerms[],
  civilizationId: string,
): CivilizationDefinition {
  return {
    version: CIVILIZATION_DEFINITION_VERSION,
    id: civilizationId,
    epochMs: CIV_G2_EPOCH_MS,
    dayLengthMs: CIV_G2_DAY_MS,
    startsAt: CIV_G2_STARTS_AT,
    towns: towns.map((town) => ({
      townId: town.townId,
      namespacePrefix: town.namespacePrefix,
      definitionId: members[town.townId]!.id,
      definitionDigest: townDefinitionDigest(members[town.townId]!),
    })),
    routes,
  };
}

export function civilization2024G2Definition(
  members: Readonly<Record<CivG2CoreTownId, TownDefinition>>,
  civilizationId: string = CIVILIZATION_2024_G2_ID,
): CivilizationDefinition {
  return civilizationDefinitionOf(members, CIV_G2_TOWNS, CIV_G2_ROUTES, civilizationId);
}

export function civilization2024G2(seed: string = CIV_G2_DEFAULT_SEED): {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<CivG2CoreTownId, TownDefinition>>;
} {
  const towns = civG2MemberDefinitions(seed);
  return { definition: civilization2024G2Definition(towns), towns };
}

/**
 * `civilization-2024-g2-v2`: the same three 100-person towns and opening data, with the member
 * manifests founded with the full county-g2 town-office bundle. Old `civilization-2024-g2`
 * archives and preset stay unchanged.
 */
export function civilization2024G2V2(seed: string = CIV_G2_DEFAULT_SEED): {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<CivG2CoreTownId, TownDefinition>>;
} {
  const towns = civG2MemberDefinitions(seed, CIVILIZATION_2024_G2_V2_ID);
  return {
    definition: civilization2024G2Definition(towns, CIVILIZATION_2024_G2_V2_ID),
    towns,
  };
}

/**
 * `civilization-2024-g2-x10`: ten 100-person member towns — the three core towns plus seven
 * granted the same archetype endowments under unique town ids, names and namespace prefixes — on
 * a complete 45-line network. Every route keeps CF1 latencies at least one epoch.
 */
export function civilization2024G2X10(seed: string = CIV_G2_DEFAULT_SEED): {
  readonly definition: CivilizationDefinition;
  readonly towns: Readonly<Record<CivG2TownId, TownDefinition>>;
} {
  const towns = civG2X10MemberDefinitions(seed, CIVILIZATION_2024_G2_X10_ID);
  return {
    definition: civilizationDefinitionOf(
      towns,
      CIV_G2_X10_TOWNS,
      CIV_G2_X10_ROUTES,
      CIVILIZATION_2024_G2_X10_ID,
    ),
    towns,
  };
}

export { CIV_G2_TOWN_IDS };
